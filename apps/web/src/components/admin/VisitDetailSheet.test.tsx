import type { AdminVisitDetail } from '@tew-resident/shared/schemas/visits';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { BOOKER } from '@/test/admin-booking-fixtures';
import { uuid } from '@/test/admin-fixtures';
import { makeAdminVisit, makeVisitedRoom, VISIT_ID } from '@/test/admin-visit-fixtures';
import { makeSlot } from '@/test/visit-fixtures';

import { AdminDialog } from './AdminDialog';
import { VisitDetailSheet } from './VisitDetailSheet';

const { apiRequest } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<(method: string, path: string, options: { body?: object }) => Promise<unknown>>(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));

/** What the API has; a test changes it while the sheet is open. */
let visit: AdminVisitDetail;
let post: (path: string) => Promise<unknown>;
const path = `/api/admin/visits/${VISIT_ID}`;
const later = makeSlot('2026-12-26', '10:00');
const posts = () =>
  apiRequest.mock.calls
    .filter(([method]) => method === 'POST')
    .map(([, to, { body }]) => [to, body] as const);
const answer = (changes: Partial<AdminVisitDetail>) => {
  visit = { ...visit, ...changes };
  return Promise.resolve(visit);
};
const lost = () => Promise.reject(new ApiError(0, 'NETWORK', 'x'));

const onDone = vi.fn();
const onChanged = vi.fn();
async function open(overrides: Partial<AdminVisitDetail> = {}) {
  visit = makeAdminVisit(overrides);
  render(
    <AdminDialog isOpen onClose={vi.fn()}>
      <VisitDetailSheet id={VISIT_ID} onDone={onDone} onChanged={onChanged} />
    </AdminDialog>,
  );
  await screen.findByRole('heading', { name: 'ประวัติผู้ติดต่อ' });
}
const dialog = () => screen.getByRole('dialog');
const button = (name: string) => screen.queryByRole('button', { name });
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
async function moveTo10OnSaturday() {
  await press('เลื่อนนัด');
  await userEvent.click(await screen.findByRole('radio', { name: /26 ธ\.ค\./ }));
  await userEvent.click(screen.getByRole('radio', { name: /^10:00/ }));
  await press('เลื่อนนัด');
}

beforeEach(() => {
  onDone.mockReset();
  onChanged.mockReset();
  post = (to) => {
    switch (to.split('/').at(-1)) {
      case 'confirm':
        return answer({ status: 'CONFIRMED' });
      case 'reschedule':
        return answer({ status: 'CONFIRMED', startsAt: later.startsAt, endsAt: later.endsAt });
      case 'cancel':
        return answer({ status: 'CANCELLED', cancelledBy: 'ADMIN' });
      case 'attended':
        return answer({ status: 'ATTENDED' });
      default:
        return answer({ status: 'NO_SHOW' });
    }
  };
  apiRequest.mockReset().mockImplementation((method, to) => {
    if (method === 'POST') return post(to);
    if (to.startsWith('/api/public/visit-slots')) {
      return Promise.resolve({ slots: [makeSlot('2026-12-25', '11:00'), later] });
    }
    return Promise.resolve(visit);
  });
});

describe('VisitDetailSheet: what it shows', () => {
  it('has the time, the whole contact, the note and every room with its status', async () => {
    await open({
      note: 'มา 2 คน\n<b>ที่จอดรถ</b>',
      rooms: [makeVisitedRoom('301', 'RESERVED'), makeVisitedRoom('302', null)],
      rescheduledFrom: '2026-12-24T03:00:00.000Z',
    });
    for (const part of [BOOKER.name, BOOKER.email, '10:00–10:30 น.', '<b>ที่จอดรถ</b>']) {
      expect(dialog()).toHaveTextContent(part);
    }
    expect(dialog()).toHaveTextContent('24 ธ.ค. 2569 10:00 น.');
    expect(screen.getByRole('link', { name: BOOKER.phone })).toHaveAttribute(
      'href',
      `tel:${BOOKER.phone}`,
    );
    const rooms = within(screen.getByRole('list', { name: 'ห้องในนัด' })).getAllByRole('listitem');
    expect(rooms[0]).toHaveTextContent('ติดจอง');
    expect(rooms[1]).toHaveTextContent('เก็บห้องแล้ว');
  });

  it.each([
    ['VISITS_OFF', 'ปิดรับนัด'],
    ['CLOSED_DAY', 'วันหยุด'],
    ['OUTSIDE_HOURS', 'นอกเวลารับนัด'],
    ['OVER_CAPACITY', 'เกินจำนวน'],
  ] as const)('warns about %s', async (scheduleIssue, text) => {
    await open({ scheduleIssue });
    expect(dialog()).toHaveTextContent(text);
  });

  it('asks to phone the visitor when the latest email failed (R14)', async () => {
    await open({
      status: 'CONFIRMED',
      bookerEmail: { type: 'VISIT_CONFIRMED', status: 'FAILED', at: '2026-12-24T03:00:00.000Z' },
    });
    expect(screen.getByText('อีเมลส่งไม่สำเร็จ — โทรแจ้งลูกค้า')).toBeInTheDocument();
    expect(dialog()).toHaveTextContent('แจ้งยืนยันนัด');
    expect(dialog()).not.toHaveTextContent('ผู้จอง');
  });

  it('says who cancelled it and why', async () => {
    await open({ status: 'CANCELLED', cancelledBy: 'BOOKER', cancelReason: null });
    expect(dialog()).toHaveTextContent('ผู้นัดยกเลิกเอง');
  });

  it('says when the viewing does not exist', async () => {
    apiRequest.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'x'));
    render(
      <AdminDialog isOpen onClose={vi.fn()}>
        <VisitDetailSheet id={VISIT_ID} onDone={onDone} onChanged={onChanged} />
      </AdminDialog>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('ไม่พบนัดนี้');
  });
});

describe('VisitDetailSheet: what can be done', () => {
  it.each([
    ['REQUESTED', false, ['ยืนยันนัด', 'เลื่อนนัด', 'ยกเลิกนัด']],
    ['CONFIRMED', false, ['เลื่อนนัด', 'ยกเลิกนัด']],
    ['REQUESTED', true, ['มาแล้ว', 'ไม่มา', 'เลื่อนนัด', 'ยกเลิกนัด']],
    ['CONFIRMED', true, ['มาแล้ว', 'ไม่มา', 'เลื่อนนัด', 'ยกเลิกนัด']],
    ['ATTENDED', true, ['จองให้เลย']],
    ['NO_SHOW', true, []],
    ['CANCELLED', false, []],
  ] as const)('%s, started: %s: only what is possible', async (status, hasStarted, allowed) => {
    await open({ status, hasStarted });
    const all = ['ยืนยันนัด', 'มาแล้ว', 'ไม่มา', 'เลื่อนนัด', 'ยกเลิกนัด', 'จองให้เลย'];
    expect(all.filter((name) => button(name) !== null).sort()).toEqual([...allowed].sort());
  });

  it('confirms after a question, once, and cannot be left meanwhile', async () => {
    await open();
    await press('ยืนยันนัด');
    expect(posts()).toEqual([]);
    let finish: () => void = () => undefined;
    post = () =>
      new Promise((resolve) => (finish = () => resolve(answer({ status: 'CONFIRMED' }))));
    await userEvent.dblClick(screen.getByRole('button', { name: 'ยืนยันนัดนี้' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('group', { name: 'งานยังไม่เสร็จ' })).toBeInTheDocument();
    finish();
    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(posts()).toEqual([[`${path}/confirm`, undefined]]);
  });

  it('cancels with a reason only', async () => {
    await open({ status: 'CONFIRMED' });
    await press('ยกเลิกนัด');
    await press('ยืนยันการยกเลิก');
    expect(posts()).toEqual([]);
    await userEvent.type(screen.getByRole('textbox', { name: 'เหตุผล' }), 'ช่างเข้าซ่อม');
    await press('ยืนยันการยกเลิก');
    expect(posts()).toEqual([[`${path}/cancel`, { reason: 'ช่างเข้าซ่อม' }]]);
    expect(onDone).toHaveBeenCalledWith(expect.stringContaining('ยกเลิกนัด'));
  });

  it('moves it, and names the new time', async () => {
    await open();
    await moveTo10OnSaturday();
    expect(posts()).toEqual([[`${path}/reschedule`, { slotStartsAt: later.startsAt }]]);
    expect(onDone).toHaveBeenCalledWith(expect.stringContaining('วันเสาร์ 26 ธ.ค. 10:00 น.'));
  });

  it('after "came" stays open, ready to book, and has the agenda read again', async () => {
    await open({ status: 'CONFIRMED', hasStarted: true });
    await press('มาแล้ว');
    await press('บันทึกว่ามาแล้ว');
    expect(posts()).toEqual([[`${path}/attended`, undefined]]);
    await press(await screen.findByRole('button', { name: 'จองให้เลย' }).then(() => 'จองให้เลย'));
    expect(screen.getByRole('heading', { name: 'จองให้เลย' })).toBeVisible();
    expect(onChanged).toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('records that nobody came', async () => {
    await open({ status: 'CONFIRMED', hasStarted: true });
    await press('ไม่มา');
    await press('บันทึกว่าไม่มา');
    expect(posts()).toEqual([[`${path}/no-show`, undefined]]);
    expect(await screen.findByText(/บันทึกว่าไม่มาแล้ว/)).toBeInTheDocument();
  });

  it('leads to the booking that was made from it, and can still book again', async () => {
    await open({ status: 'ATTENDED', hasStarted: true, bookingId: uuid(501) });
    expect(screen.getByRole('link', { name: 'ดูการจอง' })).toHaveAttribute(
      'href',
      `/admin/bookings?id=${uuid(501)}`,
    );
    expect(button('จองให้เลย')).toBeNull();
    expect(button('จองให้อีกครั้ง')).not.toBeNull();
  });
});

describe('VisitDetailSheet: when something else happened meanwhile', () => {
  it('shows the message of the API and the viewing as it is now', async () => {
    await open();
    await press('ยืนยันนัด');
    post = () => {
      visit = { ...visit, status: 'CANCELLED', cancelledBy: 'BOOKER' };
      return Promise.reject(
        new ApiError(409, 'INVALID_TRANSITION', 'นัดนี้ถูกยกเลิกไปแล้ว จึงทำรายการนี้ไม่ได้'),
      );
    };
    await press('ยืนยันนัดนี้');
    expect(await screen.findByText(/นัดนี้ถูกยกเลิกไปแล้ว/)).toBeInTheDocument();
    expect(await screen.findByText('ผู้นัดยกเลิกเอง')).toBeInTheDocument();
    expect(button('ยืนยันนัด')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
  });

  it('does not move a viewing that somebody else has just moved', async () => {
    await open({ status: 'CONFIRMED' });
    visit = { ...visit, startsAt: makeSlot('2026-12-27', '10:00').startsAt };
    await moveTo10OnSaturday();
    expect(posts()).toEqual([]);
    expect(
      await screen.findByRole('heading', { name: 'นัดดูห้อง 27 ธ.ค. 10:00 น.' }),
    ).toBeInTheDocument();
    expect(dialog()).toHaveTextContent('เปลี่ยนไปแล้วระหว่างนี้');
  });

  it.each([
    [later.startsAt, true],
    [makeSlot('2026-12-27', '10:00').startsAt, false],
  ])('a move without an answer, now at %s: done is %s', async (startsAt, isDone) => {
    await open({ status: 'CONFIRMED' });
    post = () => {
      visit = { ...visit, startsAt };
      return lost();
    };
    await moveTo10OnSaturday();
    expect(posts()).toHaveLength(1);
    if (isDone) expect(onDone).toHaveBeenCalledTimes(1);
    else {
      expect(await screen.findByText(/เปลี่ยนไปแล้วระหว่างนี้/)).toBeInTheDocument();
      expect(onDone).not.toHaveBeenCalled();
    }
  });

  it('a move without an answer that was not made can be tried again', async () => {
    await open({ status: 'CONFIRMED' });
    post = lost;
    await moveTo10OnSaturday();
    expect(await screen.findByRole('alert')).toHaveTextContent('ยังไม่ได้บันทึก');
    expect(screen.getByRole('radio', { name: /^10:00/ })).toBeChecked();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('a cancellation by the visitor is not passed off as ours', async () => {
    await open({ status: 'CONFIRMED' });
    await press('ยกเลิกนัด');
    await userEvent.type(screen.getByRole('textbox', { name: 'เหตุผล' }), 'ช่างเข้าซ่อม');
    post = () => {
      visit = { ...visit, status: 'CANCELLED', cancelledBy: 'BOOKER' };
      return lost();
    };
    await press('ยืนยันการยกเลิก');
    expect(await screen.findByText('ผู้นัดยกเลิกเอง')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
});
