import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { buildApp } from '../app';
import { loadEnv } from '../config/env';
import { DomainError, type ErrorCode } from './errors';

const env = loadEnv({
  DATABASE_URL: 'postgres://localhost:5432/tew_resident_test',
  NODE_ENV: 'test',
  LOG_LEVEL: 'info',
});

const INTERNAL_MESSAGE = 'เกิดข้อผิดพลาด กรุณาลองใหม่';

/** A POST must come from the site (origin-check.ts): the default PUBLIC_SITE_URL. */
const ORIGIN = { origin: 'http://localhost:3000' };

const PUBLIC = { config: { access: 'PUBLIC' } } as const;

function buildTestApp() {
  const logLines: string[] = [];
  const app = buildApp(env, {
    logDestination: { write: (line: string) => void logLines.push(line) },
  });

  app.get('/boom', PUBLIC, () => {
    throw new Error('boom: internal detail /srv/app/secret.ts');
  });
  app.get('/conflict', PUBLIC, () => {
    throw new DomainError('ROOM_NOT_AVAILABLE', 'ห้องนี้ไม่ว่างแล้ว');
  });
  app.get('/rate-limited', PUBLIC, () => {
    throw new DomainError('RATE_LIMITED', 'ส่งคำขอบ่อยเกินไป', { retryAfter: 30 });
  });
  app.get('/domain-fields', PUBLIC, () => {
    throw new DomainError('VALIDATION', 'ข้อมูลไม่ถูกต้อง', {
      fields: { moveInDate: 'วันเข้าพักต้องไม่ใช่วันที่ผ่านมาแล้ว' },
    });
  });
  app.post(
    '/validated',
    {
      ...PUBLIC,
      schema: {
        body: z.object({
          name: z.string().min(1),
          contact: z.object({ phone: z.string().regex(/^0\d{9}$/) }),
        }),
      },
    },
    () => ({ data: 'ok' }),
  );
  app.get(
    '/validated-query',
    { ...PUBLIC, schema: { querystring: z.object({ floor: z.coerce.number().int().min(1) }) } },
    () => ({ data: 'ok' }),
  );
  app.get('/items/:id', { ...PUBLIC, schema: { params: z.object({ id: z.uuid() }) } }, () => ({
    data: 'ok',
  }));
  app.get('/parse-in-handler', PUBLIC, () => {
    z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }).parse({ month: 'December' });
    return { data: 'unreachable' };
  });
  app.get(
    '/bad-response',
    { ...PUBLIC, schema: { response: { 200: z.object({ id: z.string() }) } } },
    // The handler breaks its own response schema on purpose.
    () => ({ id: 1, email: 'leak@example.test' }) as unknown as { id: string },
  );
  app.get('/throws-string', PUBLIC, () => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- testing a non-Error throw
    throw 'plain string';
  });

  const logs = () => logLines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { app, logs, logLines };
}

describe('error handler', () => {
  it('turns an unexpected error into a generic 500 with no stack or detail in the body', async () => {
    const { app, logs, logLines } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/boom' });

    expect(res.statusCode).toBe(500);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.json()).toEqual({ error: { code: 'INTERNAL', message: INTERNAL_MESSAGE } });
    expect(res.body).not.toMatch(/stack|boom|secret\.ts|error-handler\.test/);
    expect(res.headers['x-request-id']).toEqual(expect.any(String));

    // The stack goes to the log only, tagged with the same request id.
    const errorLog = logs().find((entry) => entry.level === 50);
    expect(errorLog).toMatchObject({
      requestId: res.headers['x-request-id'],
      err: { message: 'boom: internal detail /srv/app/secret.ts' },
    });
    expect(logLines.join('')).toContain('error-handler.test.ts');
  });

  it('maps a DomainError to its status with {error:{code,message}}', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/conflict' });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: { code: 'ROOM_NOT_AVAILABLE', message: 'ห้องนี้ไม่ว่างแล้ว' },
    });
    expect(res.headers['x-request-id']).toEqual(expect.any(String));
  });

  it('sends retryAfter in the body and the Retry-After header', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/rate-limited' });

    expect(res.statusCode).toBe(429);
    expect(res.headers['retry-after']).toBe('30');
    expect(res.json()).toEqual({
      error: { code: 'RATE_LIMITED', message: 'ส่งคำขอบ่อยเกินไป', retryAfter: 30 },
    });
  });

  it('passes DomainError fields through', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/domain-fields' });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: {
        code: 'VALIDATION',
        message: 'ข้อมูลไม่ถูกต้อง',
        fields: { moveInDate: 'วันเข้าพักต้องไม่ใช่วันที่ผ่านมาแล้ว' },
      },
    });
  });

  it('turns route schema failures into 400 VALIDATION with a message per field', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/validated',
      headers: ORIGIN,
      payload: { name: '', contact: { phone: '123' } },
    });

    expect(res.statusCode).toBe(400);
    const body = res.json<{ error: { code: string; message: string; fields: object } }>();
    expect(body.error.code).toBe('VALIDATION');
    expect(body.error.message).toMatch(/[฀-๿]/); // Thai
    expect(body.error.fields).toEqual({
      name: expect.any(String),
      'contact.phone': expect.any(String),
    });
  });

  it('validates the query string the same way', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/validated-query?floor=0' });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { code: 'VALIDATION', fields: { floor: expect.any(String) } },
    });
  });

  it('answers a malformed id in the path like one that does not exist', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/items/not-an-id' });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } });
  });

  it('turns a ZodError thrown inside a handler into 400 VALIDATION', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/parse-in-handler' });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { code: 'VALIDATION', fields: { month: expect.any(String) } },
    });
  });

  it('answers malformed JSON with 400 VALIDATION and no parser detail', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/validated',
      headers: { ...ORIGIN, 'content-type': 'application/json' },
      payload: '{"name":',
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: { code: 'VALIDATION', message: expect.any(String) } });
    expect(res.body).not.toMatch(/JSON|Unexpected|position/);
  });

  it('answers an unsupported content type with 415', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/validated',
      headers: { ...ORIGIN, 'content-type': 'application/x-unknown' },
      payload: 'x',
    });

    expect(res.statusCode).toBe(415);
    expect(res.json()).toEqual({
      error: { code: 'UNSUPPORTED_FILE_TYPE', message: expect.any(String) },
    });
  });

  it('answers an oversized body with 413', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({
      method: 'POST',
      url: '/validated',
      headers: ORIGIN,
      payload: { name: 'x'.repeat(1_100_000), contact: { phone: '0800000000' } },
    });

    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ error: { code: 'FILE_TOO_LARGE', message: expect.any(String) } });
  });

  it('hides response schema failures behind a generic 500', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/bad-response' });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'INTERNAL', message: INTERNAL_MESSAGE } });
    expect(res.body).not.toContain('leak@example.test');
  });

  it('handles a thrown value that is not an Error', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/throws-string' });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'INTERNAL', message: INTERNAL_MESSAGE } });
  });

  it('answers unknown routes with 404 NOT_FOUND in Thai', async () => {
    const { app } = buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/api/no-such-route' });

    expect(res.statusCode).toBe(404);
    const body = res.json<{ error: { code: string; message: string } }>();
    expect(body).toEqual({ error: { code: 'NOT_FOUND', message: expect.any(String) } });
    expect(body.error.message).toMatch(/[฀-๿]/);
    expect(res.headers['x-request-id']).toEqual(expect.any(String));
  });
});

describe('DomainError', () => {
  // Status per code, copied from the response contract in the plan (A4).
  const contract: [ErrorCode, number][] = [
    ['VALIDATION', 400],
    ['CAPTCHA_FAILED', 400],
    ['CODE_INVALID', 400],
    ['CODE_EXPIRED', 400],
    ['CODE_LOCKED', 400],
    ['DEPOSIT_SLIP_REQUIRED', 400],
    ['UNAUTHENTICATED', 401],
    ['FORBIDDEN', 403],
    ['PASSWORD_CHANGE_REQUIRED', 403],
    ['NOT_FOUND', 404],
    ['ROOM_NOT_AVAILABLE', 409],
    ['ACTIVE_BOOKING_EXISTS', 409],
    ['BOOKING_COOLDOWN', 409],
    ['CONTACT_BLOCKED', 409],
    ['ACTIVE_VISIT_EXISTS', 409],
    ['SLOT_FULL', 409],
    ['EMAIL_IS_ADMIN', 409],
    ['EMAIL_ALREADY_EXISTS', 409],
    ['OWN_ACCOUNT', 409],
    ['LAST_ADMIN', 409],
    ['ACTIVE_TENANCY_EXISTS', 409],
    ['DUPLICATE_CODE', 409],
    ['LIST_CHANGED', 409],
    ['DUPLICATE_ROOM_NUMBER', 409],
    ['ROOM_IN_USE', 409],
    ['INVALID_TRANSITION', 409],
    ['HOLD_EXPIRED', 409],
    ['BILL_ALREADY_EXISTS', 409],
    ['LINK_EXPIRED', 410],
    ['FILE_TOO_LARGE', 413],
    ['UNSUPPORTED_FILE_TYPE', 415],
    ['RATE_LIMITED', 429],
    ['INTERNAL', 500],
    ['CAPTCHA_UNAVAILABLE', 503],
    ['SERVER_BUSY', 503],
  ];

  it.each(contract)('%s → %i', (code, status) => {
    expect(new DomainError(code, 'ข้อความ').status).toBe(status);
  });
});
