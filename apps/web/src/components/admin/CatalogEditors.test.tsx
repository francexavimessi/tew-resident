import type { Amenity, NearbyPlace, RoomTag } from '@tew-resident/shared/schemas/catalog';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeRoomType, uuid } from '@/test/admin-fixtures';
import { makeSettings } from '@/test/settings-fixtures';

import { AmenitiesEditor } from './AmenitiesEditor';
import { NearbyPlacesEditor } from './NearbyPlacesEditor';
import { SettingsProvider } from './settings-state';
import { TagsEditor } from './TagsEditor';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

interface Answers {
  list: unknown[];
  item?: object;
  result?: string;
}
function serve({ list, item, result = 'DELETED' }: Answers) {
  api.request.mockImplementation(
    (method: string, path: string, { body }: { body?: { ids?: string[] } }) => {
      if (method === 'DELETE') return Promise.resolve({ result });
      if (path.endsWith('/order')) {
        return Promise.resolve(
          body?.ids?.map((id) => list.find((other) => (other as { id: string }).id === id)),
        );
      }
      if (method === 'GET') return Promise.resolve(list);
      return Promise.resolve({ id: uuid(999), ...item, ...body });
    },
  );
}
const sent = (method: string) =>
  api.request.mock.calls
    .filter(([of]) => of === method)
    .map(([, , options]) => (options as { body?: object }).body);
const show = (editor: React.ReactNode) =>
  render(<SettingsProvider settings={makeSettings()}>{editor}</SettingsProvider>);
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const dialog = () => screen.getByRole('dialog');
const pressIn = (name: string) => userEvent.click(within(dialog()).getByRole('button', { name }));
const box = (name: RegExp) => within(dialog()).getByRole('textbox', { name });

beforeEach(() => {
  api.request.mockReset();
});

describe('TagsEditor', () => {
  const tag = (overrides: Partial<RoomTag> = {}): RoomTag => ({
    id: uuid(1),
    label: 'วิวดี',
    archived: false,
    roomCount: 0,
    ...overrides,
  });

  it('adds the first one', async () => {
    serve({ list: [], item: { archived: false, roomCount: 0 } });
    show(<TagsEditor tags={[]} />);
    expect(screen.getByText('ยังไม่มีจุดเด่น')).toBeInTheDocument();
    await press('เพิ่มจุดเด่น');
    await userEvent.type(box(/^ข้อความ/), 'ใกล้ลิฟต์');
    await pressIn('บันทึก');
    expect(sent('POST')).toEqual([{ label: 'ใกล้ลิฟต์' }]);
    expect(screen.getByRole('list', { name: /^จุดเด่น/ })).toHaveTextContent('ใกล้ลิฟต์');
  });

  it('stops using a tag that rooms have, and deletes any other', async () => {
    const used = tag({ roomCount: 4 });
    serve({ list: [used], result: 'ARCHIVED' });
    show(<TagsEditor tags={[used]} />);
    await press('แก้ไข วิวดี');
    await pressIn('เลิกใช้จุดเด่นนี้');
    expect(dialog()).toHaveTextContent('มี 4 ห้อง');
    serve({ list: [{ ...used, archived: true }], result: 'ARCHIVED' });
    api.request.mockResolvedValueOnce([used]);
    await pressIn('เลิกใช้');
    expect(await screen.findByText('เลิกใช้จุดเด่น วิวดี แล้ว')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: /^จุดเด่น/ })).toHaveTextContent('เลิกใช้แล้ว');
  });

  it('asks again when a room has just got the tag', async () => {
    serve({ list: [tag({ roomCount: 1 })] });
    show(<TagsEditor tags={[tag()]} />);
    await press('แก้ไข วิวดี');
    await pressIn('ลบจุดเด่นนี้');
    await pressIn('ลบถาวร');
    expect(sent('DELETE')).toEqual([]);
    expect(dialog()).toHaveTextContent('เพิ่งเปลี่ยน');
    expect(within(dialog()).getByRole('button', { name: 'เลิกใช้' })).toBeInTheDocument();
  });

  it('brings one back', async () => {
    const old = tag({ archived: true, roomCount: 1 });
    serve({ list: [old], item: { ...old } });
    show(<TagsEditor tags={[old]} />);
    await press('แก้ไข วิวดี');
    await pressIn('นำกลับมาใช้');
    expect(sent('PATCH')).toEqual([{ archived: false }]);
    expect(screen.getByRole('list', { name: /^จุดเด่น/ })).not.toHaveTextContent('เลิกใช้แล้ว');
  });

  it('saves the order', async () => {
    const list = [tag(), tag({ id: uuid(2), label: 'ห้องมุม' })];
    serve({ list });
    show(<TagsEditor tags={list} />);
    const [first] = screen.getAllByRole('button', { name: /ลง/ });
    await userEvent.click(first!);
    expect(sent('PUT')).toEqual([{ ids: [uuid(2), uuid(1)] }]);
  });
});

describe('AmenitiesEditor', () => {
  const wifi: Amenity = { id: uuid(11), code: 'wifi', label: 'Wi-Fi', icon: 'Wifi' };

  it('adds one with an icon of the list; the code is made for the admin', async () => {
    serve({ list: [] });
    show(<AmenitiesEditor amenities={[]} roomTypes={[]} />);
    await press('เพิ่มสิ่งอำนวยความสะดวก');
    await userEvent.type(box(/^ชื่อ/), 'เครื่องซักผ้า');
    await pressIn('บันทึก');
    expect(dialog()).toHaveTextContent('กรุณาเลือกไอคอน');
    await userEvent.click(within(dialog()).getByRole('radio', { name: 'เครื่องซักผ้า' }));
    await pressIn('บันทึก');
    expect(sent('POST')).toEqual([
      {
        label: 'เครื่องซักผ้า',
        icon: 'WashingMachine',
        code: expect.stringMatching(/^washing-machine-[a-z0-9]{6}$/) as string,
      },
    ]);
  });

  it('never changes the code of one that is there', async () => {
    serve({ list: [wifi], item: wifi });
    show(<AmenitiesEditor amenities={[wifi]} roomTypes={[]} />);
    await press('แก้ไข Wi-Fi');
    await userEvent.clear(box(/^ชื่อ/));
    await userEvent.type(box(/^ชื่อ/), 'Wi-Fi ฟรี');
    await pressIn('บันทึก');
    expect(sent('PATCH')).toEqual([{ label: 'Wi-Fi ฟรี' }]);
  });

  it('says which types lose it before it is deleted', async () => {
    serve({ list: [wifi] });
    show(
      <AmenitiesEditor
        amenities={[wifi]}
        roomTypes={[
          makeRoomType({ amenityIds: [wifi.id] }),
          makeRoomType({ id: uuid(9002), name: 'พัดลม' }),
        ]}
      />,
    );
    await press('แก้ไข Wi-Fi');
    await pressIn('ลบสิ่งอำนวยความสะดวกนี้');
    expect(dialog()).toHaveTextContent('ประเภท แอร์');
    expect(dialog()).not.toHaveTextContent('พัดลม');
  });
});

describe('NearbyPlacesEditor (AC-31)', () => {
  const station: NearbyPlace = {
    id: uuid(21),
    name: 'สถานีตัวอย่าง',
    category: 'transit',
    distanceM: 350,
    note: null,
  };

  it('adds a place with its distance', async () => {
    serve({ list: [] });
    show(<NearbyPlacesEditor places={[]} />);
    await press('เพิ่มสถานที่');
    await userEvent.type(box(/^ชื่อสถานที่/), 'ตลาดตัวอย่าง');
    await userEvent.selectOptions(within(dialog()).getByRole('combobox'), 'ร้านค้าและตลาด');
    await userEvent.type(box(/^ระยะทาง/), '1,200');
    await pressIn('บันทึก');
    expect(sent('POST')).toEqual([
      { name: 'ตลาดตัวอย่าง', category: 'shopping', distanceM: 1200, note: null },
    ]);
    expect(screen.getByRole('list', { name: /^สถานที่ใกล้เคียง/ })).toHaveTextContent('1.2 กม.');
  });

  it('clears the distance, and refuses what is no number', async () => {
    serve({ list: [station], item: station });
    show(<NearbyPlacesEditor places={[station]} />);
    await press('แก้ไข สถานีตัวอย่าง');
    await userEvent.type(box(/^ระยะทาง/), ' เมตร');
    await pressIn('บันทึก');
    expect(box(/^ระยะทาง/)).toHaveAccessibleDescription(/0–100,000 เมตร/);
    await userEvent.clear(box(/^ระยะทาง/));
    await pressIn('บันทึก');
    expect(sent('PATCH')).toEqual([{ distanceM: null }]);
  });

  it('keeps a category that is not on the list', async () => {
    const temple = { ...station, category: 'วัด' };
    serve({ list: [temple], item: temple });
    show(<NearbyPlacesEditor places={[temple]} />);
    await press('แก้ไข สถานีตัวอย่าง');
    expect(within(dialog()).getByRole('combobox')).toHaveDisplayValue('วัด');
  });

  it('keeps the dialog and what was typed when it cannot be saved', async () => {
    api.request.mockRejectedValue(new ApiError(400, 'VALIDATION', 'x', { name: 'ชื่อนี้ใช้ไม่ได้' }));
    show(<NearbyPlacesEditor places={[]} />);
    await press('เพิ่มสถานที่');
    await userEvent.type(box(/^ชื่อสถานที่/), 'ตลาด');
    await pressIn('บันทึก');
    expect(box(/^ชื่อสถานที่/)).toHaveAccessibleDescription(/ชื่อนี้ใช้ไม่ได้/);
    expect(box(/^ชื่อสถานที่/)).toHaveValue('ตลาด');
  });
});
