import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { asc } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import { afterEach, beforeEach } from 'vitest';

import { createFakeCaptcha, type FakeCaptcha } from '../src/captcha/fake';
import type { Database } from '../src/db/client';
import { auditLogs } from '../src/db/schema';
import { openSession } from '../src/modules/auth/session';
import { createTestApi, type TestApi, testPasswordHash } from './auth-client';
import type { TestDb } from './db';
import { createAdmin, type User } from './factories';
import { createMailCapture, type MailCapture } from './mail-capture';

/** A session of this account, without a login. */
export async function signIn(db: Database, user: Pick<User, 'id' | 'role'>): Promise<string> {
  const { token } = await db.transaction((tx) => openSession(tx, user, { ip: '203.0.113.10' }));
  return token;
}

const BOUNDARY = 'tew-test-boundary';

/** The body and header of a form with one file and some text fields. */
export function multipartForm({
  file,
  fields = {},
}: {
  file?: Buffer | undefined;
  fields?: Record<string, string>;
}) {
  const part = (disposition: string, data: Buffer) => [
    Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; ${disposition}\r\n\r\n`),
    data,
    Buffer.from('\r\n'),
  ];
  return {
    payload: Buffer.concat([
      ...Object.entries(fields).flatMap(([name, value]) =>
        part(`name="${name}"`, Buffer.from(value)),
      ),
      ...(file ? part('name="file"; filename="upload.bin"', file) : []),
      Buffer.from(`--${BOUNDARY}--\r\n`),
    ]),
    headers: { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
  };
}

type Method = Parameters<TestApi['request']>[0]['method'];

export interface AdminApi {
  readonly api: TestApi;
  readonly mail: MailCapture;
  readonly captcha: FakeCaptcha;
  /** Signed in for every request below. */
  readonly admin: User;
  readonly session: string;
  /** UPLOADS_DIR. */
  readonly uploads: string;
  send(method: Method, url: string, body?: object): Promise<LightMyRequestResponse>;
  upload(
    method: Method,
    url: string,
    form: Parameters<typeof multipartForm>[0],
  ): Promise<LightMyRequestResponse>;
  /** `data` of a request that must succeed. */
  ok<T>(method: Method, url: string, body?: object): Promise<T>;
  /** What was recorded so far, oldest first. */
  audit(): Promise<
    Pick<typeof auditLogs.$inferSelect, 'action' | 'entity' | 'entityId' | 'data'>[]
  >;
  /** Storage keys of the uploads on disk. */
  stored(): Promise<string[]>;
}

/** Call once at the top of a test file: an app with email capture and a signed-in admin per test. */
export function useAdminApi(t: TestDb): AdminApi {
  let current: {
    api: TestApi;
    mail: MailCapture;
    captcha: FakeCaptcha;
    admin: User;
    session: string;
    uploads: string;
  };

  beforeEach(async () => {
    const uploads = await mkdtemp(path.join(tmpdir(), 'tew-admin-test-'));
    const mail = createMailCapture();
    const captcha = createFakeCaptcha();
    const api = createTestApi(t.db, { UPLOADS_DIR: uploads }, { mailer: mail.mailer, captcha });
    const admin = await createAdmin(t.db, { passwordHash: await testPasswordHash() });
    current = { api, mail, captcha, admin, session: await signIn(t.db, admin), uploads };
  });
  afterEach(async () => {
    await current.api.app.close();
    await rm(current.uploads, { recursive: true, force: true });
  });

  const client: AdminApi = {
    get api() {
      return current.api;
    },
    get mail() {
      return current.mail;
    },
    get captcha() {
      return current.captcha;
    },
    get admin() {
      return current.admin;
    },
    get session() {
      return current.session;
    },
    get uploads() {
      return current.uploads;
    },
    send: (method, url, body) =>
      current.api.request({ method, url, body, session: current.session }),
    upload(method, url, form) {
      const { payload, headers } = multipartForm(form);
      return current.api.request({ method, url, body: payload, headers, session: current.session });
    },
    async ok<T>(method: Method, url: string, body?: object) {
      const res = await client.send(method, url, body);
      if (res.statusCode >= 300) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body}`);
      return res.json<{ data: T }>().data;
    },
    audit: () =>
      t.db
        .select({
          action: auditLogs.action,
          entity: auditLogs.entity,
          entityId: auditLogs.entityId,
          data: auditLogs.data,
        })
        .from(auditLogs)
        .orderBy(asc(auditLogs.createdAt)),
    async stored() {
      const entries = await readdir(current.uploads, { recursive: true, withFileTypes: true });
      const folders = entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(current.uploads, entry.parentPath))
        // The placeholder is made on demand and is not an upload.
        .filter((folder) => /[0-9a-f]{8}-/.test(folder));
      return [...new Set(folders)].sort();
    },
  };
  return client;
}

export interface ErrorAnswer {
  status: number;
  code: string;
  fields: string[];
}

/** An error response, short enough to compare at once. The message must be Thai. */
export function errorOf(res: LightMyRequestResponse): ErrorAnswer {
  const { error } = res.json<{
    error: { code: string; message: string; fields?: Record<string, string> };
  }>();
  for (const message of [error.message, ...Object.values(error.fields ?? {})]) {
    if (!/[฀-๿]/.test(message)) throw new Error(`not a Thai message: ${message}`);
  }
  return { status: res.statusCode, code: error.code, fields: Object.keys(error.fields ?? {}) };
}

export const invalid = (...fields: string[]): ErrorAnswer => ({
  status: 400,
  code: 'VALIDATION',
  fields,
});

/**
 * For a test that holds a transaction open: gives a request time to run into its locks, and tells
 * whether it is still waiting.
 */
export async function stateOf<T>(request: Promise<T>): Promise<'waiting' | 'done'> {
  return Promise.race([
    request.then(() => 'done' as const),
    new Promise<'waiting'>((resolve) => setTimeout(resolve, 300, 'waiting')),
  ]);
}
