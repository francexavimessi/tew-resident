import { EventEmitter } from 'node:events';

import { DrizzleQueryError } from 'drizzle-orm';
import pg from 'pg';
import { describe, expect, it } from 'vitest';

import { DomainError } from './http/errors';
import { createLogger, REDACTED } from './log';

function captureLogger() {
  const lines: string[] = [];
  const logger = createLogger({
    level: 'info',
    destination: { write: (line: string) => void lines.push(line) },
  });
  const entries = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { logger, lines, entries };
}

describe('createLogger', () => {
  it('writes JSON lines with level, time and message', () => {
    const { logger, entries } = captureLogger();
    logger.info('hello');
    expect(entries()[0]).toMatchObject({ level: 30, msg: 'hello' });
    expect(entries()[0]).toHaveProperty('time');
  });

  it('redacts every sensitive key named in the plan, at any depth', () => {
    const { logger, lines, entries } = captureLogger();
    logger.info(
      {
        password: 'sentinel-password',
        token: 'sentinel-token',
        code: '493817',
        turnstileToken: 'sentinel-turnstile',
        cookie: 'sentinel-cookie',
        authorization: 'Bearer sentinel-auth',
        email: 'sentinel@example.test',
        phone: '0891112233',
        contactName: 'ผู้ติดต่อ-SENTINEL',
        contact_phone: '0894445566',
        nested: {
          user: { Email: 'deep@example.test', newPassword: 'sentinel-new' },
          headers: { 'set-cookie': 'sentinel-set-cookie', Authorization: 'sentinel-auth-2' },
        },
        list: [{ phoneNumber: '0800000001' }, { resetToken: 'sentinel-reset' }],
      },
      'with secrets',
    );

    const text = lines.join('');
    for (const value of [
      'sentinel-password',
      'sentinel-token',
      '493817',
      'sentinel-turnstile',
      'sentinel-cookie',
      'sentinel-auth',
      'sentinel@example.test',
      '0891112233',
      'ผู้ติดต่อ-SENTINEL',
      '0894445566',
      'deep@example.test',
      'sentinel-new',
      'sentinel-set-cookie',
      '0800000001',
      'sentinel-reset',
    ]) {
      expect(text).not.toContain(value);
    }
    const entry = entries()[0];
    expect(entry).toMatchObject({
      password: REDACTED,
      code: REDACTED,
      contactName: REDACTED,
      nested: { user: { Email: REDACTED } },
      list: [{ phoneNumber: REDACTED }, { resetToken: REDACTED }],
    });
  });

  it('keeps fields that only look similar', () => {
    const { logger, entries } = captureLogger();
    logger.info({
      statusCode: 409,
      errorCode: 'ROOM_NOT_AVAILABLE',
      responseTime: 12.5,
      roomNumber: '301',
    });
    expect(entries()[0]).toMatchObject({
      statusCode: 409,
      errorCode: 'ROOM_NOT_AVAILABLE',
      responseTime: 12.5,
      roomNumber: '301',
    });
  });

  it('logs errors with type, message, stack and code but redacts sensitive error fields', () => {
    const { logger, lines, entries } = captureLogger();
    const error = Object.assign(new Error('boom'), {
      code: 'SOME_ERROR_CODE',
      email: 'err@example.test',
      details: { phone: '0812345678' },
    });
    logger.error({ err: error }, 'failed');

    const entry = entries()[0] as { err: Record<string, unknown> };
    expect(entry.err).toMatchObject({
      type: 'Error',
      message: 'boom',
      code: 'SOME_ERROR_CODE',
      email: REDACTED,
      details: { phone: REDACTED },
    });
    expect(entry.err.stack).toEqual(expect.stringContaining('log.test.ts'));
    expect(lines.join('')).not.toContain('err@example.test');
    expect(lines.join('')).not.toContain('0812345678');
  });

  it('redacts names and LINE ids, but not keys that only contain those letters', () => {
    const { logger, lines, entries } = captureLogger();
    logger.info({
      fullName: 'sentinel-name-1',
      full_name: 'sentinel-name-2',
      fullname: 'sentinel-name-3',
      user: { lineId: 'sentinel-line-1', line_id: 'sentinel-line-2' },
      pipelineId: 'p-1',
      typeName: 'ห้องแอร์',
    });
    expect(lines.join('')).not.toContain('sentinel-');
    expect(entries()[0]).toMatchObject({
      fullName: REDACTED,
      user: { lineId: REDACTED, line_id: REDACTED },
      pipelineId: 'p-1',
      typeName: 'ห้องแอร์',
    });
  });

  it('redacts the P2 columns that hold secrets or personal data (migration 0002)', () => {
    const { logger, lines, entries } = captureLogger();
    logger.info({
      verification: {
        code_hmac: 'sentinel-1',
        codeHmac: 'sentinel-2',
        ipHmac: 'sentinel-3',
        link_token_hash: 'sentinel-4',
        payload: { name: 'sentinel-5' },
      },
      rate: { keyHmac: 'sentinel-6' },
      blocked: { kind: 'EMAIL', value: 'sentinel-7' },
      visit: { note: 'sentinel-8', admin_note: 'sentinel-9' },
      settings: {
        promptpayId: 'sentinel-10',
        payment_account_number: 'sentinel-11',
        paymentAccountName: 'sentinel-12',
        visitSlotMinutes: 30,
      },
    });
    expect(lines.join('')).not.toContain('sentinel-');
    expect(entries()[0]).toMatchObject({
      blocked: { kind: 'EMAIL', value: REDACTED },
      settings: { visitSlotMinutes: 30 },
    });
  });

  it('never writes the bytes of a Buffer, in an object, an error or a list', () => {
    const { logger, lines, entries } = captureLogger();
    const bytes = Buffer.from('Cookie: sentinel-bytes');
    logger.info({ payload: bytes, list: [new Uint8Array(bytes)] }, 'object');
    logger.error(
      { err: Object.assign(new Error('Parse Error'), { rawPacket: bytes, chunk: bytes }) },
      'error',
    );

    const text = lines.join('');
    expect(text).not.toContain('sentinel-bytes');
    expect(text).not.toContain([...bytes.subarray(0, 6)].join(','));
    expect(entries()[0]).toMatchObject({ payload: REDACTED, list: [REDACTED] });
    expect(entries()[1]).toMatchObject({
      err: { message: 'Parse Error', rawPacket: REDACTED, chunk: REDACTED },
    });
  });

  it('redacts sensitive child logger bindings', () => {
    const { logger, lines, entries } = captureLogger();
    const child = logger.child({ email: 'bound@example.test', role: 'ADMIN' });
    child.info('from child');
    child.child({ contactName: 'grandchild-sentinel', userId: 'u-1' }).info('from grandchild');

    expect(lines.join('')).not.toContain('bound@example.test');
    expect(lines.join('')).not.toContain('grandchild-sentinel');
    expect(entries()[0]).toMatchObject({ email: REDACTED, role: 'ADMIN' });
    expect(entries()[1]).toMatchObject({ contactName: REDACTED, userId: 'u-1', role: 'ADMIN' });
  });

  it('copes with circular objects', () => {
    const { logger, entries } = captureLogger();
    const loop: Record<string, unknown> = { name: 'loop', token: 'sentinel-loop' };
    loop.self = loop;
    logger.info({ loop });
    expect(entries()[0]).toMatchObject({ loop: { name: 'loop', token: REDACTED } });
  });

  it('copes with errors that lead back to themselves', () => {
    const { logger, lines, entries } = captureLogger();
    const error = Object.assign(new Error('boom'), { ctx: {} });
    error.ctx = { err: error, email: 'loop@example.test' };
    const [a, b] = [new Error('a'), new Error('b')];
    Object.assign(a, { other: b });
    Object.assign(b, { list: [a] });

    logger.error({ err: error }, 'one');
    logger.error(error);
    logger.child({ err: error }).error({ err: a }, 'two');

    expect(entries()).toHaveLength(3);
    expect(entries()[0]).toMatchObject({
      err: { message: 'boom', ctx: { err: '[Circular]', email: REDACTED } },
    });
    expect(entries()[2]).toMatchObject({
      err: { message: 'a', other: { message: 'b', list: ['[Circular]'] } },
    });
    expect(lines.join('')).not.toContain('loop@example.test');
  });

  it('redacts fields of errors inside errors, and keeps their code', () => {
    const { logger, lines, entries } = captureLogger();
    const inner = Object.assign(new Error('inner'), { code: 'E_INNER', email: 'in@example.test' });
    const outer = Object.assign(new AggregateError([inner], 'outer'), { inner });
    logger.error({ err: outer }, 'failed');

    expect(lines.join('')).not.toContain('in@example.test');
    const nested = { type: 'Error', message: 'inner', code: 'E_INNER', email: REDACTED };
    expect(entries()[0]).toMatchObject({ err: { inner: nested, aggregateErrors: [nested] } });
  });

  it('redacts bookerName and lineUserId', () => {
    const { logger, lines, entries } = captureLogger();
    logger.info({ bookerName: 'sentinel-booker', booking: { lineUserId: 'sentinel-line' } });
    expect(lines.join('')).not.toContain('sentinel-');
    expect(entries()[0]).toMatchObject({ bookerName: REDACTED, booking: { lineUserId: REDACTED } });
  });

  it('redacts own fields of class instances, and keeps dates readable', () => {
    class Booking {
      readonly email = 'instance@example.test';
      readonly room = '301';
      readonly createdAt = new Date('2026-12-16T03:00:00Z');
      readonly page = new URL('https://dorm.example.test/verify?token=sentinel-query');
      readonly wire = { toJSON: () => ({ phone: '0812345678', ok: true }) };
      readonly socket = Object.assign(new EventEmitter(), { rawHeaders: ['Cookie', 'sentinel-c'] });
    }
    const { logger, lines, entries } = captureLogger();
    logger.info({ booking: new Booking(), list: [new Booking()], at: new Date(0) }, 'object');
    logger.error({ err: Object.assign(new Error('x'), { booking: new Booking() }) }, 'error');

    const text = lines.join('');
    for (const value of ['instance@example.test', 'sentinel-', '0812345678']) {
      expect(text).not.toContain(value);
    }
    const booking = {
      email: REDACTED,
      room: '301',
      createdAt: '2026-12-16T03:00:00.000Z',
      page: 'https://dorm.example.test/verify',
      wire: { phone: REDACTED, ok: true },
      socket: '[EventEmitter]',
    };
    expect(entries()[0]).toMatchObject({
      booking,
      list: [booking],
      at: '1970-01-01T00:00:00.000Z',
    });
    expect(entries()[1]).toMatchObject({ err: { booking } });
  });

  it('writes req and res that are not Fastify objects as they are, scrubbed', () => {
    const { logger, entries } = captureLogger();
    logger.info({ req: { url: '/a', cookie: 'sentinel' }, res: null });
    expect(entries()[0]).toMatchObject({ req: { url: '/a', cookie: REDACTED }, res: null });
  });

  it('does not follow a chain of class instances for long', () => {
    class Link {
      constructor(
        readonly at: Date,
        readonly next?: Link,
      ) {}
    }
    const at = new Date(0);
    const { logger, entries } = captureLogger();
    logger.info({ chain: new Link(at, new Link(at, new Link(at))) });
    const seen = { at: '1970-01-01T00:00:00.000Z' };
    expect(entries()[0]).toMatchObject({
      chain: { ...seen, next: { ...seen, next: '[Link]' } },
    });
  });

  it.each(['?', '#', ';'])('cuts the logged request URL at %s', (separator) => {
    const { logger, entries } = captureLogger();
    const req = {
      method: 'GET',
      url: `/api/verify${separator}token=sentinel?a#b;c`,
      host: 'dorm.example.test',
      ip: '127.0.0.1',
      socket: { remotePort: 1 },
    };
    logger.info({ req: Object.assign(Object.create({}), req) }, 'incoming');
    expect(entries()[0]).toMatchObject({ req: { method: 'GET', url: '/api/verify' } });
  });

  it('does not change the object that was logged', () => {
    const { logger } = captureLogger();
    const payload = { email: 'keep@example.test' };
    logger.info({ payload });
    expect(payload.email).toBe('keep@example.test');
  });
});

/** A driver error as node-postgres builds it from the server's ErrorResponse. */
function pgError(message: string, fields: Partial<pg.DatabaseError>): pg.DatabaseError {
  return Object.assign(new pg.DatabaseError(message, 0, 'error'), fields);
}

describe('createLogger with database errors', () => {
  const EMAIL = 'db-sentinel@example.test';
  const PHONE = '0890001122';

  const uniqueViolation = () =>
    new DrizzleQueryError(
      'insert into "bookings" ("contact_email", "contact_phone") values ($1, $2)',
      [EMAIL, PHONE],
      pgError('duplicate key value violates unique constraint "bookings_one_active_per_email_uq"', {
        code: '23505',
        severity: 'ERROR',
        table: 'bookings',
        constraint: 'bookings_one_active_per_email_uq',
        detail: `Key (lower(contact_email))=(${EMAIL}) already exists.`,
        where: `SQL statement with ${PHONE}`,
        internalQuery: `select '${EMAIL}'`,
      }),
    );

  it('keeps code, constraint, table and SQL text but drops values, however the error is logged', () => {
    const { logger, lines, entries } = captureLogger();
    const error = uniqueViolation();

    logger.error({ err: error }, 'insert failed');
    logger.error(error);
    logger.error({ err: error });
    logger.warn({ error, nested: { again: error } }, 'under other keys');
    logger.child({ err: error }).info('as a child binding');

    const text = lines.join('');
    expect(text).not.toContain(EMAIL);
    expect(text).not.toContain(PHONE);
    expect(entries()).toHaveLength(5);
    for (const entry of entries()) expect(JSON.stringify(entry)).toContain('23505');

    const [first, second, third] = entries() as { err: Record<string, unknown>; msg: string }[];
    expect(first?.err).toMatchObject({
      type: 'DrizzleQueryError',
      message:
        'Failed query: insert into "bookings" ("contact_email", "contact_phone") values ($1, $2): ' +
        'duplicate key value violates unique constraint "bookings_one_active_per_email_uq"',
      db: {
        code: '23505',
        constraint: 'bookings_one_active_per_email_uq',
        table: 'bookings',
      },
    });
    expect(first?.err).not.toHaveProperty('params');
    expect(first?.err.stack).toEqual(expect.stringContaining('log.test.ts'));
    // Without a message, pino would use the raw error message (which lists the parameters).
    expect(second?.msg).toMatch(/^Failed query: insert into "bookings"/);
    expect(third?.msg).toMatch(/^Failed query: insert into "bookings"/);
  });

  it('finds database errors in the cause chain and in other fields of an error', () => {
    const { logger, lines } = captureLogger();
    const domain = new DomainError('ACTIVE_BOOKING_EXISTS', 'อีเมลนี้มีการจองอยู่แล้ว', {
      cause: uniqueViolation(),
    });
    const wrapped = Object.assign(new Error('save failed'), { original: uniqueViolation() });

    logger.error({ err: domain }, 'domain error');
    logger.error({ err: wrapped }, 'wrapped error');

    const text = lines.join('');
    expect(text).not.toContain(EMAIL);
    expect(text).not.toContain(PHONE);
    expect(text).toContain('ACTIVE_BOOKING_EXISTS');
    expect(text).toContain('bookings_one_active_per_email_uq');
  });

  it('withholds messages of data errors, which quote the input', () => {
    const { logger, lines, entries } = captureLogger();
    logger.error(
      {
        err: pgError(`invalid input syntax for type uuid: "${EMAIL}"`, {
          code: '22P02',
          severity: 'ERROR',
        }),
      },
      'query failed',
    );

    expect(lines.join('')).not.toContain(EMAIL);
    expect(entries()[0]).toMatchObject({
      err: { code: '22P02', message: expect.stringContaining('message withheld') },
    });
  });

  it('drops lines of user text that look like stack frames', () => {
    const { logger, lines } = captureLogger();
    const note = `first line\n    at ${EMAIL}`;
    logger.error({ err: new DrizzleQueryError('update "bookings" set "admin_note" = $1', [note]) });
    expect(lines.join('')).not.toContain(EMAIL);
  });

  it('does not change the error that was logged', () => {
    const { logger } = captureLogger();
    const error = uniqueViolation();
    logger.error({ err: error }, 'failed');
    expect(error.params).toEqual([EMAIL, PHONE]);
    expect((error.cause as pg.DatabaseError).detail).toContain(EMAIL);
  });
});
