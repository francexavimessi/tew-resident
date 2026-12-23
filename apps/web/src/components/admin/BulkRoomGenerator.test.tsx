import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import {
  makeAdminFloor,
  makeAdminRoom,
  makeCatalog,
  makePlan,
  TYPE_AIR,
  uuid,
} from '@/test/admin-fixtures';

import { AdminDialog } from './AdminDialog';
import { BulkRoomGenerator } from './BulkRoomGenerator';

const { apiRequest } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<
      (
        method: string,
        path: string,
        options: { body?: Record<string, unknown> },
      ) => Promise<unknown>
    >(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));

const floors = [
  { id: uuid(6), number: 6, label: 'ชั้น 6' },
  { id: uuid(-1 + 100), number: -1, label: 'ใต้ดิน' },
];
const onCreated = vi.fn();
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

let check: () => unknown;
let create: () => unknown;
let plan = makePlan([]);

function open() {
  render(
    <AdminDialog isOpen onClose={() => undefined}>
      <BulkRoomGenerator
        floors={floors}
        floorId={uuid(6)}
        catalog={makeCatalog()}
        onCreated={onCreated}
      />
    </AdminDialog>,
  );
}
const box = (name: string | RegExp) => screen.getByRole('textbox', { name });
const preview = () => screen.getByTestId('numbers-preview');
const checkButton = () => screen.getByRole('button', { name: 'ตรวจสอบเลขห้อง' });
const created = () => apiRequest.mock.calls.filter(([, , { body }]) => body?.dryRun === false);

async function fill(from: string, to: string) {
  const user = userEvent.setup();
  for (const [name, value] of [
    ['ห้องแรก', from],
    ['ห้องสุดท้าย', to],
    [/^ขนาดห้อง/, '24'],
    [/^ค่าเช่าต่อเดือน/, '4,200'],
    [/^เงินประกัน/, '8400'],
  ] as const) {
    await user.clear(box(name));
    if (value) await user.type(box(name), value);
  }
  await user.selectOptions(screen.getByRole('combobox', { name: 'ประเภทห้อง' }), 'แอร์');
}

beforeEach(() => {
  onCreated.mockReset();
  plan = makePlan([]);
  check = () => ({ dryRun: true, numbers: range(601, 612), taken: [], archived: [] });
  create = () => ({ dryRun: false, numbers: range(601, 612), taken: [], archived: [] });
  apiRequest.mockReset().mockImplementation(async (_method, path, { body }) => {
    await Promise.resolve();
    if (path === '/api/admin/floor-plan') return plan;
    return body?.dryRun === false ? create() : check();
  });
});

describe('the preview', () => {
  it('shows 601 to 612 at once, without the server (AC-30)', async () => {
    open();
    await fill('1', '12');
    expect(preview()).toHaveTextContent('12 ห้อง');
    expect(preview()).toHaveTextContent(range(601, 612).join(', '));
    expect(apiRequest).not.toHaveBeenCalled();
  });

  it('follows the pattern, the prefix and the suffix', async () => {
    const user = userEvent.setup();
    open();
    await fill('1', '2');
    await user.type(box('ตัวอักษรนำหน้า'), 'A');
    await user.type(box('ตัวอักษรต่อท้าย'), 'b');
    expect(preview()).toHaveTextContent('A601b, A602b');
    await user.selectOptions(screen.getByRole('combobox', { name: 'รูปแบบเลขห้อง' }), '{nnn}');
    expect(preview()).toHaveTextContent('A001b, A002b');
  });

  it.each([
    ['', '5', /กรอก/],
    ['5', '1', /ต้องไม่มากกว่า/],
    ['1', '201', /ไม่เกิน 200 ห้อง/],
  ])('of %s to %s says what is wrong instead', async (from, to, message) => {
    open();
    await fill(from, to);
    expect(preview()).toHaveTextContent(message);
  });

  it('explains in plain words what to do for a floor below ground', async () => {
    open();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'ชั้น' }), 'ใต้ดิน');
    expect(preview()).toHaveTextContent('ชั้นใต้ดิน');
    expect(preview()).not.toHaveTextContent(/prefix|\{/);
  });
});

describe('creating', () => {
  it('checks with the server first, then creates on a second press', async () => {
    const user = userEvent.setup();
    open();
    await fill('1', '12');
    await user.click(checkButton());
    const create = await screen.findByRole('button', { name: 'สร้าง 12 ห้อง' });
    expect(apiRequest).toHaveBeenCalledTimes(1);
    expect(apiRequest.mock.calls[0]?.[1]).toBe(`/api/admin/floors/${uuid(6)}/rooms/generate`);
    expect(apiRequest.mock.calls[0]?.[2].body).toEqual({
      from: 1,
      to: 12,
      template: '{floor}{nn}',
      prefix: '',
      suffix: '',
      roomTypeId: TYPE_AIR,
      sizeSqm: 24,
      rentSatang: 420_000,
      depositSatang: 840_000,
      tagIds: [],
      amenityIds: [],
      dryRun: true,
    });
    await user.click(create);
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith('สร้างห้อง 601–612 แล้ว 12 ห้อง'));
    expect(created()).toHaveLength(1);
  });

  it('names the numbers that are taken, and cannot create', async () => {
    check = () => ({ dryRun: true, numbers: range(601, 612), taken: ['605', '606'], archived: [] });
    open();
    await fill('1', '12');
    await userEvent.click(checkButton());
    expect(
      await screen.findByText(/605, 606/, { selector: '[data-slot=taken-numbers]' }),
    ).toHaveTextContent('มีอยู่แล้ว');
    expect(screen.queryByRole('button', { name: /^สร้าง/ })).toBeNull();
    expect(created()).toHaveLength(0);
  });

  it('warns about archived rooms that had a number, and leads to them', async () => {
    check = () => ({ dryRun: true, numbers: range(601, 612), taken: [], archived: ['603'] });
    open();
    await fill('1', '12');
    await userEvent.click(checkButton());
    expect(
      await screen.findByText(/603/, { selector: '[data-slot=archived-numbers]' }),
    ).toHaveTextContent(/กู้คืน/);
    expect(screen.getByRole('link', { name: /เก็บห้อง/ })).toHaveAttribute(
      'href',
      '/admin/rooms/archived',
    );
    expect(screen.getByRole('button', { name: 'สร้าง 12 ห้อง' })).toBeEnabled();
  });

  it('must be checked again after any change', async () => {
    const user = userEvent.setup();
    open();
    await fill('1', '12');
    await user.click(checkButton());
    await screen.findByRole('button', { name: /^สร้าง/ });
    await user.type(box('ห้องสุดท้าย'), '0');
    expect(screen.queryByRole('button', { name: /^สร้าง/ })).toBeNull();
    expect(checkButton()).toBeInTheDocument();
  });

  it('shows the taken numbers when somebody was faster', async () => {
    create = () => {
      check = () => ({ dryRun: true, numbers: range(601, 612), taken: ['601'], archived: [] });
      throw new ApiError(409, 'DUPLICATE_ROOM_NUMBER', 'x', { '601': 'x' });
    };
    const user = userEvent.setup();
    open();
    await fill('1', '12');
    await user.click(checkButton());
    await user.click(await screen.findByRole('button', { name: /^สร้าง/ }));
    expect(await screen.findByText(/มีอยู่แล้ว/)).toHaveTextContent('601');
    expect(created()).toHaveLength(1);
  });

  it('without an answer finds the new rooms and does not create them twice', async () => {
    create = () => {
      plan = makePlan([
        makeAdminFloor(
          6,
          range(601, 612).map((number) => makeAdminRoom({ number })),
        ),
      ]);
      throw new ApiError(0, 'NETWORK', 'x');
    };
    const user = userEvent.setup();
    open();
    await fill('1', '12');
    await user.click(checkButton());
    await user.click(await screen.findByRole('button', { name: /^สร้าง/ }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(created()).toHaveLength(1);
  });

  it('without an answer and without new rooms says so, and checks again before a repeat', async () => {
    create = () => {
      throw new ApiError(0, 'NETWORK', 'x');
    };
    const user = userEvent.setup();
    open();
    await fill('1', '12');
    await user.click(checkButton());
    await user.click(await screen.findByRole('button', { name: /^สร้าง/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ยังไม่ได้บันทึก');
    expect(checkButton()).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('shows Thai messages at the fields, in baht', async () => {
    open();
    await userEvent.click(checkButton());
    expect(screen.getByRole('combobox', { name: 'ประเภทห้อง' })).toHaveAccessibleDescription(
      'กรุณาเลือกประเภทห้อง',
    );
    expect(box(/^ค่าเช่าต่อเดือน/)).toHaveAccessibleDescription(/1–1,000,000 บาท/);
    expect(document.body).not.toHaveTextContent('สตางค์');
    expect(apiRequest).not.toHaveBeenCalled();
  });
});
