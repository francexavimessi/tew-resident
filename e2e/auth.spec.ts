import { type APIRequestContext, expect, type Page, test } from '@playwright/test';

import {
  checkIn,
  checkOut,
  type CheckedIn,
  createAdmin,
  type Credentials,
  fillLogin,
  newEmail,
  post,
  setFirstPassword,
  signedInClient,
} from './support/accounts.ts';
import { withE2eDb } from './support/db.ts';
import { linkIn, mailsTo, waitForMail } from './support/mailpit.ts';
import { BASE_URL } from './support/stack.ts';

const AUTH_PAGES = ['/login', '/forgot-password', '/set-password', '/reset-password'];

const path = (page: Page) => page.url().slice(BASE_URL.length);
const menu = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'บัญชี' });

async function logOut(page: Page): Promise<void> {
  await menu(page).click();
  await page.getByRole('banner').getByRole('button', { name: 'ออกจากระบบ' }).click();
  await expect(page).toHaveURL('/login');
}

let adminAccount: Credentials;
let admin: APIRequestContext;

test.beforeAll(async () => {
  adminAccount = createAdmin();
  admin = await signedInClient(adminAccount);
});
test.afterAll(() => admin.dispose());

/** A resident for one test, moved out afterwards so the other specs find the room free. */
async function withResident(run: (resident: CheckedIn) => Promise<void>): Promise<void> {
  const resident = await checkIn(admin, 'resident');
  let isMovedOut = false;
  try {
    await run(resident);
    isMovedOut = await withE2eDb(async (db) => {
      const { rowCount } = await db.query(
        `SELECT 1 FROM tenancies WHERE id = $1 AND status = 'ENDED'`,
        [resident.tenancyId],
      );
      return rowCount === 1;
    });
  } finally {
    if (!isMovedOut) await checkOut(admin, resident);
  }
}

test('nobody can sign up (AC-7)', async ({ page }) => {
  expect((await page.goto('/register'))?.status()).toBe(404);
  await page.goto('/login');
  await expect(page.getByText('บัญชีผู้อาศัยสร้างให้ตอนเข้าพัก — จองหรือนัดดูห้องได้โดยไม่ต้องมีบัญชี')).toBeVisible();
  await expect(page.getByRole('link', { name: /สมัคร/ })).toHaveCount(0);
});

test('a new resident sets a password from the email, sees their room, logs out and in (AC-7, AC-15)', async ({
  page,
  context,
}) => {
  await withResident(async (resident) => {
    const mail = await waitForMail(resident.email, { subject: 'ตั้งรหัสผ่าน' });
    const link = linkIn(mail, '/set-password');
    const token = new URL(link).hash.replace('#token=', '');
    const seen: string[] = [];
    context.on('request', (request) => {
      seen.push(request.url(), JSON.stringify(request.headers()));
    });

    await page.goto(link);
    await expect(page).toHaveURL('/set-password');
    const first = page.getByLabel('รหัสผ่านใหม่', { exact: true });
    const second = page.getByLabel('รหัสผ่านใหม่อีกครั้ง');
    const save = page.getByRole('button', { name: 'บันทึกรหัสผ่าน' });
    await first.fill('my first password');
    await second.fill('my first passwort');
    await save.click();
    await expect(second).toBeFocused();
    await expect(second).toHaveAccessibleDescription('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
    await second.fill('my first password');
    await save.click();

    await expect(page).toHaveURL('/resident');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(resident.fullName);
    await expect(page.getByText(`ห้อง ${resident.roomNumber}`, { exact: true })).toBeVisible();
    expect((await page.reload())?.status()).toBe(200);
    // The token went to the API in a body, and nowhere else.
    expect(seen.filter((text) => text.includes(token))).toEqual([]);
    expect(
      await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage })),
    ).not.toContain(token);

    await logOut(page);
    await page.goBack();
    await expect(page).toHaveURL('/login?next=/resident');
    await expect(page.getByText(resident.fullName)).toHaveCount(0);

    await fillLogin(page, { email: ` ${resident.email.toUpperCase()} `, password: 'wrong' });
    await expect(page.getByRole('main').getByRole('alert')).toContainText('อีเมลหรือรหัสผ่านไม่ถูกต้อง');
    await fillLogin(page, { email: resident.email, password: 'my first password' });
    await expect(page).toHaveURL('/resident');

    // The link works once.
    await page.goto('/privacy');
    await page.goto(link);
    await first.fill('another password');
    await second.fill('another password');
    await save.click();
    await expect(page.getByRole('heading', { name: 'ลิงก์หมดอายุหรือถูกใช้แล้ว' })).toBeFocused();
    await page.getByRole('link', { name: 'ขอลิงก์ใหม่' }).click();
    await expect(page).toHaveURL('/forgot-password');
    await page.goBack();
    expect(path(page)).toBe('/set-password');
  });
});

test('a reload of the password page asks to open the link again', async ({ page }) => {
  await page.goto('/reset-password#token=abc');
  await expect(page.getByLabel('รหัสผ่านใหม่', { exact: true })).toBeVisible();
  await expect(page).toHaveURL('/reset-password');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'เปิดลิงก์จากอีเมลอีกครั้ง' })).toBeVisible();
});

test('a guest is asked to log in, and comes back to the page (AC-8)', async ({ page }) => {
  await page.goto('/my/account');
  await expect(page).toHaveURL('/login?next=/my/account');
  await fillLogin(page, adminAccount);
  await expect(page).toHaveURL('/my/account');

  await page.context().clearCookies();
  for (const wanted of ['/admin/rooms', '/resident', '/change-password']) {
    await page.goto(wanted);
    await expect(page).toHaveURL(`/login?next=${wanted}`);
  }
});

test('guests are not sent to the login page where no account is needed (AC-8)', async ({
  request,
}) => {
  for (const open of ['/my/bookings', '/verify', '/rooms', '/privacy']) {
    const response = await request.get(open, { maxRedirects: 0 });
    expect(response.status(), open).toBe(200);
  }
  // 404 until T30 builds it.
  expect([200, 404]).toContain((await request.get('/visit', { maxRedirects: 0 })).status());
});

test('a cookie without a session is not a login, and does not loop', async ({ page, context }) => {
  await context.addCookies([
    { name: 'tr_session', value: 'x'.repeat(43), url: BASE_URL, httpOnly: true },
  ]);
  await page.goto('/resident?from=mail');
  await expect(page).toHaveURL('/login?next=/resident%3Ffrom%3Dmail');
  await expect(page.getByLabel('รหัสผ่าน', { exact: true })).toBeVisible();
});

test('an admin gets 403 at /resident, in Thai and without a redirect (AC-8)', async ({ page }) => {
  await page.goto('/login?next=/resident');
  await fillLogin(page, adminAccount);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('บัญชีของคุณเปิดหน้านี้ไม่ได้');
  const response = await page.goto('/resident');
  expect(response?.status()).toBe(403);
  await expect(page).toHaveURL('/resident');
  await expect(page.locator('meta[name=robots]').first()).toHaveAttribute('content', /noindex/);
  expect((await page.goto('/forbidden'))?.status()).toBe(403);

  await page.getByRole('link', { name: 'บัญชีของฉัน' }).click();
  await expect(page).toHaveURL('/my/account');
  await page.goto('/login');
  await expect(page).toHaveURL('/admin');
});

test('moving out closes /resident at once, also for a page that is open (AC-16)', async ({
  page,
}) => {
  await withResident(async (resident) => {
    const account = await setFirstPassword(resident);
    await page.goto('/login?next=/my/account');
    await fillLogin(page, account);
    await expect(page).toHaveURL('/my/account');
    await checkOut(admin, resident);

    // The menu still has the link; a click loads no new document, and the page checks by itself.
    await menu(page).click();
    await page.getByRole('link', { name: 'ห้องของฉัน' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('บัญชีของคุณเปิดหน้านี้ไม่ได้');
    expect((await page.goto('/resident'))?.status()).toBe(403);
    expect((await page.goto('/my/account'))?.status()).toBe(200);
  });
});

test('a forgotten password is reset by email, and the answer gives nobody away (AC-33)', async ({
  page,
  browser,
}) => {
  await withResident(async (resident) => {
    const old = await setFirstPassword(resident);
    const elsewhere = await browser.newPage({ baseURL: BASE_URL });
    await elsewhere.goto('/login');
    await fillLogin(elsewhere, old);
    await expect(elsewhere).toHaveURL('/resident');

    const stranger = newEmail('stranger');
    const answers = [];
    for (const email of [stranger, resident.email]) {
      await page.goto('/login');
      await page.getByRole('link', { name: 'ลืมรหัสผ่าน' }).click();
      await expect(page).toHaveURL('/forgot-password');
      await page.getByRole('textbox', { name: 'อีเมล' }).fill(email);
      await page.getByRole('button', { name: 'ส่งลิงก์ตั้งรหัสผ่าน' }).click();
      await expect(page.getByRole('heading', { name: 'ตรวจอีเมลของคุณ' })).toBeFocused();
      answers.push(await page.getByRole('main').innerHTML());
    }
    expect(answers[1]).toBe(answers[0]);

    const mail = await waitForMail(resident.email, { subject: 'ตั้งรหัสผ่านใหม่' });
    expect(await mailsTo(stranger)).toEqual([]);
    await page.goto(linkIn(mail, '/reset-password'));
    await page.getByLabel('รหัสผ่านใหม่', { exact: true }).fill('a better password');
    await page.getByLabel('รหัสผ่านใหม่อีกครั้ง').fill('a better password');
    await page.getByRole('button', { name: 'บันทึกรหัสผ่าน' }).click();
    await expect(page).toHaveURL('/resident');

    await elsewhere.reload();
    await expect(elsewhere).toHaveURL('/login?next=/resident');
    await fillLogin(elsewhere, old);
    await expect(elsewhere.getByRole('main').getByRole('alert')).toBeVisible();
    await fillLogin(elsewhere, { ...old, password: 'a better password' });
    await expect(elsewhere).toHaveURL('/resident');
    await elsewhere.close();
  });
});

test('a temporary password must be changed before anything else (AC-33)', async ({ page }) => {
  const colleague = createAdmin('colleague');
  const id = await withE2eDb(async (db) => {
    const { rows } = await db.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [
      colleague.email,
    ]);
    return rows[0]?.id;
  });
  const answer = await post<Record<string, string>>(admin, `/api/admin/users/${id}/reset-password`);
  const temporary = answer.temporaryPassword;
  if (!temporary) throw new Error(`no temporary password in ${Object.keys(answer).join()}`);

  await page.goto('/my/account');
  await fillLogin(page, { email: colleague.email, password: temporary });
  await expect(page).toHaveURL('/change-password?next=/my/account');
  await page.goto('/my/account');
  await expect(page).toHaveURL('/change-password?next=/my/account');

  await page.getByLabel('รหัสผ่านปัจจุบัน').fill(temporary);
  await page.getByLabel('รหัสผ่านใหม่', { exact: true }).fill('my own password');
  await page.getByLabel('รหัสผ่านใหม่อีกครั้ง').fill('my own password');
  await page.getByRole('button', { name: 'เปลี่ยนรหัสผ่าน' }).click();
  await expect(page).toHaveURL('/my/account');
});

test('the account page saves the profile, and keeps the text when the session has ended', async ({
  page,
}) => {
  await withResident(async (resident) => {
    await page.goto('/login?next=/my/account');
    await fillLogin(page, await setFirstPassword(resident));
    const name = page.getByLabel('ชื่อ-นามสกุล');
    await name.fill('ชื่อใหม่ ทดสอบ');
    await page.getByRole('button', { name: 'บันทึก' }).click();
    await expect(page.getByText('บันทึกแล้ว')).toBeVisible();
    await menu(page).click();
    await expect(page.getByRole('banner').getByText('ชื่อใหม่ ทดสอบ')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.context().clearCookies();
    await name.fill('ยังไม่ได้บันทึก');
    await page.getByRole('button', { name: 'บันทึก' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toBeFocused();
    await expect(name).toHaveValue('ยังไม่ได้บันทึก');
    await page.getByRole('link', { name: 'เข้าสู่ระบบอีกครั้ง' }).click();
    await expect(page).toHaveURL('/login?next=/my/account');
  });
});

test('`next` never leads out of the site', async ({ page }) => {
  for (const next of [
    '//evil.example',
    'https://evil.example',
    '/\\evil.example',
    'javascript:alert(1)',
    '/%2Fevil.example',
    '/.//evil.example',
    '/login',
  ]) {
    await page.context().clearCookies();
    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    await fillLogin(page, adminAccount);
    await expect(page, next).toHaveURL('/admin');
    // Already signed in: the server's redirect follows the same rule.
    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    expect(page.url(), next).toBe(`${BASE_URL}/admin`);
  }
});

test('the account pages are kept out of search engines and caches (AC-35)', async ({ request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text();
  for (const url of AUTH_PAGES) {
    const response = await request.get(url);
    expect(response.status(), url).toBe(200);
    expect(await response.text(), url).toMatch(/<meta name="robots" content="noindex, nofollow"/);
    expect(response.headers()['cache-control'], url).toContain('no-store');
    expect(sitemap).not.toContain(url);
  }
  for (const url of ['/resident', '/my/account', '/admin']) {
    expect(sitemap).not.toContain(`${BASE_URL}${url}`);
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the login form says what it needs and sends nothing', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByText(/กรุณาเปิด JavaScript/)).toBeVisible();
    await expect(page.getByRole('main').getByRole('button', { name: 'เข้าสู่ระบบ' })).toBeDisabled();
    await page.getByRole('textbox', { name: 'อีเมล' }).fill('a@example.test');
    await page.getByLabel('รหัสผ่าน', { exact: true }).fill('secret');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/login');
    await expect(page.getByRole('textbox', { name: 'อีเมล' })).toHaveValue('a@example.test');
  });
});

test('what was typed before JavaScript ran is kept, and sent', async ({ page }) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/_next/static/**/*.js', async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/login', { waitUntil: 'commit' });
  await page.getByRole('textbox', { name: 'อีเมล' }).fill(adminAccount.email);
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill(adminAccount.password);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/login');
  release();
  await page.getByRole('main').getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
  await expect(page).toHaveURL('/admin');
});

const FLIGHT_SCRIPT = /<script[^>]*>self\.__next_f\.push\((\[1,"(?:[^"\\]|\\.)*"\])\)<\/script>/g;
/** Ids of the response itself, such as the request id, may differ. */
const withoutIds = (text: string) => text.replace(/[A-Za-z0-9_-]{20,24}/g, '');

/**
 * A page as its HTML and the rows of its flight data. React streams the rows in the order in which
 * they are ready, so they are sorted. A row is `id:…` up to a line end, or `id:T<bytes in hex>,…`
 * for a long text, which has no line end after it. One script may hold a part of a row.
 */
function pageParts(document: string): { html: string; rows: string[] } {
  const chunks = [...document.matchAll(FLIGHT_SCRIPT)].map(
    ([, args]) => (JSON.parse(args!) as [number, string])[1],
  );
  const data = Buffer.from(chunks.join(''));
  const rows: string[] = [];
  for (let start = 0; start < data.length;) {
    const head = /^[0-9a-f]*:(?:T([0-9a-f]+),)?/.exec(data.toString('latin1', start, start + 40));
    if (!head) throw new Error(`not a flight row: ${data.toString('utf8', start, start + 80)}`);
    const lineEnd = data.indexOf('\n', start);
    const end = head[1]
      ? start + head[0].length + parseInt(head[1], 16)
      : lineEnd === -1
        ? data.length
        : lineEnd + 1;
    rows.push(withoutIds(data.toString('utf8', start, end)));
    start = end;
  }
  return { html: withoutIds(document.replace(FLIGHT_SCRIPT, '')), rows: rows.sort() };
}

test('a public page is the same HTML for everybody; the menu comes afterwards, without a shift', async ({
  page,
}) => {
  const parts = async () => pageParts(await (await page.request.get('/rooms')).text());
  const asGuest = await parts();
  // The comparison below must have something to compare.
  expect(asGuest.html).toContain('</html>');
  expect(asGuest.rows.length).toBeGreaterThan(10);
  const calls: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/auth/')) calls.push(request.url());
  });
  await page.goto('/rooms');
  const link = page.getByRole('banner').getByRole('link', { name: 'เข้าสู่ระบบ' });
  await expect(link).toHaveAttribute('href', '/login');
  const before = await page.getByRole('banner').getByRole('link', { name: 'ห้องว่าง' }).boundingBox();
  await page.waitForLoadState('networkidle');
  expect(calls).toEqual([]);

  await link.click();
  await fillLogin(page, adminAccount);
  await expect(page).toHaveURL('/admin');
  const asAdmin = await parts();
  expect(asAdmin.html).toBe(asGuest.html);
  expect(asAdmin.rows).toEqual(asGuest.rows);

  await page.goto('/rooms');
  await expect(menu(page)).toBeVisible();
  expect(
    await page.getByRole('banner').getByRole('link', { name: 'ห้องว่าง' }).boundingBox(),
  ).toEqual(before);
  await logOut(page);
});
