import type { Confirmation } from '@tew-resident/shared/schemas/verification';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { EMPTY_VISIT_DRAFT, readVisitDraft, saveVisitDraft } from '@/lib/visit-draft';
import { CONTACT, makeVisit, VISIT_ID } from '@/test/booker-fixtures';
import { makeFloor, makeRoom } from '@/test/room-fixtures';
import { makeOptions, makeSlot } from '@/test/visit-fixtures';

import { VisitResult } from './VisitResult';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: mocks.apiRequest }));

const { slots } = makeOptions();
const FULL = 'รอบนี้เต็มแล้ว กรุณาเลือกรอบอื่น';
const next = [makeSlot('2026-12-24', '16:00', 1), makeSlot('2026-12-25', '10:00', 1)];
const answers: Record<string, () => Promise<unknown>> = {};
const direct = () =>
  mocks.apiRequest.mock.calls.filter(([, path]) => path === '/api/booker/visits');

beforeEach(() => {
  sessionStorage.clear();
  answers['/api/booker/items'] = () => Promise.resolve({ bookings: [], visits: [makeVisit()] });
  answers['/api/public/visit-slots'] = () =>
    Promise.resolve({ slots: [makeSlot('2026-12-24', '15:00', 0), ...next] });
  answers['/api/public/rooms?available=1'] = () =>
    Promise.resolve({
      floors: [makeFloor(3, [makeRoom({ number: '301' }), makeRoom({ number: '302' })])],
      summary: { availableCount: 2, totalCount: 2 },
      floorOptions: [],
    });
  answers['/api/booker/visits'] = () =>
    Promise.resolve({ outcome: 'VISIT_CREATED', visitId: VISIT_ID });
  mocks.apiRequest.mockReset().mockImplementation((_: string, path: string) => {
    const answer = answers[path];
    return answer ? answer() : Promise.reject(new Error(`unexpected ${path}`));
  });
  saveVisitDraft({
    ...EMPTY_VISIT_DRAFT,
    contactName: 'สมหญิง ใจดี',
    contactPhone: '0812345678',
    contactEmail: 'a@example.com',
    roomNumbers: ['301'],
    slotStartsAt: slots[0]!.startsAt,
  });
});
const setup = (confirmation: Confirmation) =>
  render(<VisitResult confirmation={confirmation} contact={CONTACT} />);
const full = { outcome: 'SLOT_FULL', message: FULL, nextSlots: next } as const;

async function chooseAgain() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: /24 ธ\.ค\. 16:00 น\./ }));
  await user.click(screen.getByRole('checkbox', { name: /ยินยอม/ }));
  await user.click(screen.getByRole('button', { name: 'นัดดูห้อง' }));
}

describe('VisitResult', () => {
  it('says when, which rooms, what happens next, and that nothing is held (AC-55)', async () => {
    const { container } = setup({ outcome: 'VISIT_CREATED', visitId: VISIT_ID });
    expect(screen.getByRole('heading', { name: 'ส่งคำขอนัดดูห้องแล้ว' })).toHaveFocus();
    expect(await screen.findByText(/วันเสาร์ 26 ธ\.ค\. 10:00 น\./)).toBeVisible();
    expect(container).toHaveTextContent('301, 302');
    expect(container).toHaveTextContent('หอพักจะยืนยันนัดทางอีเมล');
    expect(container).toHaveTextContent('นัดดูห้องไม่ล็อกห้อง');
    expect(screen.getByRole('link', { name: 'จองห้อง 302' })).toHaveAttribute(
      'href',
      '/rooms/302/book',
    );
    expect(screen.getByRole('link', { name: 'ดูนัดของฉัน' })).toHaveAttribute('href', '/my/bookings');
    expect(readVisitDraft()).toBeNull();
  });

  it('is as clear when the viewing cannot be read', () => {
    answers['/api/booker/items'] = () => Promise.reject(new ApiError(0, 'NETWORK', 'x'));
    const { container } = setup({ outcome: 'VISIT_CREATED', visitId: VISIT_ID });
    expect(container).toHaveTextContent('นัดดูห้องไม่ล็อกห้อง');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('leads to the viewing there is already', () => {
    const { container } = setup({
      outcome: 'ACTIVE_VISIT_EXISTS',
      message: 'อีเมลนี้มีนัดดูห้องที่ยังไม่ถึงอยู่แล้ว 1 นัด',
    });
    expect(container).toHaveTextContent('อยู่แล้ว 1 นัด');
    expect(screen.getByRole('link', { name: 'ดูนัดของฉัน' })).toHaveAttribute('href', '/my/bookings');
    expect(readVisitDraft()).toBeNull();
  });

  it('offers other slots after SLOT_FULL, with all that was typed and without a code (AC-54)', async () => {
    setup(full);
    expect(screen.getByText(FULL)).toBeVisible();
    await chooseAgain();
    expect(await screen.findByRole('heading', { name: 'ส่งคำขอนัดดูห้องแล้ว' })).toBeVisible();
    expect(direct()).toHaveLength(1);
    expect(direct()[0]?.[2]).toMatchObject({
      body: {
        slotStartsAt: next[0]!.startsAt,
        roomNumbers: ['301'],
        contactName: 'สมหญิง ใจดี',
        note: null,
        consent: true,
      },
    });
    expect(JSON.stringify(direct()[0]?.[2])).not.toMatch(/turnstile|contactEmail/);
  });

  it('shows the next slots when that one is gone too, and keeps the form', async () => {
    setup(full);
    const later = [makeSlot('2026-12-26', '11:00', 1)];
    answers['/api/booker/visits'] = () => Promise.resolve({ ...full, nextSlots: later });
    answers['/api/public/visit-slots'] = () => Promise.resolve({ slots: [...next, ...later] });
    await chooseAgain();
    expect(await screen.findByRole('button', { name: /26 ธ\.ค\. 11:00 น\./ })).toBeVisible();
    expect(screen.getByLabelText('ชื่อ-นามสกุล')).toHaveValue('สมหญิง ใจดี');
  });

  it('only gives the contacts when no slot is left', () => {
    setup({ outcome: 'SLOT_FULL', message: 'ขณะนี้หอพักไม่เปิดรับนัดดูห้อง', nextSlots: [] });
    expect(screen.getByText('ขณะนี้หอพักไม่เปิดรับนัดดูห้อง')).toBeVisible();
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toBeVisible();
    expect(screen.queryByLabelText('ชื่อ-นามสกุล')).not.toBeInTheDocument();
  });

  it('asks for other rooms when none that was chosen is left', async () => {
    answers['/api/public/rooms?available=1'] = () =>
      Promise.resolve({
        floors: [makeFloor(3, [makeRoom({ number: '302' })])],
        summary: { availableCount: 1, totalCount: 1 },
        floorOptions: [],
      });
    setup({ outcome: 'ROOM_NOT_AVAILABLE', message: 'ห้องที่เลือกไม่เปิดให้ดูแล้ว', alternatives: [] });
    expect(screen.getByText('ห้องที่เลือกไม่เปิดให้ดูแล้ว')).toBeVisible();
    expect(await screen.findByRole('checkbox', { name: /^302/ })).toBeVisible();
  });

  it('gives a blocked contact only the contacts of the dorm, with no reason (AC-53)', () => {
    const { container } = setup({ outcome: 'CONTACT_BLOCKED', message: 'กรุณาติดต่อหอพัก' });
    expect(container).toHaveTextContent('กรุณาติดต่อหอพัก');
    expect(container).not.toHaveTextContent(/บล็อก|ถูกระงับ/);
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toBeVisible();
    expect(screen.queryByRole('link', { name: 'ดูนัดของฉัน' })).not.toBeInTheDocument();
  });

  it('looks for the viewing when no answer came, so nobody asks twice', async () => {
    setup(full);
    answers['/api/booker/visits'] = () => Promise.reject(new ApiError(0, 'NETWORK', 'x'));
    answers['/api/booker/items'] = () =>
      Promise.resolve({ bookings: [], visits: [makeVisit({ startsAt: next[0]!.startsAt })] });
    await chooseAgain();
    expect(await screen.findByRole('heading', { name: 'ส่งคำขอนัดดูห้องแล้ว' })).toBeVisible();
    expect(direct()).toHaveLength(1);
  });

  it('leads back to the whole form, not to a login, once the session has ended', async () => {
    setup(full);
    answers['/api/booker/visits'] = () => Promise.reject(new ApiError(401, 'UNAUTHENTICATED', 'x'));
    await chooseAgain();
    expect(await screen.findByRole('alert')).toHaveTextContent('ยืนยันอีเมลอีกครั้ง');
    expect(screen.getByRole('link', { name: /กรอกแบบฟอร์มนัดดูห้องอีกครั้ง/ })).toHaveAttribute(
      'href',
      '/visit',
    );
    expect(screen.queryByRole('link', { name: /เข้าสู่ระบบ/ })).not.toBeInTheDocument();
    expect(readVisitDraft()?.contactName).toBe('สมหญิง ใจดี');
  });

  it('can load the slots again when that failed', async () => {
    const slotsNow = answers['/api/public/visit-slots']!;
    answers['/api/public/visit-slots'] = () => Promise.reject(new ApiError(0, 'NETWORK', 'ต่อไม่ได้'));
    setup(full);
    const again = await screen.findByRole('button', { name: 'ลองใหม่' });
    answers['/api/public/visit-slots'] = slotsNow;
    await userEvent.click(again);
    expect(await screen.findByLabelText('ชื่อ-นามสกุล')).toHaveValue('สมหญิง ใจดี');
  });
});
