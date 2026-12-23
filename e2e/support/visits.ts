/** Viewings as a guest, for the specs, and putting the dorm back as it was afterwards. */
import { type APIRequestContext, expect, type Page } from '@playwright/test';

import type { VisitSlot } from '../../packages/shared/src/schemas/visit-slots.ts';
import type { AdminVisitSchedule } from '../../packages/shared/src/schemas/visits.ts';
import { post } from './accounts.ts';
import { codeField, codeFor, enterCode, GUEST_NAME, heading } from './bookings.ts';
import { withE2eDb } from './db.ts';

export const SENT = 'ส่งคำขอนัดดูห้องแล้ว';
const SCHEDULE = '/api/admin/settings/visit-schedule';

/** Cancels, as the dorm, what the guests of the specs asked for: their places are free again. */
export async function cancelGuestVisits(admin: APIRequestContext): Promise<void> {
  const { rows } = await withE2eDb((client) =>
    client.query<{ id: string }>(
      `SELECT id FROM visits
       WHERE status IN ('REQUESTED', 'CONFIRMED') AND contact_email LIKE '%@example.test'`,
    ),
  );
  for (const { id } of rows) {
    await post(admin, `/api/admin/visits/${id}/cancel`, { reason: 'จบการทดสอบ' });
  }
}

async function putSchedule(admin: APIRequestContext, changes: object): Promise<void> {
  const response = await admin.put(SCHEDULE, { data: changes });
  expect(response.ok(), await response.text()).toBe(true);
}

/** Runs `run` with another schedule, then puts back the one there was, whatever happens. */
export async function withSchedule(
  admin: APIRequestContext,
  changes: Partial<AdminVisitSchedule>,
  run: () => Promise<void>,
): Promise<void> {
  const answer = await admin.get(SCHEDULE);
  const { visitsEnabled, slotMinutes, capacityPerSlot, horizonDays, hours, closures } = (
    (await answer.json()) as { data: AdminVisitSchedule }
  ).data;
  const before = { visitsEnabled, slotMinutes, capacityPerSlot, horizonDays, hours, closures };
  await putSchedule(admin, changes);
  try {
    await run();
  } finally {
    await putSchedule(admin, before);
  }
}

export async function visitSlots(request: APIRequestContext): Promise<VisitSlot[]> {
  const response = await request.get('/api/public/visit-slots');
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { data: { slots: VisitSlot[] } }).data.slots;
}

export const roomBox = (page: Page, number: string) =>
  page.locator(`input[name="roomNumbers"][value="${number}"]`);
export const slotRadio = (page: Page, startsAt: string) =>
  page.locator(`input[name="slotStartsAt"][value="${startsAt}"]`);

/** Chooses the day of the slot, then the slot. */
export async function chooseSlot(page: Page, startsAt: string): Promise<void> {
  const day = new Date(startsAt).toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });
  await page.locator(`input[name="visitDay"][value="${day}"]`).check();
  await slotRadio(page, startsAt).check();
}

export interface VisitToAsk {
  rooms: readonly string[];
  startsAt: string;
  email: string;
}

/** Opens /visit from the link of the first room and fills it in, without sending it. */
export async function fillVisit(page: Page, { rooms, startsAt, email }: VisitToAsk): Promise<void> {
  const [first, ...others] = rooms;
  await page.goto(`/visit?room=${first}`);
  await expect(roomBox(page, first!)).toBeChecked();
  if (others.length > 0) await page.getByRole('button', { name: 'เลือกห้องอื่นเพิ่ม' }).click();
  for (const number of others) await roomBox(page, number).check();
  await chooseSlot(page, startsAt);
  await page.getByLabel('ชื่อ-นามสกุล').fill(GUEST_NAME);
  await page.getByLabel('เบอร์โทรศัพท์').fill('081-234-5678');
  await page.getByRole('textbox', { name: 'อีเมล' }).fill(email);
  await page.getByRole('checkbox', { name: /ยินยอม/ }).check();
}

/** Sends the form, which Turnstile must allow first, and waits for the step of the code. */
export async function sendVisit(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'ส่งคำขอนัดดูห้อง' }).click({ timeout: 20_000 });
  await expect(codeField(page)).toBeVisible();
}

/** A whole request, up to the page that says it was sent. */
export async function askToVisit(page: Page, visit: VisitToAsk): Promise<void> {
  await fillVisit(page, visit);
  await sendVisit(page);
  await enterCode(page, await codeFor(visit.email));
  await expect(heading(page, SENT)).toBeVisible();
}

export interface VisitToMake {
  /** 1 to 5. */
  rooms: readonly string[];
  /** Also in the past, which nobody could ask for. */
  startsAt: string;
  email: string;
  status?: 'REQUESTED' | 'CONFIRMED';
  name?: string;
  note?: string;
}

/** A viewing as if the guest had asked for it with a proven email, without its email and bell. */
export async function makeVisit({
  rooms,
  startsAt,
  email,
  status = 'REQUESTED',
  name = GUEST_NAME,
  note,
}: VisitToMake): Promise<string> {
  return withE2eDb(async (db) => {
    const { rows } = await db.query<{ id: string }>(
      `WITH slot AS (
         INSERT INTO visit_slots (starts_at, ends_at)
         VALUES ($1::timestamptz, $1::timestamptz + interval '30 minutes')
         ON CONFLICT (starts_at) DO UPDATE SET updated_at = now()
         RETURNING id
       )
       INSERT INTO visits
         (slot_id, status, contact_name, contact_email, contact_phone, note, consent_at,
          email_verified_at)
       SELECT id, $2, $3, $4, '0812345678', $5, now(), now() FROM slot
       RETURNING id`,
      [startsAt, status, name, email, note ?? null],
    );
    const { id } = rows[0]!;
    await db.query(
      `INSERT INTO visit_rooms (visit_id, room_id)
       SELECT $1, id FROM rooms WHERE number = ANY($2)`,
      [id, rooms],
    );
    return id;
  });
}

/** 10:00 in Bangkok, this many days before today. */
export const daysAgo = (days: number): string => {
  const day = new Date(Date.now() - days * 86_400_000).toLocaleDateString('sv-SE', {
    timeZone: 'Asia/Bangkok',
  });
  return new Date(`${day}T10:00:00+07:00`).toISOString();
};
