/** Booking as a guest, for the specs, and putting the dorm back as it was afterwards. */
import { type APIRequestContext, expect, type Page } from '@playwright/test';

import type { PublicRoomCard } from '../../packages/shared/src/schemas/public.ts';
import { post } from './accounts.ts';
import { allRooms } from './api.ts';
import { withE2eDb } from './db.ts';
import { waitForMail } from './mailpit.ts';

export const GUEST_NAME = 'สมหญิง ทดสอบ';

/** Every request of a run comes from one address, so each test starts with none counted. */
export const forgetRequests = () => withE2eDb((client) => client.query('DELETE FROM rate_events'));

/** Rejects, as the dorm, what the guests of the specs booked: their rooms are free again. */
export async function cancelGuestBookings(admin: APIRequestContext): Promise<void> {
  const { rows } = await withE2eDb((client) =>
    client.query<{ id: string }>(
      `SELECT id FROM bookings
       WHERE status = 'PENDING' AND source = 'WEB' AND contact_email LIKE '%@example.test'`,
    ),
  );
  for (const { id } of rows) {
    await post(admin, `/api/admin/bookings/${id}/reject`, { reason: 'จบการทดสอบ' });
  }
}

export async function freeRooms(
  request: APIRequestContext,
  count: number,
): Promise<PublicRoomCard[]> {
  const free = (await allRooms(request)).filter((room) => room.status === 'AVAILABLE');
  expect(free.length, 'free rooms in the seeded dorm').toBeGreaterThanOrEqual(count);
  return free.slice(0, count);
}

export const changeSettings = async (admin: APIRequestContext, changes: object) => {
  const response = await admin.put('/api/admin/settings', { data: changes });
  expect(response.ok(), await response.text()).toBe(true);
};

/** Today in Bangkok, `YYYY-MM-DD`. */
export const bangkokToday = () =>
  new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });

/** The step where the code is typed. */
export const codeField = (page: Page) => page.getByRole('textbox', { name: 'รหัส 6 หลัก' });
export const heading = (page: Page, name: string | RegExp) =>
  page.getByRole('main').getByRole('heading', { name });

/** Opens the booking form of a room and fills it in, without sending it. */
export async function fillBooking(page: Page, roomNumber: string, email: string): Promise<void> {
  await page.goto(`/rooms/${roomNumber}/book`);
  await page.getByLabel('ชื่อ-นามสกุล').fill(GUEST_NAME);
  await page.getByLabel('เบอร์โทรศัพท์').fill('081-234-5678');
  await page.getByRole('textbox', { name: 'อีเมล' }).fill(email);
  await page.getByLabel('วันที่จะเข้าพัก').fill(bangkokToday());
  await page.getByRole('checkbox', { name: /ยินยอม/ }).check();
}

/** Sends the form, which Turnstile must allow first, and waits for the step of the code. */
export async function sendBooking(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'ส่งคำขอจอง' }).click({ timeout: 20_000 });
  await expect(codeField(page)).toBeVisible();
}

/** The code of the newest of `count` verification emails. */
export async function codeFor(email: string, count = 1): Promise<string> {
  const { subject } = await waitForMail(email, { subject: 'รหัสยืนยัน', count });
  const code = /\d{6}/.exec(subject)?.[0];
  if (!code) throw new Error(`no code in "${subject}"`);
  return code;
}

export async function enterCode(page: Page, code: string): Promise<void> {
  await codeField(page).fill(code);
  await page.getByRole('button', { name: 'ยืนยันอีเมล' }).click();
}

/** A whole booking, up to the page that says it was sent. */
export async function book(page: Page, roomNumber: string, email: string): Promise<void> {
  await fillBooking(page, roomNumber, email);
  await sendBooking(page);
  await enterCode(page, await codeFor(email));
  await expect(heading(page, `ส่งคำขอจองห้อง ${roomNumber} แล้ว`)).toBeVisible();
}
