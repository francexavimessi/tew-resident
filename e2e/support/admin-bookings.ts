/** The bookings, tenancies and blocks a spec made as the dorm, and the dorm as it was before. */
import { type APIRequestContext, expect } from '@playwright/test';

import { post } from './accounts.ts';
import { bangkokToday } from './bookings.ts';
import { withE2eDb } from './db.ts';

/**
 * Ends every booking and tenancy of the emails that start with `<prefix>-` (see newEmail), unblocks
 * them and opens their rooms again: for afterEach, whatever failed before.
 */
export async function restoreDorm(admin: APIRequestContext, prefix: string): Promise<void> {
  const mine = await withE2eDb(async (db) => {
    const ids = async (sql: string) => {
      const { rows } = await db.query<{ id: string }>(sql, [`${prefix}-%@example.test`]);
      return rows.map(({ id }) => id);
    };
    const bookings = 'SELECT id FROM bookings WHERE contact_email LIKE $1 AND status =';
    return {
      pending: await ids(`${bookings} 'PENDING'`),
      approved: await ids(`${bookings} 'APPROVED'`),
      tenancies: await ids(
        `SELECT t.id FROM tenancies t JOIN users u ON u.id = t.user_id
         WHERE t.status = 'ACTIVE' AND u.email LIKE $1`,
      ),
      closed: await ids(
        `SELECT DISTINCT r.id FROM rooms r JOIN bookings b ON b.room_id = r.id
         WHERE r.is_under_maintenance AND b.contact_email LIKE $1`,
      ),
      blocks: await ids(
        `SELECT id FROM blocklist_entries WHERE removed_at IS NULL AND value LIKE $1`,
      ),
    };
  });
  const reason = 'จบการทดสอบ';
  for (const id of mine.pending) await post(admin, `/api/admin/bookings/${id}/reject`, { reason });
  for (const id of mine.approved) await post(admin, `/api/admin/bookings/${id}/cancel`, { reason });
  for (const id of mine.tenancies) {
    const leaving = { endDate: bangkokToday(), roomStatus: 'AVAILABLE' };
    await post(admin, `/api/admin/tenancies/${id}/check-out`, leaving);
  }
  for (const id of mine.closed) {
    const answer = await admin.put(`/api/admin/rooms/${id}/maintenance`, { data: { on: false } });
    expect(answer.ok(), await answer.text()).toBe(true);
  }
  for (const id of mine.blocks) {
    await post(admin, `/api/admin/blocklist/${id}/unblock`, { reason });
  }
}

/** Books a room on behalf of `contactEmail`, moving in today. */
export const bookFor = (admin: APIRequestContext, roomNumber: string, contactEmail: string) =>
  post<{ id: string }>(admin, '/api/admin/bookings', {
    roomNumber,
    moveInDate: bangkokToday(),
    contactName: 'สมชาย ทดสอบ',
    contactPhone: '0812345678',
    contactEmail,
  });
