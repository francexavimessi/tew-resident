import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { createLocalStorageDriver } from '../src/storage/local-driver';
import { createTestApi } from './auth-client';
import {
  answerWithoutOrigin,
  answerWithPasswordChangePending,
  checkIgnoresAccount,
  checkStatuses,
  findGaps,
  type Harness,
  type MatrixRow,
  methodOf,
} from './authz-harness';
import { MATRIX } from './authz-matrix';
import { useTestDb } from './db';
import { createMailCapture } from './mail-capture';

const t = useTestDb();
let uploads: string;
let harness: Harness;

beforeAll(async () => {
  uploads = await mkdtemp(path.join(tmpdir(), 'tew-authz-test-'));
});
afterAll(() => rm(uploads, { recursive: true, force: true }));

beforeEach(async () => {
  harness = {
    api: createTestApi(t.db, { UPLOADS_DIR: uploads }, { mailer: createMailCapture().mailer }),
    db: t.db,
    storage: createLocalStorageDriver(uploads),
  };
  await harness.api.app.ready();
});
afterEach(() => harness.api.app.close());

const named = (rows: MatrixRow[]) =>
  rows.map((row) => [row.note ? `${row.route} — ${row.note}` : row.route, row] as const);

const needsAccount = ({ access }: MatrixRow) => access !== 'PUBLIC' && access !== 'BOOKER';

describe('AC-8: the authorization matrix', () => {
  it('has a row for every route of the app, and agrees with the access each declares', () => {
    expect(findGaps(harness.api.app.routes, MATRIX)).toEqual([]);
  });

  it('says what to do about a route without a row', () => {
    harness.api = createTestApi(t.db);
    harness.api.app.get('/api/admin/new', { config: { access: 'ADMIN' } }, () => ({ data: null }));
    const known = harness.api.app.routes.filter(({ url }) => url === '/api/admin/new');
    expect(findGaps(known, [])).toEqual([
      expect.stringMatching(
        /GET \/api\/admin\/new .*no row.*Add one to MATRIX in .*authz-matrix\.ts/,
      ),
    ]);
  });

  it.each(named(MATRIX))('%s: every actor gets the status of its row', async (_name, row) => {
    await checkStatuses(harness, row);
  });
});

describe('AC-8: PUBLIC and BOOKER routes work the same whether or not somebody is signed in', () => {
  it.each(named(MATRIX.filter((row) => !needsAccount(row))))('%s', async (_name, row) => {
    await checkIgnoresAccount(harness, row);
  });
});

describe('AC-33: a pending password change', () => {
  const ALLOWED = ['GET /api/auth/me', 'POST /api/me/password', 'POST /api/auth/logout'];

  it.each(named(MATRIX.filter(needsAccount)))('%s', async (_name, row) => {
    for (const actor of ['resident', 'admin'] as const) {
      const allowed = ALLOWED.includes(row.route);
      expect(await answerWithPasswordChangePending(harness, row, actor), actor).toBe(
        allowed ? '200' : '403 PASSWORD_CHANGE_REQUIRED',
      );
      if (allowed || methodOf(row) === 'GET') continue;
      expect(
        await answerWithPasswordChangePending(harness, row, actor, { unreadableBody: true }),
        `${actor}: the guard must refuse, before the handler can change anything`,
      ).toBe('403 PASSWORD_CHANGE_REQUIRED');
    }
  });
});

describe('CSRF', () => {
  it('every route that is not a GET refuses a request without Origin', async () => {
    for (const row of MATRIX.filter((candidate) => methodOf(candidate) !== 'GET')) {
      expect(await answerWithoutOrigin(harness, row), row.route).toBe('403 FORBIDDEN');
    }
  });
});
