import { expect, type Page } from '@playwright/test';

import { publicRooms } from './support/api.ts';
import { withE2eDb } from './support/db.ts';
import { expectedDorm } from './support/seed-config.ts';
import { test } from './support/test.ts';

/** The floor sections of /rooms, in page order. */
function floorSections(page: Page) {
  return page.getByRole('region', { name: /^ชั้น .* · ว่าง \d+\/\d+ ห้อง$/ });
}

async function roomHrefs(page: Page): Promise<string[]> {
  return page
    .locator('main a[href^="/rooms/"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''));
}

async function hasHorizontalScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

test.describe('/rooms', () => {
  test('AC-1: every floor top first, every room of the config, "ว่าง X/Y" per floor', async ({
    page,
    request,
  }) => {
    const dorm = await expectedDorm();
    const api = await publicRooms(request);

    await page.goto('/rooms?view=plan');

    const available = api.floors.reduce((sum, floor) => sum + floor.availableCount, 0);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`ห้องว่าง ${available} ห้อง`);
    await expect(page.getByText(`จากทั้งหมด ${dorm.rooms.length} ห้อง`)).toBeVisible();

    const sections = floorSections(page);
    await expect(sections).toHaveCount(dorm.floors.length);
    for (const [index, floor] of dorm.floors.entries()) {
      const fromApi = api.floors[index];
      expect(fromApi?.number).toBe(floor.number);
      const section = sections.nth(index);
      await expect(section.getByRole('heading', { level: 2 })).toHaveText(
        `${fromApi?.label} · ว่าง ${fromApi?.availableCount}/${floor.rooms.length} ห้อง`,
      );
      const links = section.getByRole('link');
      await expect(links).toHaveCount(floor.rooms.length);
      expect(
        await links.evaluateAll((all) => all.map((link) => link.getAttribute('href'))),
      ).toEqual(floor.rooms.map((room) => `/rooms/${encodeURIComponent(room.number)}`));
    }

    // Each tile says its number, type, rent and status (in words).
    const first = dorm.floors[0]?.rooms[0];
    const card = api.floors[0]?.rooms[0];
    if (!first || !card) throw new Error('the seed config has no rooms');
    const tile = page.getByRole('link', { name: new RegExp(`^ห้อง ${first.number} `) });
    await expect(tile).toContainText(first.number);
    await expect(tile).toContainText(card.typeName);
    await expect(tile).toContainText(`${(first.rentSatang / 100).toLocaleString('en-US')} บาท`);
  });

  test('AC-41: opens on photo cards; the floor plan view is kept in the URL across a reload', async ({
    page,
  }) => {
    await page.goto('/rooms');
    await expect(page.getByRole('link', { name: 'รูปห้อง' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('article').first()).toBeVisible();

    await page.getByRole('link', { name: 'ผังชั้น' }).click();
    await expect(page).toHaveURL(/[?&]view=plan(&|$)/);
    await expect(page.getByRole('link', { name: 'ผังชั้น' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('article')).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('link', { name: 'ผังชั้น' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('article')).toHaveCount(0);
  });

  test('AC-2: the filters update the URL, and the same URL gives the same rooms elsewhere', async ({
    page,
    browser,
    request,
  }) => {
    const dorm = await expectedDorm();
    const type = dorm.config.roomTypes.find((t) =>
      dorm.rooms.some((r) => r.roomTypeCode === t.code),
    );
    if (!type) throw new Error('the seed config has no room type in use');

    await page.goto('/rooms?view=plan');
    await page.getByLabel('ประเภทห้อง').selectOption(type.code);
    await expect(page).toHaveURL(new RegExp(`[?&]type=${type.code}(&|$)`));
    await page.getByLabel('เฉพาะห้องว่าง').check();
    await expect(page).toHaveURL(/[?&]available=1(&|$)/);
    await page.getByLabel('ราคาต่ำสุด (บาท)').fill('1000');
    await expect(page).toHaveURL(/[?&]min=1000(&|$)/);
    await expect(page).toHaveURL(/[?&]view=plan(&|$)/);

    const api = await publicRooms(request, `?type=${type.code}&available=1&min=1000`);
    const expected = api.floors.flatMap((floor) =>
      floor.rooms.map((room) => `/rooms/${room.number}`),
    );
    await expect.poll(() => roomHrefs(page)).toEqual(expected);
    for (const floor of api.floors) {
      for (const room of floor.rooms) {
        expect(room.status).toBe('AVAILABLE');
        expect(room.typeName).toBe(type.name);
      }
    }

    // A shared link: a new browser context (no cookies, no history) shows the same list.
    const other = await browser.newContext();
    const shared = await other.newPage();
    await shared.goto(page.url());
    expect(await roomHrefs(shared)).toEqual(expected);
    await expect(shared.getByLabel('ประเภทห้อง')).toHaveValue(type.code);
    await expect(shared.getByLabel('เฉพาะห้องว่าง')).toBeChecked();
    await other.close();
  });

  test('AC-2: clearing the filters empties the inputs, and Back fills them again', async ({
    page,
  }) => {
    const min = page.getByLabel('ราคาต่ำสุด (บาท)');
    const max = page.getByLabel('ราคาสูงสุด (บาท)');
    const available = page.getByLabel('เฉพาะห้องว่าง');

    await page.goto('/rooms');
    await available.check();
    await expect(page).toHaveURL(/[?&]available=1(&|$)/);
    // A maximum below the minimum: the page offers "ล้างตัวกรอง".
    await min.fill('5000');
    await max.fill('1000');
    await expect(page).toHaveURL(/[?&]min=5000&max=1000(&|$)/);

    await page.getByRole('link', { name: 'ล้างตัวกรอง' }).click();
    await expect(page).toHaveURL(/\/rooms$/);
    await expect(min).toHaveValue('');
    await expect(max).toHaveValue('');
    await expect(available).not.toBeChecked();

    await page.goBack();
    await expect(page).toHaveURL(/[?&]min=5000&max=1000(&|$)/);
    await expect(min).toHaveValue('5000');
    await expect(max).toHaveValue('1000');
    await expect(available).toBeChecked();

    await page.goForward();
    await expect(page).toHaveURL(/\/rooms$/);
    await expect(min).toHaveValue('');

    // The next change does not bring an old filter back.
    await available.check();
    await expect(page).toHaveURL(/\/rooms\?available=1$/);
  });

  test('a price box keeps focus and text while the URL follows the typing', async ({ page }) => {
    const min = page.getByLabel('ราคาต่ำสุด (บาท)');
    await page.goto('/rooms');
    await min.pressSequentially('3');
    await expect(page).toHaveURL(/[?&]min=3(&|$)/);
    await expect(min).toBeFocused();
    await page.keyboard.type('000');
    await expect(page).toHaveURL(/[?&]min=3000(&|$)/);
    await expect(min).toBeFocused();
    await expect(min).toHaveValue('3000');
  });

  test('a floor chip keeps the other filters and the view', async ({ page }) => {
    const dorm = await expectedDorm();
    const floor = dorm.floors.at(-1);
    if (!floor) throw new Error('the seed config has no floors');

    await page.goto('/rooms?view=plan&available=1');
    await page
      .getByRole('navigation', { name: 'เลือกชั้น' })
      .getByRole('link', { name: `ชั้น ${floor.number}`, exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`floor=${floor.number}`));
    await expect(page).toHaveURL(/available=1/);
    await expect(page).toHaveURL(/view=plan/);
    await expect(floorSections(page)).toHaveCount(1);
  });

  test("a bad filter value shows the API's Thai message, not an error page", async ({ page }) => {
    await page.goto('/rooms?min=abc');
    await expect(page.getByText('ตัวกรองไม่ถูกต้อง')).toBeVisible();
    await expect(page.getByLabel('ราคาต่ำสุด (บาท)')).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('link', { name: 'ล้างตัวกรอง' })).toHaveAttribute('href', '/rooms');
  });

  test('AC-5: a status changed in the database shows on the next load (no cache)', async ({
    page,
    request,
  }) => {
    const api = await publicRooms(request);
    const room = api.floors.flatMap((floor) => floor.rooms).find((r) => r.status === 'AVAILABLE');
    if (!room) throw new Error('the seeded dorm has no available room');
    const tile = page.getByRole('link', { name: new RegExp(`^ห้อง ${room.number} `) });

    await page.goto('/rooms?view=plan');
    await expect(tile).toHaveAccessibleName(new RegExp(`^ห้อง ${room.number} ว่าง `));

    await withE2eDb((db) =>
      db.query('UPDATE rooms SET is_under_maintenance = true WHERE number = $1', [room.number]),
    );
    try {
      const response = await page.reload();
      expect(response?.headers()['cache-control']).toContain('no-store');
      await expect(tile).toHaveAccessibleName(new RegExp(`^ห้อง ${room.number} ปิดปรับปรุง `));
    } finally {
      await withE2eDb((db) =>
        db.query('UPDATE rooms SET is_under_maintenance = false WHERE number = $1', [room.number]),
      );
    }
    await page.reload();
    await expect(tile).toHaveAccessibleName(new RegExp(`^ห้อง ${room.number} ว่าง `));
  });

  test("AC-4: no booker's or tenant's personal data in the public pages or API", async ({
    page,
    request,
  }) => {
    // Demo activity made bookings and accounts with personal data; add a deposit slip to one.
    const slip = await withE2eDb(async (db) => {
      const { rows } = await db.query<{ id: string; storage_key: string }>(
        `INSERT INTO files (kind, storage_key, mime, size_bytes, sha256)
         VALUES ('DEPOSIT_SLIP', 'e2e/sentinel-slip', 'image/webp', 1, repeat('a', 64))
         RETURNING id, storage_key`,
      );
      const file = rows[0];
      if (!file) throw new Error('slip row not created');
      await db.query(
        'UPDATE bookings SET deposit_slip_file_id = $1 WHERE id = (SELECT id FROM bookings ORDER BY created_at LIMIT 1)',
        [file.id],
      );
      return file;
    });

    try {
      const sentinels = await withE2eDb(async (db) => {
        const bookings = await db.query<{ a: string; b: string; c: string }>(
          'SELECT contact_name AS a, contact_email AS b, contact_phone AS c FROM bookings',
        );
        const users = await db.query<{ a: string; b: string; c: string | null }>(
          'SELECT full_name AS a, email AS b, phone AS c FROM users',
        );
        return [...bookings.rows, ...users.rows]
          .flatMap((row) => [row.a, row.b, row.c])
          .filter((value): value is string => Boolean(value));
      });
      expect(sentinels.length).toBeGreaterThan(0);
      const forbidden = [...new Set(sentinels), slip.id, slip.storage_key, '/api/files/'];

      const api = await publicRooms(request);
      const someRoom = api.floors[0]?.rooms[0]?.number ?? '';
      const sources: Record<string, string> = {};
      for (const path of [
        '/',
        '/rooms',
        '/rooms?view=plan',
        '/api/public/site',
        '/api/public/rooms',
        '/api/public/room-types',
        `/api/public/rooms/${encodeURIComponent(someRoom)}`,
      ]) {
        const response = await request.get(path);
        expect(response.status(), path).toBe(200);
        sources[path] = await response.text();
      }
      // The rendered DOM too, after hydration.
      await page.goto('/rooms?view=plan');
      sources['DOM /rooms?view=plan'] = await page.content();

      for (const [path, body] of Object.entries(sources)) {
        for (const value of forbidden) {
          expect(body.includes(value), `${path} contains "${value}"`).toBe(false);
        }
      }
    } finally {
      await withE2eDb(async (db) => {
        await db.query(
          'UPDATE bookings SET deposit_slip_file_id = NULL WHERE deposit_slip_file_id = $1',
          [slip.id],
        );
        await db.query('DELETE FROM files WHERE id = $1', [slip.id]);
      });
    }
  });
});

test.describe('/rooms on a 360px phone', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  for (const view of ['photos', 'plan'] as const) {
    test(`AC-6: ${view} view has no sideways scroll and says every status in words`, async ({
      page,
    }) => {
      await page.goto(`/rooms?view=${view}`);
      await expect(floorSections(page).first()).toBeVisible();
      expect(await hasHorizontalScroll(page)).toBe(false);

      // Every room link names its status in words, not only in colour.
      const names = await page
        .locator('main a[href^="/rooms/"]')
        .evaluateAll((links) =>
          links.map((link) => link.getAttribute('aria-label') ?? link.textContent ?? ''),
        );
      expect(names.length).toBeGreaterThan(0);
      for (const name of names) {
        expect(name).toMatch(/ว่าง|ติดจอง|ไม่ว่าง|ปิดปรับปรุง/);
      }
    });
  }

  test('photo view: available rooms are cards, the others one-line rows', async ({
    page,
    request,
  }) => {
    const api = await publicRooms(request);
    const all = api.floors.flatMap((floor) => floor.rooms);
    await page.goto('/rooms');
    await expect(page.getByRole('article')).toHaveCount(
      all.filter((room) => room.status === 'AVAILABLE').length,
    );
    // One link per room: the card's, or the row's.
    expect((await roomHrefs(page)).sort()).toEqual(
      all.map((room) => `/rooms/${encodeURIComponent(room.number)}`).sort(),
    );
  });

  test('floor plan: tapping a room opens its summary sheet; Esc gives focus back', async ({
    page,
    request,
  }) => {
    const api = await publicRooms(request);
    const all = api.floors.flatMap((floor) => floor.rooms);
    const free = all.find((room) => room.status === 'AVAILABLE');
    const taken = all.find((room) => room.status !== 'AVAILABLE');
    if (!free || !taken) throw new Error('the seeded dorm needs a free and a taken room');

    await page.goto('/rooms?view=plan');
    const tile = page.getByRole('link', { name: new RegExp(`^ห้อง ${free.number} `) });
    await tile.click();

    const sheet = page.getByRole('dialog', { name: `ห้อง ${free.number}` });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/\/rooms\?view=plan$/);
    await expect(sheet.getByRole('img')).toBeVisible();
    await expect(sheet.getByRole('link', { name: 'ดูรายละเอียด' })).toHaveAttribute(
      'href',
      `/rooms/${free.number}`,
    );
    await expect(sheet.getByRole('link', { name: 'จองห้องนี้' })).toHaveAttribute(
      'href',
      `/rooms/${free.number}/book`,
    );
    expect(await hasHorizontalScroll(page)).toBe(false);

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(tile).toBeFocused();

    await page.getByRole('link', { name: new RegExp(`^ห้อง ${taken.number} `) }).click();
    const takenSheet = page.getByRole('dialog', { name: `ห้อง ${taken.number}` });
    await expect(takenSheet).toBeVisible();
    await expect(takenSheet.getByRole('link', { name: 'จองห้องนี้' })).toHaveCount(0);
  });
});

test.describe('/ (home)', () => {
  test('shows the dorm, its free rooms and the way to them', async ({ page, request }) => {
    const dorm = await expectedDorm();
    const api = await publicRooms(request);
    const available = api.floors.reduce((sum, floor) => sum + floor.availableCount, 0);

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(dorm.config.dorm.name);
    await expect(
      page.getByText(`ว่าง ${available} ห้อง จากทั้งหมด ${dorm.rooms.length} ห้อง`),
    ).toBeVisible();
    await page.getByRole('link', { name: 'ดูห้องว่าง' }).click();
    await expect(page).toHaveURL(/\/rooms$/);
  });
});
