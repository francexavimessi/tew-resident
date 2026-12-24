import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import {
  makeAdminFloor,
  makeAdminRoom,
  makeCatalog,
  makePlan,
  makeReport,
  makeRoomRecord,
  uuid,
} from '@/test/admin-fixtures';

import { AdminFloorPlan } from './AdminFloorPlan';

const { apiRequest, refresh } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<
      (
        method: string,
        path: string,
        options: { body?: Record<string, unknown> },
      ) => Promise<unknown>
    >(),
  refresh: vi.fn(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const rooms = () => [
  makeAdminRoom({ number: '301' }),
  makeAdminRoom({
    number: '302',
    status: 'RESERVED',
    activeBookingId: uuid(1),
    activeBookingStatus: 'PENDING',
  }),
  makeAdminRoom({ number: '303', status: 'OCCUPIED', tenantName: 'สมชาย ใจดี', unpaidBillCount: 2 }),
];
const plan = (list = rooms()) => makePlan([makeAdminFloor(4, []), makeAdminFloor(3, list)]);
const tile = (number: string) =>
  screen.getByRole('button', { name: new RegExp(`^ห้อง ${number} `) });
const box = (number: string) =>
  screen.getByRole('checkbox', { name: new RegExp(`^ห้อง ${number} `) });
const page = (props: Partial<Parameters<typeof AdminFloorPlan>[0]> = {}): ReactNode => (
  <AdminFloorPlan plan={plan()} catalog={makeCatalog()} {...props} />
);
const chooseMany = () => userEvent.click(screen.getByRole('button', { name: 'เลือกหลายห้อง' }));

beforeEach(() => {
  refresh.mockReset();
  apiRequest.mockReset().mockImplementation(async (_method, path) => {
    await Promise.resolve();
    if (path === '/api/admin/floor-plan') return plan();
    if (path.endsWith('/remove')) return makeReport([{ number: '301', result: 'DELETED' }]);
    return makeRoomRecord();
  });
});

describe('the plan', () => {
  it('is the public plan with who lives there and which bookings wait, in words', () => {
    render(page());
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'ชั้น 4 · ว่าง 0/0 ห้อง',
      'ชั้น 3 · ว่าง 1/3 ห้อง',
    ]);
    expect(tile('301')).toHaveTextContent('ว่าง');
    expect(tile('302')).toHaveTextContent('รออนุมัติ');
    expect(tile('303')).toHaveTextContent('สมชาย ใจดี');
    expect(tile('303')).toHaveTextContent('ค้างบิล 2');
  });

  it('opens the sheet of a room, and gives the focus back', async () => {
    const user = userEvent.setup();
    render(page());
    await user.click(tile('301'));
    expect(screen.getByRole('dialog', { name: 'ห้อง 301' })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(tile('301')).toHaveFocus());
  });
});

describe('choosing many', () => {
  it('counts and lists the rooms, and clears them', async () => {
    const user = userEvent.setup();
    render(page());
    await chooseMany();
    await user.click(box('301'));
    await user.click(box('303'));
    const bar = screen.getByRole('region', { name: 'ห้องที่เลือก' });
    expect(bar).toHaveTextContent('เลือก 2 ห้อง: 301, 303');
    await user.click(within(bar).getByRole('button', { name: 'เลิกเลือก' }));
    expect(tile('301')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'ห้องที่เลือก' })).toBeNull();
  });

  it('chooses and clears a whole floor', async () => {
    const user = userEvent.setup();
    render(page());
    await chooseMany();
    const all = screen.getByRole('button', { name: 'เลือกทุกห้องใน ชั้น 3' });
    await user.click(all);
    expect(box('301')).toBeChecked();
    expect(box('303')).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'ไม่เลือกห้องใน ชั้น 3' }));
    expect(box('301')).not.toBeChecked();
  });

  it('keeps the choice when fresh data comes, without rooms that are gone', async () => {
    const user = userEvent.setup();
    const { rerender } = render(page());
    await chooseMany();
    await user.click(box('301'));
    await user.click(box('303'));
    rerender(page({ plan: plan(rooms().slice(1)) }));
    expect(box('303')).toBeChecked();
    expect(screen.getByRole('region', { name: 'ห้องที่เลือก' })).toHaveTextContent('เลือก 1 ห้อง: 303');
  });

  it('reads the page again when the admin comes back, but not with rooms chosen', async () => {
    const comeBack = () => fireEvent(document, new Event('visibilitychange'));
    render(page());
    comeBack();
    expect(refresh).toHaveBeenCalledTimes(1);
    await chooseMany();
    await userEvent.click(box('301'));
    comeBack();
    expect(refresh).toHaveBeenCalledTimes(1);
    await userEvent.click(box('301'));
    comeBack();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('takes the focus to the heading when the room that had it is removed', async () => {
    const user = userEvent.setup();
    const { rerender } = render(page());
    await user.click(tile('301'));
    await user.click(screen.getByRole('button', { name: 'ลบห้องนี้' }));
    await user.click(await screen.findByRole('button', { name: 'ลบถาวร 1 ห้อง' }));
    await waitFor(() => expect(tile('301')).toHaveFocus());
    rerender(page({ plan: plan(rooms().slice(1)) }));
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('removes them, reads the page again and says what happened', async () => {
    const user = userEvent.setup();
    const { rerender } = render(page());
    await chooseMany();
    await user.click(box('301'));
    await user.click(screen.getByRole('button', { name: 'ลบที่เลือก' }));
    await user.click(await screen.findByRole('button', { name: 'ลบถาวร 1 ห้อง' }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('ลบถาวร 1 ห้องแล้ว').closest('[role=status]')).not.toBeNull();
    rerender(page({ plan: plan(rooms().slice(1)) }));
    // What had the focus is gone; it must not fall back to the top of the document.
    await waitFor(() => expect(document.body).not.toHaveFocus());
  });
});

describe('floors', () => {
  it('adds a floor', async () => {
    const user = userEvent.setup();
    render(page());
    await user.click(screen.getByRole('button', { name: 'เพิ่มชั้น' }));
    await user.type(screen.getByRole('textbox', { name: /^เลขชั้น/ }), '6');
    apiRequest.mockResolvedValueOnce({ id: uuid(6), number: 6, label: 'ชั้น 6' });
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      '/api/admin/floors',
      expect.objectContaining({ body: { number: 6 } }),
    );
    expect(await screen.findByText(/เพิ่ม ชั้น 6 แล้ว/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('says that a floor was deleted meanwhile, and shows the plan as it is now after that', async () => {
    const user = userEvent.setup();
    render(page());
    await user.click(screen.getByRole('button', { name: 'จัดการ ชั้น 4' }));
    await user.click(screen.getByRole('button', { name: 'แก้ไขชั้น' }));
    apiRequest.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการ'));
    await user.type(screen.getByRole('textbox', { name: /^ชื่อชั้น/ }), 'ใหม่');
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ชั้นนี้ถูกลบไปแล้ว จึงไม่ได้บันทึก');
    expect(refresh).not.toHaveBeenCalled();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'ปิดเลย' }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('has its actions behind one button of the floor', async () => {
    const user = userEvent.setup();
    render(page());
    await user.click(screen.getByRole('button', { name: 'จัดการ ชั้น 3' }));
    expect(screen.getByRole('dialog', { name: 'ชั้น 3' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'แก้ไขชั้น' }));
    expect(screen.getByRole('textbox', { name: /^เลขชั้น/ })).toHaveValue('3');
    const name = screen.getByRole('textbox', { name: /^ชื่อชั้น/ });
    expect(name).toHaveValue('ชั้น 3');

    apiRequest.mockResolvedValueOnce({ id: 'x', number: 3, label: 'ชั้นลอย' });
    await user.clear(name);
    await user.type(name, 'ชั้นลอย');
    await user.click(screen.getByRole('button', { name: 'บันทึก' }));
    expect(apiRequest).toHaveBeenLastCalledWith(
      'PATCH',
      expect.stringMatching(/^\/api\/admin\/floors\//),
      expect.objectContaining({ body: { number: 3, label: 'ชั้นลอย' } }),
    );
    expect(await screen.findByText(/บันทึก ชั้นลอย แล้ว/)).toBeInTheDocument();
  });

  it('opens "many rooms" for that floor', async () => {
    const user = userEvent.setup();
    render(page());
    await user.click(screen.getByRole('button', { name: 'จัดการ ชั้น 3' }));
    await user.click(screen.getByRole('button', { name: 'เพิ่มหลายห้อง' }));
    expect(screen.getByRole('combobox', { name: 'ชั้น' })).toHaveDisplayValue('ชั้น 3');
  });
});

describe('a new dorm', () => {
  it('starts with a floor', () => {
    render(page({ plan: makePlan([]) }));
    expect(screen.getByText(/ยังไม่มีชั้น/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'เพิ่มชั้น' })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'เพิ่มห้องหลายห้อง' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'เลือกหลายห้อง' })).toBeNull();
  });

  it('cannot add rooms without a room type, and says what to do', async () => {
    const user = userEvent.setup();
    const none = makeCatalog({ roomTypes: makeCatalog().roomTypes.filter((t) => t.archived) });
    render(page({ catalog: none }));
    expect(screen.getByText(/ยังไม่มีประเภทห้อง/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'เพิ่มห้องหลายห้อง' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'จัดการ ชั้น 4' }));
    expect(screen.queryByRole('button', { name: 'เพิ่มหลายห้อง' })).toBeNull();
    expect(screen.getByRole('button', { name: 'แก้ไขชั้น' })).toBeInTheDocument();
  });
});
