import type { LightMyRequestResponse } from 'fastify';

import { type App, buildApp, type BuildAppOptions } from '../src/app';
import { createFakeCaptcha } from '../src/captcha/fake';
import { loadEnv } from '../src/config/env';
import type { Database } from '../src/db/client';
import { hashPassword } from '../src/modules/auth/password';
import { TEST_HMAC_KEY, TEST_SITE_URL } from './mail-capture';

/** Test value only; long enough for an admin. */
export const TEST_PASSWORD = 'test-only-password-1234';

let cachedHash: Promise<string> | undefined;
/** The hash of TEST_PASSWORD, made once: argon2id is slow on purpose. */
export const testPasswordHash = () => (cachedHash ??= hashPassword(TEST_PASSWORD));

export interface TestApi {
  readonly app: App;
  /** Everything logged so far, as JSON lines. */
  readonly logs: () => string;
  /** A request as the site's own pages send it: with `Origin`, through the HTTPS proxy. */
  request(options: {
    method: 'GET' | 'HEAD' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
    url: string;
    body?: object;
    /** The session token; sent as `__Host-tr_session`. */
    session?: string;
    /** The booker session token; sent as `__Host-tr_booker`. */
    booker?: string;
    ip?: string;
    /** Overrides; `undefined` removes a default header. */
    headers?: Record<string, string | undefined>;
  }): Promise<LightMyRequestResponse>;
  /** Signs in and returns the session token. */
  login(email: string, password?: string): Promise<string>;
}

export function createTestApi(
  db: Database,
  env: Record<string, string> = {},
  options: Omit<BuildAppOptions, 'db' | 'logDestination'> = {},
): TestApi {
  const lines: string[] = [];
  const app = buildApp(
    loadEnv({
      DATABASE_URL: 'postgres://unused.example.test/unused_test',
      NODE_ENV: 'test',
      LOG_LEVEL: 'trace',
      PUBLIC_SITE_URL: TEST_SITE_URL,
      AUTH_HMAC_KEY: TEST_HMAC_KEY,
      ...env,
    }),
    {
      // No test ever calls Cloudflare.
      captcha: createFakeCaptcha(),
      ...options,
      db,
      logDestination: { write: (line: string) => void lines.push(line) },
    },
  );

  const api: TestApi = {
    app,
    logs: () => lines.join(''),
    request({ method, url, body, session, booker, ip = '203.0.113.10', headers = {} }) {
      const cookies = [
        ...(session === undefined ? [] : [`__Host-tr_session=${session}`]),
        ...(booker === undefined ? [] : [`__Host-tr_booker=${booker}`]),
      ];
      const all = {
        origin: TEST_SITE_URL,
        'x-forwarded-for': ip,
        'x-forwarded-proto': 'https',
        ...(cookies.length === 0 ? {} : { cookie: cookies.join('; ') }),
        ...headers,
      };
      const sent = Object.fromEntries(
        Object.entries(all).filter((entry): entry is [string, string] => entry[1] !== undefined),
      );
      return app.inject({ method, url, headers: sent, ...(body ? { payload: body } : {}) });
    },
    async login(email, password = TEST_PASSWORD) {
      const res = await api.request({
        method: 'POST',
        url: '/api/auth/login',
        body: { email, password },
      });
      return sessionToken(res);
    },
  };
  return api;
}

/** The session cookie a response sets. */
export function sessionCookie(res: LightMyRequestResponse) {
  return res.cookies.find(({ name }) => name === '__Host-tr_session' || name === 'tr_session');
}

export function sessionToken(res: LightMyRequestResponse): string {
  const cookie = sessionCookie(res);
  if (!cookie?.value) throw new Error(`no session cookie in this ${res.statusCode} response`);
  return cookie.value;
}
