import {
  type APIRequestContext,
  type CDPSession,
  expect,
  type Locator,
  type Page,
} from '@playwright/test';

import type { AdminPhoto } from '../packages/shared/src/schemas/photos.ts';
import type { RoomType } from '../packages/shared/src/schemas/room-types.ts';
import type { AdminFloorPlan, AdminRoom } from '../packages/shared/src/schemas/rooms.ts';
import { MAX_UPLOAD_BYTES } from '../packages/shared/src/upload-limits.ts';
import { createAdmin, type Credentials, openAs, post, signedInClient } from './support/accounts.ts';
import { publicRoom } from './support/api.ts';
import {
  CAMERA_MARKER,
  drawJpeg,
  heicFile,
  paddedTo,
  type TestFile,
  withGps,
} from './support/pictures.ts';
import { expectedDorm } from './support/seed-config.ts';
import { test } from './support/test.ts';

/**
 * Photos and room types (T28), on a type, a floor and two rooms that the first test makes on the
 * pages. afterAll removes them, so the other specs find the dorm as it was.
 */
let account: Credentials;
let admin: APIRequestContext;
let floorNumber: number;
const TYPE = { name: 'สตูดิโอทดสอบ', code: 'e2e-studio' };
const label = () => `ชั้น ${floorNumber}`;
/** Has photos of its own from the second test on. */
const first = () => `${floorNumber}01`;
/** Never has any. */
const second = () => `${floorNumber}02`;

const read = async <T>(url: string): Promise<T> => {
  const response = await admin.get(url);
  expect(response.ok(), url).toBe(true);
  return ((await response.json()) as { data: T }).data;
};
const findType = async () =>
  (await read<RoomType[]>('/api/admin/room-types')).find(({ code }) => code === TYPE.code);
async function ownType(): Promise<RoomType> {
  const type = await findType();
  if (!type) throw new Error('the first test did not make the type');
  return type;
}
async function roomId(number: string): Promise<string> {
  const { floors } = await read<AdminFloorPlan>('/api/admin/floor-plan');
  const room = floors.flatMap(({ rooms }) => rooms).find((item) => item.number === number);
  if (!room) throw new Error(`no room ${number}`);
  return room.id;
}
const roomPhotos = async (number: string): Promise<AdminPhoto[]> =>
  (await read<AdminRoom>(`/api/admin/rooms/${await roomId(number)}`)).photos;
const order = async () => (await ownType()).photos.map(({ id }) => id);

const dialog = (page: Page) => page.getByRole('dialog');
const pictureInput = (page: Page) => dialog(page).getByLabel('เพิ่มรูป', { exact: true });
const photoList = (page: Page) =>
  dialog(page).getByRole('list', { name: 'รูปทั้งหมด เรียงตามที่แสดงบนเว็บ' });
const pageResult = (page: Page, text: string) =>
  expect(page.getByRole('main').getByRole('status').filter({ hasText: text })).toBeVisible();
const dialogResult = (page: Page, text: string) =>
  expect(dialog(page).getByRole('status').filter({ hasText: text })).toBeVisible();

async function openTypePhotos(page: Page): Promise<void> {
  await openAs(page, account, '/admin/rooms/types');
  await page.getByRole('button', { name: `จัดการ ${TYPE.name}` }).click();
  await dialog(page).getByRole('button', { name: 'รูปของประเภทนี้' }).click();
}
async function openRoomPhotos(page: Page, number: string): Promise<void> {
  await openAs(page, account, '/admin/rooms');
  await page
    .getByRole('main')
    .getByRole('button', { name: new RegExp(`^ห้อง ${number} `) })
    .click();
  await dialog(page).getByRole('button', { name: 'รูปของห้อง' }).click();
}
const gallery = (page: Page, number: string) =>
  page.getByRole('list', { name: `รูปห้อง ${number}` }).getByRole('img');
const uploadDirectly = async (file: TestFile) =>
  admin.post(`/api/admin/room-types/${(await ownType()).id}/photos`, {
    multipart: { category: 'ROOM', file },
  });

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  account = createAdmin('photos');
  admin = await signedInClient(account);
  // Not the floors of admin-rooms.spec.ts.
  floorNumber = Math.max(...(await expectedDorm()).floors.map((floor) => floor.number)) + 5;
});

test.afterAll(async () => {
  const { floors } = await read<AdminFloorPlan>('/api/admin/floor-plan');
  const floorIds = floors.filter((floor) => floor.number === floorNumber).map(({ id }) => id);
  if (floorIds.length > 0) await post(admin, '/api/admin/floors/remove', { floorIds });
  const type = await findType();
  if (type) {
    const response = await admin.delete(`/api/admin/room-types/${type.id}`);
    expect(((await response.json()) as { data: { result: string } }).data.result).toBe('DELETED');
  }
  await admin.dispose();
});

test('AC-30, AC-40: a new type, floor, rooms and photo, on the pages alone, reach the public site', async ({
  page,
}) => {
  await openAs(page, account, '/admin/rooms');
  await page.getByRole('link', { name: 'ประเภทห้อง' }).click();
  await page.getByRole('button', { name: 'เพิ่มประเภทห้อง' }).click();
  await dialog(page)
    .getByRole('textbox', { name: /^ชื่อประเภท/ })
    .fill(TYPE.name);
  await dialog(page)
    .getByRole('textbox', { name: /^ชื่อภาษาอังกฤษ/ })
    .fill(TYPE.code);
  await dialog(page).getByRole('checkbox').first().check();
  await dialog(page).getByRole('button', { name: 'บันทึก' }).click();
  await pageResult(page, `เพิ่มประเภท ${TYPE.name} แล้ว`);

  await page.getByRole('link', { name: 'กลับไปหน้าห้อง' }).click();
  await page.getByRole('button', { name: 'เพิ่มชั้น' }).click();
  await dialog(page)
    .getByRole('textbox', { name: /^เลขชั้น/ })
    .fill(String(floorNumber));
  await dialog(page).getByRole('button', { name: 'บันทึก' }).click();
  await pageResult(page, `เพิ่ม ${label()} แล้ว`);
  await page.getByRole('button', { name: `จัดการ ${label()}` }).click();
  await dialog(page).getByRole('button', { name: 'เพิ่มหลายห้อง' }).click();
  await dialog(page).getByRole('textbox', { name: 'ห้องสุดท้าย' }).fill('2');
  await dialog(page)
    .getByRole('combobox', { name: 'ประเภทห้อง' })
    .selectOption({ label: TYPE.name });
  await dialog(page)
    .getByRole('textbox', { name: /^ขนาดห้อง/ })
    .fill('30');
  await dialog(page)
    .getByRole('textbox', { name: /^ค่าเช่าต่อเดือน/ })
    .fill('6500');
  await dialog(page)
    .getByRole('textbox', { name: /^เงินประกัน/ })
    .fill('13000');
  await dialog(page).getByRole('button', { name: 'ตรวจสอบเลขห้อง' }).click();
  await dialog(page).getByRole('button', { name: 'สร้าง 2 ห้อง' }).click();
  await pageResult(page, 'แล้ว 2 ห้อง');

  await page.getByRole('link', { name: 'ประเภทห้อง' }).click();
  await page.getByRole('button', { name: `จัดการ ${TYPE.name}` }).click();
  await dialog(page).getByRole('button', { name: 'รูปของประเภทนี้' }).click();
  await pictureInput(page).setInputFiles([
    withGps(await drawJpeg(page, 'type-1.jpg', '#23507a')),
    await drawJpeg(page, 'type-2.jpg', '#7a3b23'),
  ]);
  await dialogResult(page, 'เพิ่มรูปแล้ว 2 รูป');
  await expect(photoList(page).getByRole('listitem')).toHaveCount(2);

  // No photo of the room itself: those of the type.
  const [one, two] = (await ownType()).photos;
  for (const number of [first(), second()]) {
    await page.goto(`/rooms/${number}`);
    await expect(gallery(page, number)).toHaveCount(2);
    await expect(gallery(page, number).first()).toHaveAttribute(
      'src',
      new RegExp(`^${one?.src}/w`),
    );
    await expect(gallery(page, number).nth(1)).toHaveAttribute('src', new RegExp(`^${two?.src}/w`));
  }
});

test('AC-40, AC-43: a photo and cover of the room itself change its card, its page and og:image', async ({
  page,
}) => {
  await openRoomPhotos(page, first());
  await expect(dialog(page).getByText('ใช้รูปของประเภทห้อง')).toBeVisible();
  await expect(dialog(page)).toContainText(`รูปของประเภท ${TYPE.name} 2 รูป`);
  await dialog(page)
    .getByRole('combobox', { name: /^หมวดของรูป/ })
    .selectOption({ label: 'ห้องน้ำ' });
  await pictureInput(page).setInputFiles([
    await drawJpeg(page, 'bath.jpg', '#4b7a23'),
    await drawJpeg(page, 'view.jpg', '#6b237a'),
  ]);
  await dialogResult(page, 'เพิ่มรูปแล้ว 2 รูป');
  await expect(dialog(page).getByText('ใช้รูปของประเภทห้อง')).toHaveCount(0);
  const [bath, view] = await roomPhotos(first());
  expect(bath).toMatchObject({ category: 'BATHROOM', isCover: true });

  const ogImage = async () => {
    await page.goto(`/rooms/${first()}`);
    return page.locator('meta[property="og:image"]').getAttribute('content');
  };
  expect(await ogImage()).toContain(`${bath?.src}/og.jpg`);

  await openRoomPhotosAgain(page);
  await dialog(page)
    .getByRole('button', { name: /^ตั้งเป็นรูปปก รูปที่ 2/ })
    .click();
  await dialogResult(page, 'เปลี่ยนรูปปกแล้ว');
  await dialog(page)
    .getByRole('button', { name: /^แก้ไข รูปที่ 2/ })
    .click();
  await dialog(page)
    .getByRole('textbox', { name: /^คำบรรยาย/ })
    .fill('วิวตอนเช้า');
  await dialog(page).getByRole('combobox', { name: 'หมวด' }).selectOption({ label: 'วิว' });
  await dialog(page).getByRole('button', { name: 'บันทึก', exact: true }).click();
  await dialogResult(page, 'บันทึกรูปแล้ว');

  expect(await ogImage()).toContain(`${view?.src}/og.jpg`);
  // The cover, the rest of the room, then the type.
  await expect(gallery(page, first())).toHaveCount(4);
  await expect(gallery(page, first()).first()).toHaveAttribute(
    'src',
    new RegExp(`^${view?.src}/w`),
  );
  await expect(page.getByText('วิวตอนเช้า').first()).toBeVisible();
  await page.goto('/rooms');
  const card = page
    .locator('main article')
    .filter({ has: page.locator(`a[href="/rooms/${first()}"]`) });
  await expect(card.getByRole('img').first()).toHaveAttribute('src', new RegExp(`^${view?.src}/w`));
  expect((await publicRoom(page.request, second())).cover.src).toBe(
    (await ownType()).photos[0]?.src,
  );
});

/** Signed in already. */
async function openRoomPhotosAgain(page: Page): Promise<void> {
  await page.goto('/admin/rooms');
  await page
    .getByRole('main')
    .getByRole('button', { name: new RegExp(`^ห้อง ${first()} `) })
    .click();
  await dialog(page).getByRole('button', { name: 'รูปของห้อง' }).click();
}

test('no picture that is served tells where it was taken, or with which camera', async ({
  page,
  request,
}) => {
  await page.goto('/');
  const source = withGps(await drawJpeg(page, 'gps.jpg', '#111111')).buffer;
  // The source has what is looked for below.
  expect(source.includes(CAMERA_MARKER)).toBe(true);
  expect(source.includes('Exif\0\0')).toBe(true);

  const src = (await ownType()).photos[0]?.src;
  for (const accept of ['image/avif', 'image/webp']) {
    for (const size of ['w480', 'w960', 'w1600', 'og.jpg']) {
      const response = await request.get(`${src}/${size}`, { headers: { accept } });
      expect(response.status(), `${size} ${accept}`).toBe(200);
      expect(response.headers()['content-type']).toBe(size === 'og.jpg' ? 'image/jpeg' : accept);
      const served = await response.body();
      for (const trace of [CAMERA_MARKER, 'Exif\0\0', 'EXIF', 'GPS', 'http://ns.adobe.com/xap']) {
        expect(served.includes(trace), `${trace} in ${size} ${accept}`).toBe(false);
      }
    }
  }
});

test.describe('the order', () => {
  /** Moves the handle of photo `from` to the middle of row `to`. */
  async function handleAndTarget(page: Page, from: number, to: number) {
    const handle = photoList(page).getByRole('button', {
      name: new RegExp(`^ลากเพื่อย้าย รูปที่ ${from} `),
    });
    await photoList(page).getByRole('listitem').last().scrollIntoViewIfNeeded();
    const start = await centre(handle);
    const end = await centre(
      photoList(page)
        .getByRole('listitem')
        .nth(to - 1),
    );
    return { start, end: { x: start.x, y: end.y } };
  }
  async function centre(target: Locator) {
    const box = await target.boundingBox();
    if (!box) throw new Error('not shown');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }

  test('changes with the mouse, the keyboard and the buttons', async ({ page }) => {
    const [a, b] = await order();
    await openTypePhotos(page);
    const { start, end } = await handleAndTarget(page, 1, 2);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x, start.y + 20, { steps: 4 });
    await page.mouse.move(end.x, end.y + 10, { steps: 10 });
    await page.mouse.up();
    await expect.poll(order).toEqual([b, a]);

    // Faster than a hand: a key right after the lift is not heard yet. One more at the top does nothing.
    const arrowUp = () =>
      expect(async () => {
        await page.keyboard.press('ArrowUp');
        await expect(dialog(page).getByText('อยู่ลำดับที่ 1 จาก 2', { exact: true })).toBeAttached({
          timeout: 500,
        });
      }).toPass({ timeout: 5_000 });
    const handle = photoList(page).getByRole('button', { name: /^ลากเพื่อย้าย รูปที่ 2 / });
    await handle.focus();
    await page.keyboard.press('Space');
    await expect(dialog(page).getByText(/^ยกรูปที่ 2 .* ตอนนี้อยู่ลำดับที่ 2 จาก 2$/)).toBeAttached();
    await arrowUp();
    // Escape drops the photo where it was, and does not close the dialog.
    await page.keyboard.press('Escape');
    await expect(dialog(page).getByText(/^ยกเลิกการย้าย/)).toBeAttached();
    await expect(dialog(page)).toBeVisible();
    expect(await order()).toEqual([b, a]);

    await page.keyboard.press('Space');
    await expect(dialog(page).getByText(/^ยกรูปที่ 2 /)).toBeAttached();
    await arrowUp();
    await page.keyboard.press('Space');
    await expect.poll(order).toEqual([a, b]);

    await photoList(page)
      .getByRole('button', { name: /^เลื่อนลง รูปที่ 1 / })
      .click();
    await expect.poll(order).toEqual([b, a]);
    // A cover stays the first on the site wherever it stands in the list.
    const { photos } = await ownType();
    expect(photos.map(({ isCover }) => isCover)).toEqual([false, true]);
    expect((await publicRoom(page.request, second())).gallery.map(({ src }) => src)).toEqual([
      photos[1]?.src,
      photos[0]?.src,
    ]);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    const swipe = async (
      client: CDPSession,
      from: { x: number; y: number },
      to: { x: number; y: number },
    ) => {
      const touch = (type: 'touchStart' | 'touchMove', x: number, y: number) =>
        client.send('Input.dispatchTouchEvent', { type, touchPoints: [{ x, y }] });
      await touch('touchStart', from.x, from.y);
      for (let part = 1; part <= 12; part += 1) {
        await touch(
          'touchMove',
          from.x + ((to.x - from.x) * part) / 12,
          from.y + ((to.y - from.y) * part) / 12,
        );
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };

    test('changes with a finger on the handle; elsewhere the finger scrolls', async ({ page }) => {
      const [b, a] = await order();
      await openTypePhotos(page);
      const client = await page.context().newCDPSession(page);
      const scrolled = () => dialog(page).evaluate((element) => element.scrollTop);

      const row = photoList(page).getByRole('listitem').first();
      await row.scrollIntoViewIfNeeded();
      const before = await scrolled();
      const middle = await centre(row.getByRole('img'));
      const up = middle.y > 400;
      await swipe(client, middle, { x: middle.x, y: middle.y + (up ? -200 : 200) });
      await expect.poll(async () => Math.abs((await scrolled()) - before)).toBeGreaterThan(50);
      expect(await order()).toEqual([b, a]);

      const { start, end } = await handleAndTarget(page, 1, 2);
      await swipe(client, start, { x: end.x, y: end.y + 10 });
      await expect.poll(order).toEqual([a, b]);
    });
  });
});

test('one bad file does not stop the others, and closing drops only what waits', async ({
  page,
}) => {
  await openTypePhotos(page);
  const good = await drawJpeg(page, 'good.jpg', '#225555');
  await pictureInput(page).setInputFiles([
    heicFile('IMG_0001.HEIC'),
    paddedTo({ ...good, name: 'big.jpg' }, MAX_UPLOAD_BYTES + 1),
    good,
  ]);
  await dialogResult(page, 'เพิ่มรูปแล้ว 1 รูป');
  const queue = dialog(page).getByRole('list', { name: 'รูปที่กำลังเพิ่ม' });
  await expect(queue.getByRole('listitem').filter({ hasText: 'IMG_0001.HEIC' })).toContainText(
    'JPG',
  );
  await expect(queue.getByRole('listitem').filter({ hasText: 'big.jpg' })).toContainText(
    'ไม่เกิน 5 MB',
  );
  expect(await order()).toHaveLength(3);

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/photos', async (route) => {
    await held;
    await route.continue();
  });
  await pictureInput(page).setInputFiles([
    { ...good, name: 'sending.jpg' },
    { ...good, name: 'waiting.jpg' },
  ]);
  await expect(dialog(page).getByText('กำลังส่งรูปที่ 1 จาก 2')).toBeVisible();
  await page.keyboard.press('Escape');
  const question = dialog(page).getByRole('group', { name: 'งานยังไม่เสร็จ' });
  await expect(question).toContainText('จะไม่ถูกส่ง');
  await question.getByRole('button', { name: 'ปิดเลย' }).click();
  await expect(dialog(page)).toBeHidden();
  release();
  await pageResult(page, 'เพิ่มรูปแล้ว 1 รูป ไม่ได้ส่ง 1 รูป');
  expect(await order()).toHaveLength(4);
});

test('the limits of the form are those of the API', async ({ page }) => {
  await page.goto('/');
  const picture = await drawJpeg(page, 'limit.jpg', '#333333');
  const largest = await uploadDirectly(paddedTo(picture, MAX_UPLOAD_BYTES));
  expect(largest.status()).toBe(201);
  const tooLarge = await uploadDirectly(paddedTo(picture, MAX_UPLOAD_BYTES + 1));
  expect(tooLarge.status()).toBe(413);
  expect((await uploadDirectly(heicFile('a.heic'))).status()).toBe(415);
});

test('a photo is deleted for good', async ({ page }) => {
  const before = await order();
  await openTypePhotos(page);
  await dialog(page)
    .getByRole('button', { name: /^ลบ รูปที่ 1 / })
    .click();
  await expect(dialog(page)).toContainText('กู้คืนไม่ได้');
  await dialog(page).getByRole('button', { name: 'ลบถาวร' }).click();
  await dialogResult(page, 'ลบรูปแล้ว');
  expect(await order()).toEqual(before.slice(1));
  expect((await ownType()).photos.filter(({ isCover }) => isCover)).toHaveLength(1);
});

test('the floor plan of the type shows on its rooms until it is deleted', async ({ page }) => {
  await openAs(page, account, '/admin/rooms/types');
  await page.getByRole('button', { name: `จัดการ ${TYPE.name}` }).click();
  await dialog(page).getByRole('button', { name: 'แปลนห้อง' }).click();
  await dialog(page)
    .getByLabel('เลือกรูปแปลน')
    .setInputFiles(await drawJpeg(page, 'plan.jpg', '#888888'));
  await dialogResult(page, `บันทึกแปลนห้องของประเภท ${TYPE.name} แล้ว`);
  const plan = (await ownType()).floorPlan;
  expect(plan).not.toBeNull();
  const onSite = page.locator(`main img[src^="${plan?.src}/"]`);
  await page.goto(`/rooms/${first()}`);
  await expect(onSite).toHaveCount(1);

  await page.goto('/admin/rooms/types');
  await page.getByRole('button', { name: `จัดการ ${TYPE.name}` }).click();
  await dialog(page).getByRole('button', { name: 'แปลนห้อง' }).click();
  await dialog(page).getByRole('button', { name: 'ลบแปลน' }).click();
  await dialog(page).getByRole('button', { name: 'ลบถาวร' }).click();
  await dialogResult(page, `ลบแปลนห้องของประเภท ${TYPE.name} แล้ว`);
  await page.goto(`/rooms/${first()}`);
  await expect(onSite).toHaveCount(0);
});

test('a type that rooms use is only taken out of use, and comes back', async ({ page }) => {
  await openAs(page, account, '/admin/rooms/types');
  const manage = page.getByRole('button', { name: `จัดการ ${TYPE.name}` });
  await manage.click();
  await dialog(page).getByRole('button', { name: 'เลิกใช้ประเภทนี้' }).click();
  await expect(dialog(page)).toContainText('มี 2 ห้องใช้ประเภทนี้');
  await dialog(page).getByRole('button', { name: 'เลิกใช้', exact: true }).click();
  await pageResult(page, `เลิกใช้ประเภท ${TYPE.name} แล้ว`);
  await expect(page.getByText('เลิกใช้แล้ว', { exact: true })).toBeVisible();
  // As the question said: its rooms stay as they were.
  const room = await publicRoom(page.request, second());
  expect(room.gallery.length).toBeGreaterThan(0);

  await manage.click();
  await dialog(page).getByRole('button', { name: 'นำกลับมาใช้' }).click();
  await pageResult(page, `นำประเภท ${TYPE.name} กลับมาใช้แล้ว`);
  expect((await ownType()).archived).toBe(false);
});
