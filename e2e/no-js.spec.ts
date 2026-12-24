import { expect } from '@playwright/test';

import { roomSuggestions } from './support/api.ts';
import { expectedDorm } from './support/seed-config.ts';
import { test } from './support/test.ts';

// AC-34: the public pages are rendered on the server, so they work with JavaScript off.
test.use({ javaScriptEnabled: false });

function baht(satang: number): string {
  return `${(satang / 100).toLocaleString('en-US')} บาท`;
}

test('/ has the dorm, free rooms with number, price and status, and the link to them', async ({
  page,
  request,
}) => {
  const dorm = await expectedDorm();
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'th');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dorm.config.dorm.name);
  await expect(page.getByText(new RegExp(`จากทั้งหมด ${dorm.rooms.length} ห้อง`))).toBeVisible();
  await expect(page.getByRole('link', { name: 'ดูห้องว่าง' })).toHaveAttribute('href', '/rooms');

  const rooms = await roomSuggestions(request, '?limit=6');
  expect(rooms.length).toBeGreaterThan(0);
  const cards = page.getByRole('region', { name: 'ห้องว่างพร้อมจอง' }).getByRole('article');
  await expect(cards).toHaveCount(rooms.length);
  for (const [index, room] of rooms.entries()) {
    const card = cards.nth(index);
    const planned = dorm.rooms.find((r) => r.number === room.number);
    if (!planned) throw new Error(`room ${room.number} is not in the seed config`);
    await expect(card.getByRole('link')).toHaveAttribute('href', `/rooms/${room.number}`);
    await expect(card).toContainText(`ห้อง ${room.number}`);
    await expect(card).toContainText(`${baht(planned.rentSatang)}/เดือน`);
    await expect(card.locator('[data-status="AVAILABLE"]')).toHaveText('ว่าง');
  }
});

test('/rooms?view=plan has every room with its number, rent and status in the HTML', async ({
  page,
}) => {
  const dorm = await expectedDorm();
  await page.goto('/rooms?view=plan');

  for (const room of dorm.rooms) {
    const tile = page.locator(`main a[href="/rooms/${encodeURIComponent(room.number)}"]`);
    await expect(tile).toHaveCount(1);
    await expect(tile).toContainText(room.number);
    await expect(tile).toContainText(baht(room.rentSatang));
    await expect(tile).toContainText(/ว่าง|ติดจอง|ไม่ว่าง|ปิดปรับปรุง/);
  }
});

test('/rooms (photo cards) has the rent and status of the available rooms', async ({ page }) => {
  await page.goto('/rooms');
  const cards = page.getByRole('article');
  expect(await cards.count()).toBeGreaterThan(0);
  await expect(cards.first()).toContainText('บาท');
  await expect(cards.first()).toContainText('ว่าง');
});

test('the filter form submits as a plain GET form', async ({ page }) => {
  const dorm = await expectedDorm();
  const type = dorm.config.roomTypes.find((t) => dorm.rooms.some((r) => r.roomTypeCode === t.code));
  if (!type) throw new Error('the seed config has no room type in use');

  await page.goto('/rooms?view=plan');
  await page.getByLabel('ประเภทห้อง').selectOption(type.code);
  await page.getByLabel('เฉพาะห้องว่าง').check();
  await page.getByRole('button', { name: 'ค้นหา' }).click();

  await expect(page).toHaveURL(new RegExp(`[?&]type=${type.code}(&|$)`));
  await expect(page).toHaveURL(/[?&]available=1(&|$)/);
  await expect(page).toHaveURL(/[?&]view=plan(&|$)/);
  await expect(page.getByLabel('ประเภทห้อง')).toHaveValue(type.code);
  const rooms = await page.locator('main a[href^="/rooms/"]').all();
  expect(rooms.length).toBeGreaterThan(0);
  for (const room of rooms) {
    await expect(room).toHaveAccessibleName(new RegExp(`^ห้อง \\S+ ว่าง ${type.name} `));
  }
});

test('a floor-plan room is a plain link to its page', async ({ page }) => {
  const dorm = await expectedDorm();
  const room = dorm.floors[0]?.rooms[0];
  if (!room) throw new Error('the seed config has no rooms');

  await page.goto('/rooms?view=plan');
  await page.locator(`main a[href="/rooms/${encodeURIComponent(room.number)}"]`).click();
  await expect(page).toHaveURL(new RegExp(`/rooms/${encodeURIComponent(room.number)}$`));
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
