import { type APIRequestContext, expect, type Page } from '@playwright/test';

import type { PublicRoomDetail } from '../packages/shared/src/schemas/public.ts';
import { allRooms, publicRoom } from './support/api.ts';
import { withE2eDb } from './support/db.ts';
import { expectedDorm } from './support/seed-config.ts';
import { test } from './support/test.ts';

const PHONE = { width: 360, height: 740 };
const DESKTOP = { width: 1440, height: 900 };

function baht(satang: number): string {
  return `${(satang / 100).toLocaleString('en-US')} บาท`;
}

/** An available room, preferring one with a floor plan, a tour and tags (the fullest page). */
async function fullestAvailableRoom(request: APIRequestContext): Promise<PublicRoomDetail> {
  const available = (await allRooms(request)).filter((room) => room.status === 'AVAILABLE');
  const details = await Promise.all(available.map((room) => publicRoom(request, room.number)));
  const score = (room: PublicRoomDetail) =>
    Number(room.floorPlan !== null) + Number(room.tourUrl !== null) + Number(room.tags.length > 0);
  const best = details.sort((a, b) => score(b) - score(a))[0];
  if (!best) throw new Error('the seeded dorm has no available room');
  return best;
}

async function hasHorizontalScroll(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
}

function gallery(page: Page, number: string) {
  return page.getByRole('list', { name: `รูปห้อง ${number}` });
}

test.describe('room page on a 1440px screen', () => {
  test.use({ viewport: DESKTOP });

  test('AC-3: an available room shows its pictures, facts and prices, and can be booked', async ({
    page,
    request,
  }) => {
    const room = await fullestAvailableRoom(request);
    await page.goto(`/rooms/${room.number}`);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`ห้อง ${room.number}`);
    await expect(gallery(page, room.number).getByRole('img')).toHaveCount(room.gallery.length);
    await expect(page.getByText(`${room.typeName} · ${room.sizeSqm}`)).toBeVisible();
    await expect(
      page.getByRole('list', { name: 'สิ่งอำนวยความสะดวก' }).getByRole('listitem'),
    ).toHaveCount(room.amenities.length);
    const price = page.getByRole('region', { name: 'ราคาและการจอง' });
    await expect(price).toContainText(`${baht(room.rentSatang)}/เดือน`);
    await expect(price).toContainText(`เงินประกัน ${baht(room.depositSatang)}`);
    await expect(page.locator('main [data-status="AVAILABLE"]').first()).toHaveText('ว่าง');

    // The price card's button; the phone bar's copy is in the HTML but hidden at this width.
    await expect(page.locator(`main a[href="/rooms/${room.number}/book"]`)).toHaveCount(2);
    const book = page.getByRole('link', { name: 'จองห้องนี้' });
    await expect(book).toHaveCount(1);
    await expect(page.getByRole('group', { name: 'จองและติดต่อ' })).toBeHidden();

    await book.click();
    await expect(page).toHaveURL(new RegExp(`/rooms/${room.number}/book$`));
    await expect(page.getByRole('textbox', { name: 'อีเมล' })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  });

  test('AC-3: a room that is not available has no booking button at any width', async ({
    page,
    request,
  }) => {
    const taken = (await allRooms(request)).filter((room) => room.status !== 'AVAILABLE');
    const byStatus = new Map(taken.map((room) => [room.status, room]));
    expect(byStatus.size).toBeGreaterThan(0);

    for (const room of byStatus.values()) {
      await page.goto(`/rooms/${room.number}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(`ห้อง ${room.number}`);
      await expect(page.getByRole('link', { name: 'จองห้องนี้' })).toHaveCount(0);
      await expect(page.getByText('ห้องนี้จองไม่ได้ตอนนี้')).toBeVisible();
    }
  });

  test('a room the dorm does not have, or has archived, is a Thai 404', async ({
    page,
    request,
  }) => {
    const missing = await page.goto('/rooms/9999');
    expect(missing?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('ไม่พบห้องนี้');
    expect((await page.goto('/rooms/9999/book'))?.status()).toBe(404);

    const room = (await allRooms(request)).find((r) => r.status === 'AVAILABLE');
    if (!room) throw new Error('the seeded dorm has no available room');
    await withE2eDb((db) =>
      db.query('UPDATE rooms SET archived_at = now() WHERE number = $1 AND archived_at IS NULL', [
        room.number,
      ]),
    );
    try {
      expect((await page.goto(`/rooms/${room.number}`))?.status()).toBe(404);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('ไม่พบห้องนี้');
    } finally {
      await withE2eDb((db) =>
        db.query(
          `UPDATE rooms SET archived_at = NULL
           WHERE id = (SELECT id FROM rooms WHERE number = $1 ORDER BY archived_at DESC NULLS LAST LIMIT 1)`,
          [room.number],
        ),
      );
    }
    expect((await page.goto(`/rooms/${room.number}`))?.status()).toBe(200);
  });
});

test.describe('room page on a 360px phone', () => {
  test.use({ viewport: PHONE });

  test('AC-42: every part is there and readable at 360px, with no sideways scroll', async ({
    page,
    request,
  }) => {
    const room = await fullestAvailableRoom(request);
    await page.goto(`/rooms/${room.number}`);
    expect(await hasHorizontalScroll(page)).toBe(false);

    const parts = [
      gallery(page, room.number),
      page.getByRole('heading', { level: 1 }),
      page.getByRole('list', { name: 'จองกับเรา' }),
      page.getByRole('table', { name: 'ค่าใช้จ่ายวันเข้าอยู่' }),
      page.getByText(/^ค่าน้ำ .* บาท\/หน่วย · ค่าไฟ .* บาท\/หน่วย$/),
      page.getByRole('list', { name: 'สิ่งอำนวยความสะดวก' }),
      page.getByRole('list', { name: 'สถานที่ใกล้เคียง' }),
    ];
    if (room.tags.length > 0) parts.push(page.getByRole('list', { name: 'จุดเด่น' }));
    if (room.floorPlan) parts.push(page.getByRole('img', { name: room.floorPlan.alt }));
    if (room.tourUrl) parts.push(page.getByRole('link', { name: /ทัวร์ 360°/ }));
    for (const part of parts) {
      await part.scrollIntoViewIfNeeded();
      await expect(part).toBeInViewport();
    }
    await expect(page.getByRole('table', { name: 'ค่าใช้จ่ายวันเข้าอยู่' })).toContainText(
      baht(room.moveInCost.totalSatang),
    );
    if (room.tourUrl) {
      await expect(page.getByRole('link', { name: /ทัวร์ 360°/ })).toHaveAttribute(
        'rel',
        'noopener noreferrer',
      );
    }

    const bar = page.getByRole('group', { name: 'จองและติดต่อ' });
    await expect(bar).toBeInViewport();
    await expect(bar.getByRole('link', { name: 'จองห้องนี้' })).toBeVisible();
    await expect(bar.getByRole('link', { name: /^โทร / })).toHaveAttribute('href', /^tel:/);
    await expect(bar.getByRole('link', { name: /^LINE/ })).toHaveAttribute('href', /^https:\/\//);
  });

  test('AC-42: the bottom bar covers nothing at the end of the page', async ({ page, request }) => {
    const room = await fullestAvailableRoom(request);
    await page.goto(`/rooms/${room.number}`);
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    expect(await hasHorizontalScroll(page)).toBe(false);

    const barTop = (await page.getByRole('group', { name: 'จองและติดต่อ' }).boundingBox())?.y;
    const footerBottom = await page
      .getByRole('contentinfo')
      .evaluate((footer) => footer.getBoundingClientRect().bottom);
    expect(barTop).toBeDefined();
    expect(footerBottom).toBeLessThanOrEqual((barTop ?? 0) + 1);
  });

  test('AC-42: the gallery swipes sideways and opens full screen; Esc gives focus back', async ({
    page,
    request,
  }) => {
    const room = await fullestAvailableRoom(request);
    expect(room.gallery.length).toBeGreaterThan(1);
    await page.goto(`/rooms/${room.number}`);

    const strip = gallery(page, room.number);
    await strip.hover();
    await page.mouse.wheel(300, 0);
    await expect.poll(() => strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await strip.evaluate((el) => el.scrollTo({ left: 0 }));

    const first = strip.getByRole('link').first();
    await first.click();
    const total = room.gallery.length;
    const viewer = page.getByRole('dialog', { name: `รูปที่ 1 จาก ${total}` });
    await expect(viewer).toBeVisible();
    await expect(viewer.getByRole('img', { name: room.gallery[0]?.alt })).toBeVisible();
    expect(await hasHorizontalScroll(page)).toBe(false);

    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('dialog', { name: `รูปที่ 2 จาก ${total}` })).toBeVisible();
    await page.getByRole('button', { name: 'รูปถัดไป' }).click();
    const third = total >= 3 ? 3 : 1; // wraps to the first after the last
    await expect(page.getByRole('dialog', { name: `รูปที่ ${third} จาก ${total}` })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(first).toBeFocused();
  });

  test('AC-40: a room without photos shows its type’s; a type without photos the placeholder', async ({
    page,
  }) => {
    const dorm = await expectedDorm();
    const typePhotos = new Map(dorm.config.roomTypes.map((t) => [t.code, t.photos.length]));
    const bare = dorm.rooms.filter((room) => room.photos.length === 0);
    const withTypePhotos = bare.filter((room) => (typePhotos.get(room.roomTypeCode) ?? 0) > 0);
    const withNothing = bare.find((room) => typePhotos.get(room.roomTypeCode) === 0);
    if (withTypePhotos.length < 2 || !withNothing) {
      throw new Error('the seed config needs rooms without photos, of types with and without');
    }

    // Two rooms of the same type without photos of their own share the type's pictures.
    const [a, b] = withTypePhotos.filter((r) => r.roomTypeCode === withTypePhotos[0]?.roomTypeCode);
    if (!a || !b) throw new Error('the seed config needs two such rooms of one type');
    const sources = async (number: string) => {
      await page.goto(`/rooms/${number}`);
      const links = gallery(page, number).getByRole('link');
      await expect(links.first()).toBeVisible();
      return links.evaluateAll((links) => links.map((link) => link.getAttribute('href')));
    };
    const fromA = await sources(a.number);
    expect(fromA.length).toBeGreaterThan(0);
    expect(fromA.every((src) => src && !src.startsWith('/media/placeholder'))).toBe(true);
    expect(await sources(b.number)).toEqual(fromA);

    await page.goto(`/rooms/${withNothing.number}`);
    const images = gallery(page, withNothing.number).getByRole('img');
    await expect(images).toHaveCount(1);
    await expect(images.first()).toHaveAttribute('src', /^\/media\/placeholder\/w\d+$/);
    expect(
      await images.first().evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
    ).toBeGreaterThan(0);
  });
});

test.describe('room page with JavaScript off', () => {
  test.use({ javaScriptEnabled: false, viewport: PHONE });

  test('AC-34: the gallery and the move-in costs are in the HTML', async ({ page, request }) => {
    const room = await fullestAvailableRoom(request);
    await page.goto(`/rooms/${room.number}`);

    const images = gallery(page, room.number).getByRole('img');
    await expect(images).toHaveCount(room.gallery.length);
    await expect(images.first()).toBeVisible();
    await expect(gallery(page, room.number).getByRole('link').first()).toHaveAttribute(
      'href',
      `${room.gallery[0]?.src}/w1600`,
    );
    const costs = page.getByRole('table', { name: 'ค่าใช้จ่ายวันเข้าอยู่' });
    await expect(costs).toBeVisible();
    for (const item of room.moveInCost.items) await expect(costs).toContainText(item.label);
    await expect(costs).toContainText(baht(room.moveInCost.totalSatang));
    await expect(page.getByRole('link', { name: 'จองห้องนี้' }).first()).toHaveAttribute(
      'href',
      `/rooms/${room.number}/book`,
    );
  });
});
