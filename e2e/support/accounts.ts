/** Accounts for the specs, made the way the dorm makes them: the CLI and the admin API. */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

import { type APIRequestContext, expect, type Page, request as playwright } from '@playwright/test';

import { apiEnvironment } from './api-env.ts';
import { publicRooms } from './api.ts';
import { linkIn, waitForMail } from './mailpit.ts';
import { BASE_URL, REPO_ROOT } from './stack.ts';

export interface Credentials {
  email: string;
  password: string;
}

let made = 0;
/** An address nobody else in this run has. */
export const newEmail = (name: string) =>
  `${name}-${Date.now().toString(36)}${(made += 1)}@example.test`;

/** A client of the API like a browser on the site: with cookies, and the Origin the API asks for. */
export const apiClient = (): Promise<APIRequestContext> =>
  playwright.newContext({ baseURL: BASE_URL, extraHTTPHeaders: { origin: BASE_URL } });

/** POST that must succeed; returns `data`. */
export async function post<T>(client: APIRequestContext, url: string, body?: object): Promise<T> {
  const response = await client.post(url, body === undefined ? {} : { data: body });
  expect(response.ok(), `POST ${url}: ${response.status()} ${await response.text()}`).toBe(true);
  return ((await response.json()) as { data: T }).data;
}

/** An ADMIN account, from the admin-create command of the API image. */
export function createAdmin(name = 'admin'): Credentials {
  const admin = { email: newEmail(name), password: `e2e-admin-${Date.now()}` };
  const result = spawnSync(
    process.execPath,
    ['dist/cli.js', 'admin-create', '--email', admin.email, '--name', 'แอดมินทดสอบ'],
    {
      cwd: path.join(REPO_ROOT, 'apps/api'),
      env: { ...process.env, ...apiEnvironment({ siteIndexable: false }) },
      input: `${admin.password}\n`,
      encoding: 'utf8',
    },
  );
  if (result.status !== 0) throw new Error(`admin-create failed: ${result.stderr}`);
  return admin;
}

export async function signedInClient(who: Credentials): Promise<APIRequestContext> {
  const client = await apiClient();
  await post(client, '/api/auth/login', who);
  return client;
}

export interface CheckedIn {
  email: string;
  fullName: string;
  roomNumber: string;
  tenancyId: string;
}

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Bangkok' });

/** Moves a new resident into a free room, as an admin does. They get the set-password email. */
export async function checkIn(admin: APIRequestContext, name: string): Promise<CheckedIn> {
  const { floors } = await publicRooms(admin, '?available=1');
  const roomNumber = floors
    .flatMap(({ rooms }) => rooms)
    .find((r) => r.status === 'AVAILABLE')?.number;
  if (!roomNumber) throw new Error('the seeded dorm has no available room');
  const email = newEmail(name);
  const fullName = 'สมหญิง ทดสอบ';
  const { id } = await post<{ id: string }>(admin, '/api/admin/bookings', {
    roomNumber,
    moveInDate: today(),
    contactName: fullName,
    contactPhone: '0812345678',
    contactEmail: email,
  });
  await post(admin, `/api/admin/bookings/${id}/approve`);
  const { tenancyId } = await post<{ tenancyId: string }>(
    admin,
    `/api/admin/bookings/${id}/check-in`,
    { startDate: today(), startWaterReading: 10, startElectricReading: 100 },
  );
  return { email, fullName, roomNumber, tenancyId };
}

/** Moves them out again; the room is free as it was before checkIn. */
export async function checkOut(admin: APIRequestContext, { tenancyId }: CheckedIn): Promise<void> {
  await post(admin, `/api/admin/tenancies/${tenancyId}/check-out`, {
    endDate: today(),
    roomStatus: 'AVAILABLE',
  });
}

/** Their first password, set with the emailed link but without the page. */
export async function setFirstPassword({ email }: CheckedIn): Promise<Credentials> {
  const mail = await waitForMail(email, { subject: 'ตั้งรหัสผ่าน' });
  const token = new URL(linkIn(mail, '/set-password')).hash.replace('#token=', '');
  const password = 'e2e resident password';
  const client = await apiClient();
  await post(client, '/api/auth/password-token', { token, password });
  await client.dispose();
  return { email, password };
}

/** Fills in and sends the login form of the page that is open. */
export async function fillLogin(page: Page, { email, password }: Credentials): Promise<void> {
  await page.getByRole('textbox', { name: 'อีเมล' }).fill(email);
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
}

/** Signs in on the login page and opens `path` as a full page load. */
export async function openAs(page: Page, who: Credentials, path: string): Promise<void> {
  await page.goto(`/login?next=${encodeURIComponent(path)}`);
  await fillLogin(page, who);
  await expect(page).toHaveURL(path);
  await page.reload();
}
