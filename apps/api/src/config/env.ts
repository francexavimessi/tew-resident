import { isIP } from 'node:net';
import path from 'node:path';

import { z } from 'zod';

/** The widest ranges a proxy list may name. Wider ones let strangers choose their own address. */
const MIN_PREFIX = {
  /** 10.0.0.0/8, the largest private network. */
  ipv4: 8,
  /** The same, written as IPv6 (::ffff:10.0.0.0/104). */
  ipv4Mapped: 96 + 8,
  /** One site; container networks are /64. */
  ipv6: 48,
};

/** ::ffff:0:0/96, where IPv6 holds the IPv4 addresses. */
const IPV4_MAPPED = 0xffff_0000_0000n;

/** The 128 bits of an IPv6 address, or null when it has a zone (`%eth0`). */
function ipv6Bits(address: string): bigint | null {
  const url = `http://[${address}]`;
  if (!URL.canParse(url)) return null;
  // The URL parser writes every spelling the same way: hexadecimal groups, at most one `::`.
  const [head = '', tail] = new URL(url).hostname.slice(1, -1).split('::');
  const groups = (text: string) => (text === '' ? [] : text.split(':'));
  const start = groups(head);
  const end = groups(tail ?? '');
  const zeros = Array<string>(8 - start.length - end.length).fill('0');
  return [...start, ...zeros, ...end].reduce(
    (bits, group) => (bits << 16n) | BigInt(`0x${group}`),
    0n,
  );
}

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
});

export type Env = z.infer<typeof envSchema>;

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

/**
 * Parses the full environment of the api, worker and CLI. See parseEnv. Also checks rules that
 * involve more than one variable: in production UPLOADS_DIR must be an absolute path, so a missing
 * setting can never send uploads to a directory inside the container, which a redeploy wipes.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const env = parseEnv(envSchema, source);
  if (env.NODE_ENV === 'production' && !path.isAbsolute(env.UPLOADS_DIR)) {
    throw new EnvError([
      { variable: 'UPLOADS_DIR', reason: 'must be an absolute path in production (/data/uploads)' },
    ]);
  }
  return env;
}
