import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import path from 'node:path';

import { z } from 'zod';

import { ALWAYS_PASSES_TEST_SECRET, isTestSecret } from '../captcha/turnstile';
import { parseMailbox } from '../mail/address';
import { OPTIONAL_CHANNELS } from '../notifications/channels/types';
import { IPV4_MAPPED, ipv6Bits } from '../security/ip';

/** The widest ranges a proxy list may name. Wider ones let strangers choose their own address. */
const MIN_PREFIX = {
  /** 10.0.0.0/8, the largest private network. */
  ipv4: 8,
  /** The same, written as IPv6 (::ffff:10.0.0.0/104). */
  ipv4Mapped: 96 + 8,
  /** One site; container networks are /64. */
  ipv6: 48,
};

function minIpv6Prefix(bits: bigint, prefix: number): number {
  // Does the range hold IPv4 addresses, or lie inside them? Compare the bits both have fixed.
  const free = BigInt(128 - Math.min(prefix, 96));
  return bits >> free === IPV4_MAPPED >> free ? MIN_PREFIX.ipv4Mapped : MIN_PREFIX.ipv6;
}

/** An IP address, or a CIDR range such as 172.28.0.0/16 that is not wider than MIN_PREFIX. */
function isAddressOrRange(value: string): boolean {
  const [address = '', prefixText, ...rest] = value.split('/');
  const version = isIP(address);
  if (version === 0 || rest.length > 0) return false;
  if (prefixText !== undefined && !/^[1-9][0-9]{0,2}$/.test(prefixText)) return false;

  const prefix = prefixText === undefined ? undefined : Number(prefixText);
  if (version === 4) return prefix === undefined || (prefix >= MIN_PREFIX.ipv4 && prefix <= 32);
  const bits = ipv6Bits(address);
  if (bits === null) return false;
  return prefix === undefined || (prefix >= minIpv6Prefix(bits, prefix) && prefix <= 128);
}

/** `http(s)://host[:port]` and nothing more. */
function isOrigin(text: string): boolean {
  return /^https?:\/\/[^/?#@\s]+\/?$/.test(text) && URL.canParse(text);
}

/**
 * `smtp(s)://[user:password@]host[:port]`. No path or query: nodemailer would read options from it,
 * and some of them (`logger`, `debug`) print whole messages with their codes and links.
 */
function isSmtpUrl(text: string): boolean {
  // The mailer decodes the user and password, so a stray `%` must fail here, by name.
  if (!URL.canParse(text) || /%(?![0-9A-Fa-f]{2})/.test(text)) return false;
  const url = new URL(text);
  return (
    (url.protocol === 'smtp:' || url.protocol === 'smtps:') &&
    url.hostname !== '' &&
    (url.pathname === '' || url.pathname === '/') &&
    url.search === '' &&
    url.hash === '' &&
    (url.username === '') === (url.password === '')
  );
}

/**
 * Environment for api, worker and CLI. Validated once at boot: if anything is missing or invalid
 * the process must not start. Later tasks add their variables here (see plan A6).
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  /** Containers must set HOST=0.0.0.0; the default only listens on this machine. */
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgres:// URL' }),
  /**
   * Root directory of uploaded files and their variants (plan A1/A6). Containers set
   * /data/uploads, the `uploads` volume. The default is relative to the working directory and is
   * for development only: production requires an absolute path (see loadEnv).
   */
  UPLOADS_DIR: z.string().min(1).default('.data/uploads'),
  /**
   * Whether search engines may index the site; `indexable` of /api/public/site (plan A5, R10).
   * False until go-live, while the site shows demo data.
   */
  SITE_INDEXABLE: z.stringbool().default(false),
  /** The release (image tag or git sha) reported by /api/health. Set by the image build (T11). */
  APP_VERSION: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, 'must be a plain version tag')
    .default('dev'),
  /**
   * Addresses the reverse proxy (Caddy) connects from: IPs or CIDR ranges separated by commas.
   * Only these peers may set the client address, host and protocol with X-Forwarded-* headers.
   * The default is this machine; containers set the subnet of the compose network (T11).
   */
  TRUSTED_PROXIES: z
    .string()
    .default('127.0.0.0/8,::1')
    .transform((list) => list.split(',').map((entry) => entry.trim()))
    .refine(
      (entries) => entries.every(isAddressOrRange),
      'must be IP addresses or CIDR ranges (IPv4 /8 or narrower, IPv6 /48) separated by commas',
    ),
  /**
   * Public address of the site, without a trailing slash. Links in emails start with it. In
   * production it must be https (see isSafeSiteUrl).
   */
  PUBLIC_SITE_URL: z
    .string()
    .refine(isOrigin, 'must be an http(s) origin with no path, e.g. https://dorm.example.com')
    .transform((url) => new URL(url).origin)
    .default('http://localhost:3000'),
  /**
   * Key of the HMACs of verification codes, and of emails and IP addresses in rate limits (A3).
   * Required in production; see devHmacKey for development.
   */
  AUTH_HMAC_KEY: z.string().min(32, 'must be at least 32 characters').optional(),
  /** Without it (development only) no email is sent and its delivery is recorded as SKIPPED. */
  SMTP_URL: z
    .string()
    .refine(isSmtpUrl, 'must be smtp(s)://[user:password@]host[:port], without path or options')
    .optional(),
  /** Sender of every email: `no-reply@dorm.example.com` or `Dorm <no-reply@dorm.example.com>`. */
  MAIL_FROM: z
    .string()
    .refine((text) => parseMailbox(text) !== null, 'must be "address" or "Name <address>"')
    .optional(),
  /**
   * Admin channels to turn off, separated by commas. The emails to bookers and accounts cannot be
   * turned off: nobody could confirm a booking or set a password without them.
   */
  DISABLED_CHANNELS: z
    .string()
    .transform((list) => list.split(',').map((name) => name.trim()))
    .pipe(z.array(z.enum(OPTIONAL_CHANNELS, `must be a list of ${OPTIONAL_CHANNELS.join(', ')}`)))
    .default([]),
  /**
   * Verification emails per hour for the whole system, however many people ask (R17). Emails about
   * bookings, bills and accounts do not count.
   */
  MAIL_HOURLY_CAP: z.coerce.number().int().min(1).max(100_000).default(200),
  /**
   * Secret key of the Cloudflare Turnstile widget. Required in production, where test keys are
   * refused. Elsewhere it defaults to Cloudflare's test key that accepts every token.
   */
  TURNSTILE_SECRET_KEY: z.string().optional(),
  /** Lets a production build run with a Turnstile test key. For CI only: it stops no bot. */
  ALLOW_TEST_CAPTCHA: z.stringbool().default(false),
});

type Filled = 'AUTH_HMAC_KEY' | 'TURNSTILE_SECRET_KEY';
/** The variables loadEnv fills in outside production are always there. */
export type Env = Omit<z.infer<typeof envSchema>, Filled> & Record<Filled, string>;

export class EnvError extends Error {
  /** Names of the variables that are missing or invalid. Never their values. */
  readonly variables: string[];

  constructor(problems: { variable: string; reason: string }[]) {
    const list = problems.map(({ variable, reason }) => `  ${variable}: ${reason}`).join('\n');
    super(`Invalid environment variables:\n${list}`);
    this.name = 'EnvError';
    this.variables = [...new Set(problems.map(({ variable }) => variable))];
  }
}

/**
 * Parses the environment with `schema`. Empty strings count as unset. Throws EnvError listing every
 * problem. Processes that need only part of the environment (the migrate CLI) pass a narrower
 * schema, for example `envSchema.pick({ DATABASE_URL: true })`.
 */
export function parseEnv<Schema extends z.ZodObject>(
  schema: Schema,
  source: Record<string, string | undefined> = process.env,
): z.output<Schema> {
  const present = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ''),
  );
  const result = schema.safeParse(present);
  if (result.success) return result.data;

  throw new EnvError(
    result.error.issues.map((issue) => {
      const variable = String(issue.path[0] ?? '(root)');
      // Zod issue messages describe the expected shape; they do not include the input value.
      return { variable, reason: variable in present ? issue.message : 'is required' };
    }),
  );
}

type Problems = ConstructorParameters<typeof EnvError>[0];

/**
 * In production UPLOADS_DIR must be an absolute path, so a missing setting can never send uploads
 * to a directory inside the container, which a redeploy wipes.
 */
function uploadsProblems(env: { NODE_ENV: string; UPLOADS_DIR: string }): Problems {
  return env.NODE_ENV === 'production' && !path.isAbsolute(env.UPLOADS_DIR)
    ? [
        {
          variable: 'UPLOADS_DIR',
          reason: 'must be an absolute path in production (/data/uploads)',
        },
      ]
    : [];
}

/** This machine itself, as `URL.hostname` writes it. */
const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/**
 * Links in emails start with this address and carry tokens, and cookies are for https only.
 * A production build may run on http on this machine, as e2e does.
 */
function isSafeSiteUrl(siteUrl: string): boolean {
  const { protocol, hostname } = new URL(siteUrl);
  return protocol === 'https:' || LOOPBACK.includes(hostname);
}

/** Defaults that are fine on a developer's machine and wrong or unsafe anywhere else. */
const REQUIRED_IN_PRODUCTION = [
  'PUBLIC_SITE_URL',
  'AUTH_HMAC_KEY',
  'SMTP_URL',
  'MAIL_FROM',
  'TURNSTILE_SECRET_KEY',
] as const;

/**
 * The key when AUTH_HMAC_KEY is not set, which loadEnv allows outside production only. It is
 * derived from the database URL so that the API, a worker and a restart agree on it: codes that
 * were already emailed stay valid. It is not a secret.
 */
function devHmacKey(databaseUrl: string): string {
  return createHmac('sha256', 'tew-resident development key').update(databaseUrl).digest('hex');
}

/**
 * Parses the full environment of the api, worker and CLI (see parseEnv) and checks the rules that
 * involve more than one variable.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const env = parseEnv(envSchema, source);
  const problems = uploadsProblems(env);
  if (env.NODE_ENV === 'production') {
    for (const variable of REQUIRED_IN_PRODUCTION) {
      if (!source[variable]) problems.push({ variable, reason: 'is required in production' });
    }
    if (!isSafeSiteUrl(env.PUBLIC_SITE_URL)) {
      problems.push({ variable: 'PUBLIC_SITE_URL', reason: 'must be https:// in production' });
    }
    if (isTestSecret(env.TURNSTILE_SECRET_KEY ?? '') && !env.ALLOW_TEST_CAPTCHA) {
      problems.push({
        variable: 'TURNSTILE_SECRET_KEY',
        reason: 'must not be a Turnstile test key in production (CI sets ALLOW_TEST_CAPTCHA=true)',
      });
    }
  } else if (env.SMTP_URL && !env.MAIL_FROM) {
    problems.push({ variable: 'MAIL_FROM', reason: 'is required when SMTP_URL is set' });
  }
  if (problems.length > 0) throw new EnvError(problems);
  return {
    ...env,
    // Development only: production without them ended above.
    AUTH_HMAC_KEY: env.AUTH_HMAC_KEY ?? devHmacKey(env.DATABASE_URL),
    TURNSTILE_SECRET_KEY: env.TURNSTILE_SECRET_KEY ?? ALWAYS_PASSES_TEST_SECRET,
  };
}

const storageEnvSchema = envSchema.pick({
  NODE_ENV: true,
  LOG_LEVEL: true,
  DATABASE_URL: true,
  UPLOADS_DIR: true,
});

/** The part the seed needs: the database and the uploads, no mail or keys. */
export function loadStorageEnv(
  source: Record<string, string | undefined> = process.env,
): z.infer<typeof storageEnvSchema> {
  const env = parseEnv(storageEnvSchema, source);
  const problems = uploadsProblems(env);
  if (problems.length > 0) throw new EnvError(problems);
  return env;
}
