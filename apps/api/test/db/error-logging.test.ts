import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import { DomainError } from '../../src/http/errors';
import { createLogger } from '../../src/log';
import { catchPgError, useTestDb } from '../db';
import { createBooking, createRoom } from '../factories';

const t = useTestDb();

const EMAIL = 'pii-sentinel@example.test';
const PHONE = '0891234567';
const NAME = 'ชื่อ-SENTINEL';

function captureLogs() {
  const lines: string[] = [];
  const logger = createLogger({
    level: 'info',
    destination: { write: (line: string) => void lines.push(line) },
  });
  return { logger, text: () => lines.join('') };
}

/** Runs `action`, expecting it to fail, and returns what it threw. */
async function thrownBy(action: PromiseLike<unknown>): Promise<Error> {
  try {
    await action;
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected the query to fail');
}

describe('logging database errors (no PII in logs)', () => {
  it('logs a unique violation with its code and constraint but without the duplicate email', async () => {
    await createBooking(t.db, { contactEmail: EMAIL, contactPhone: PHONE, contactName: NAME });
    const error = await thrownBy(
      createBooking(t.db, { contactEmail: EMAIL, contactPhone: PHONE, contactName: NAME }),
    );
    // Drizzle wraps the driver error; both carry the values the log must not see.
    expect(error).toBeInstanceOf(DrizzleQueryError);
    expect((await catchPgError(Promise.reject(error))).detail).toContain(EMAIL);

    const { logger, text } = captureLogs();
    logger.error({ err: error }, 'insert failed');
    logger.error(error);
    logger.warn({
      err: new DomainError('ACTIVE_BOOKING_EXISTS', 'มีการจองอยู่แล้ว', { cause: error }),
    });
    logger.info({ error }, 'other key');

    expect(text()).not.toContain(EMAIL);
    expect(text()).not.toContain(PHONE);
    expect(text()).not.toContain(NAME);
    expect(text()).toContain('23505');
    expect(text()).toContain('bookings_one_active_per_email_uq');
  });

  it('logs a check violation without the "Failing row contains" detail', async () => {
    const room = await createRoom(t.db);
    const error = await thrownBy(
      createBooking(t.db, {
        roomId: room.id,
        contactEmail: EMAIL,
        contactPhone: PHONE,
        contactName: NAME,
        status: 'REJECTED',
      }),
    );
    expect((await catchPgError(Promise.reject(error))).detail).toContain(PHONE);

    const { logger, text } = captureLogs();
    logger.error({ err: error }, 'insert failed');

    expect(text()).not.toContain(EMAIL);
    expect(text()).not.toContain(PHONE);
    expect(text()).not.toContain(NAME);
    expect(text()).toContain('bookings_reject_reason_ck');
  });

  it('withholds the message of a data error, which quotes the input', async () => {
    const error = await thrownBy(t.pool.query('SELECT $1::uuid', [EMAIL]));
    expect(error.message).toContain(EMAIL);

    const { logger, text } = captureLogs();
    logger.error({ err: error }, 'query failed');

    expect(text()).not.toContain(EMAIL);
    expect(text()).toContain('22P02');
  });
});
