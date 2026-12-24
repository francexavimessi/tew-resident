import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { BOOKER, makeAdminBooking, makePage } from '@/test/admin-booking-fixtures';
import { makeAdminFloor, makeAdminRoom, makePlan } from '@/test/admin-fixtures';

import { AdminDialog } from './AdminDialog';
import { CreateBookingDialog } from './CreateBookingDialog';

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

const plan = (...free: string[]) =>
  makePlan([
    makeAdminFloor(
      3,
      ['301', '302', '303'].map((number) =>
        makeAdminRoom({ number, status: free.includes(number) ? 'AVAILABLE' : 'OCCUPIED' }),
      ),
    ),
  ]);
let rooms: () => Promise<unknown>;
let create: (body: Record<string, unknown> | undefined) => Promise<unknown>;
let list: () => Promise<unknown>;
const creations = () =>
  apiRequest.mock.calls.filter(([method]) => method === 'POST').map(([, , { body }]) => body);

const onCreated = vi.fn();
async function open() {
  render(
    <AdminDialog isOpen onClose={vi.fn()}>
      <CreateBookingDialog onCreated={onCreated} />
    </AdminDialog>,
  );
  await screen.findByRole('combobox', { name: 'ห้อง' });
}
const field = (name: string) => screen.getByRole('textbox', { name });
const room = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'ห้อง' });
const submit = () => userEvent.click(screen.getByRole('button', { name: 'สร้างการจอง' }));
async function fill() {
  await userEvent.selectOptions(room(), '301');
  await userEvent.type(field('ชื่อ-นามสกุล'), BOOKER.name);
  await userEvent.type(field('เบอร์โทรศัพท์'), '081-234-5678');
  await userEvent.type(field('อีเมล'), BOOKER.email);
  fireEvent.change(screen.getByLabelText('วันที่จะเข้าพัก'), { target: { value: '2027-01-05' } });
}
const sent = {
  roomNumber: '301',
  contactName: BOOKER.name,
  contactPhone: '0812345678',
  contactEmail: BOOKER.email,
  moveInDate: '2027-01-05',
  adminNote: null,
};

beforeEach(() => {
  onCreated.mockReset();
  rooms = () => Promise.resolve(plan('301', '303'));
  create = () => Promise.resolve(makeAdminBooking({ source: 'ADMIN' }));
  list = () => Promise.resolve(makePage([]));
  apiRequest.mockReset().mockImplementation((method, path, { body }) => {
    if (method === 'POST') return create(body);
    return path.includes('/floor-plan') ? rooms() : list();
  });
});

describe('CreateBookingDialog (AC-49)', () => {
  it('offers only the free rooms', async () => {
    await open();
    expect(
      within(room())
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['เลือกห้อง', expect.stringContaining('301'), expect.stringContaining('303')]);
  });

  it('needs the email too (G19), and a room', async () => {
    await open();
    await submit();
    expect(creations()).toEqual([]);
    expect(room()).toHaveFocus();
    expect(room()).toHaveAccessibleDescription(/กรุณาเลือกห้อง/);
    expect(field('อีเมล')).toHaveAccessibleDescription(/กรุณากรอกอีเมล/);
  });

  it('creates the booking, and does not say that the contact is blocked', async () => {
    await open();
    await fill();
    await userEvent.type(field('หมายเหตุ (ถ้ามี)'), 'โทรมาจอง');
    await submit();
    expect(creations()).toEqual([{ ...sent, adminNote: 'โทรมาจอง' }]);
    expect(onCreated).toHaveBeenCalledWith('301');
  });

  it('books for a blocked contact only after the admin has confirmed it', async () => {
    create = (body) =>
      body?.confirmBlocked === true
        ? Promise.resolve(makeAdminBooking())
        : Promise.reject(new ApiError(409, 'CONTACT_BLOCKED', 'ถูกบล็อกอยู่'));
    await open();
    await fill();
    await submit();
    expect(await screen.findByRole('heading', { name: 'ผู้ติดต่อนี้ถูกบล็อกอยู่' })).toBeVisible();
    expect(onCreated).not.toHaveBeenCalled();
    expect(creations()).toEqual([sent]);
    await userEvent.click(screen.getByRole('button', { name: 'ยืนยันจองให้' }));
    expect(creations()).toEqual([sent, { ...sent, confirmBlocked: true }]);
    expect(onCreated).toHaveBeenCalledWith('301');
  });

  it('neither goes back nor closes at once while it books for a blocked contact', async () => {
    create = (body) =>
      body?.confirmBlocked === true
        ? new Promise(() => undefined)
        : Promise.reject(new ApiError(409, 'CONTACT_BLOCKED', 'ถูกบล็อกอยู่'));
    await open();
    await fill();
    await submit();
    await userEvent.dblClick(await screen.findByRole('button', { name: 'ยืนยันจองให้' }));
    expect(creations()).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'กลับไปแก้ไข' }));
    expect(screen.getByRole('heading', { name: 'ผู้ติดต่อนี้ถูกบล็อกอยู่' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('group', { name: 'งานยังไม่เสร็จ' })).toBeInTheDocument();
  });

  it('asks again after going back, with what was typed still there', async () => {
    create = () => Promise.reject(new ApiError(409, 'CONTACT_BLOCKED', 'ถูกบล็อกอยู่'));
    await open();
    await fill();
    await submit();
    await userEvent.click(await screen.findByRole('button', { name: 'กลับไปแก้ไข' }));
    expect(field('ชื่อ-นามสกุล')).toHaveValue(BOOKER.name);
    expect(room()).toHaveValue('301');
    await submit();
    expect(await screen.findByRole('heading', { name: 'ผู้ติดต่อนี้ถูกบล็อกอยู่' })).toBeVisible();
    expect(creations()).toEqual([sent, sent]);
  });

  it('asks before it closes while it asks about a blocked contact, and after going back', async () => {
    create = () => Promise.reject(new ApiError(409, 'CONTACT_BLOCKED', 'ถูกบล็อกอยู่'));
    await open();
    await fill();
    await submit();
    const question = () => screen.queryByRole('group', { name: 'มีข้อมูลที่ยังไม่ได้บันทึก' });
    await screen.findByRole('button', { name: 'กลับไปแก้ไข' });
    await userEvent.keyboard('{Escape}');
    expect(question()).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'ทำต่อ' }));
    await userEvent.click(screen.getByRole('button', { name: 'กลับไปแก้ไข' }));
    await userEvent.keyboard('{Escape}');
    expect(question()).toBeVisible();
  });

  it('reads the rooms again when the room was taken, and keeps the rest', async () => {
    create = () => {
      rooms = () => Promise.resolve(plan('303'));
      return Promise.reject(new ApiError(409, 'ROOM_NOT_AVAILABLE', 'ห้องนี้เพิ่งถูกจอง'));
    };
    await open();
    await fill();
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('ห้องนี้เพิ่งถูกจอง');
    await waitFor(() => expect(within(room()).queryByRole('option', { name: /301/ })).toBeNull());
    expect(room()).toHaveValue('');
    expect(field('อีเมล')).toHaveValue(BOOKER.email);
  });

  it('without an answer finds the booking, and creates no second one', async () => {
    create = () => Promise.reject(new ApiError(0, 'NETWORK', 'x'));
    list = () => Promise.resolve(makePage([makeAdminBooking({ source: 'ADMIN' })]));
    await open();
    await fill();
    await submit();
    expect(onCreated).toHaveBeenCalledWith('301');
    expect(creations()).toHaveLength(1);
  });

  it('without an answer does not take an older booking for the new one', async () => {
    create = () => Promise.reject(new ApiError(0, 'NETWORK', 'x'));
    list = () =>
      Promise.resolve(
        makePage([
          makeAdminBooking({ source: 'ADMIN', status: 'CANCELLED' }),
          makeAdminBooking({ source: 'ADMIN', roomNumber: '303' }),
        ]),
      );
    await open();
    await fill();
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('ยังไม่ได้บันทึก');
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('says when no room is free, and can try again when they cannot be read', async () => {
    rooms = () => Promise.reject(new ApiError(0, 'NETWORK', 'เชื่อมต่อไม่ได้'));
    render(
      <AdminDialog isOpen onClose={vi.fn()}>
        <CreateBookingDialog onCreated={onCreated} />
      </AdminDialog>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('เชื่อมต่อไม่ได้');
    rooms = () => Promise.resolve(plan());
    await userEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    expect(await screen.findByText('ตอนนี้ไม่มีห้องว่างให้จอง')).toBeInTheDocument();
  });
});
