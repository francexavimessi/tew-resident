import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readPending, savePending } from '@/lib/pending-request';
import { CONTACT, REQUEST_ID } from '@/test/booker-fixtures';
import { fakeTurnstile, TEST_SITE_KEY } from '@/test/fake-turnstile';
import { makeOptions } from '@/test/visit-fixtures';

import { VisitFlow } from './VisitFlow';

const mocks = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: mocks.apiRequest }));

const waiting = () =>
  savePending('visit', {
    verificationId: REQUEST_ID,
    maskedEmail: 'so***@example.com',
    codeSentAt: Date.now(),
    subject: '',
  });
const setup = (props: Partial<ComponentProps<typeof VisitFlow>> = {}) =>
  render(
    <VisitFlow
      options={makeOptions()}
      isEnabled
      siteKey={TEST_SITE_KEY}
      contact={CONTACT}
      {...props}
    />,
  );
const step = () => screen.queryByRole('heading', { name: 'กรอกรหัสจากอีเมล' });
const name = () => screen.getByLabelText<HTMLInputElement>('ชื่อ-นามสกุล');

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  fakeTurnstile();
  mocks.apiRequest.mockReset().mockResolvedValue({ status: 'PENDING' });
});
afterEach(() => {
  delete window.turnstile;
});

describe('VisitFlow', () => {
  it('begins with the form, without an account', () => {
    const { container } = setup();
    expect(name()).toBeVisible();
    expect(container).toHaveTextContent('ขั้นที่ 1 จาก 3');
    expect(container).toHaveTextContent('ไม่ต้องสมัครสมาชิก');
  });

  it('is at the step of the code again after LINE closed the page, whatever is on offer now', () => {
    waiting();
    sessionStorage.clear();
    const { container } = setup({ isEnabled: false, options: makeOptions({ slots: [] }) });
    expect(step()).toBeVisible();
    expect(container).toHaveTextContent('ขั้นที่ 2 จาก 3');
  });

  it('goes back to the form as it was, to correct the email', () => {
    waiting();
    setup();
    expect(name()).not.toBeVisible();
    fireEvent.change(name(), { target: { value: 'สมหญิง ใจดี' } });
    fireEvent.click(screen.getByRole('button', { name: 'แก้ไขอีเมลหรือข้อมูล' }));
    expect(name()).toBeVisible();
    expect(name()).toHaveValue('สมหญิง ใจดี');
    expect(readPending('visit')).toBeNull();
  });

  it('keeps nothing once the viewing is requested', async () => {
    waiting();
    setup();
    fireEvent.change(name(), { target: { value: 'สมหญิง ใจดี' } });
    mocks.apiRequest.mockImplementation((_: string, path: string) =>
      Promise.resolve(
        path.endsWith('/confirm') ? { outcome: 'VISIT_CREATED' } : { bookings: [], visits: [] },
      ),
    );
    fireEvent.input(screen.getByRole('textbox', { name: /รหัส/ }), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'ยืนยันอีเมล' }));
    expect(await screen.findByRole('heading', { name: 'ส่งคำขอนัดดูห้องแล้ว' })).toBeVisible();
    expect(sessionStorage).toHaveLength(0);
    expect(localStorage).toHaveLength(0);
  });

  it.each([
    ['VISIT_CREATED', 'ส่งคำขอนัดดูห้องแล้ว', /นัดดูห้องไม่ล็อกห้อง/],
    ['SLOT_FULL', 'ยืนยันอีเมลแล้ว แต่รอบที่เลือกไม่ว่าง', /หน้าที่กดลิงก์/],
    ['ROOM_NOT_AVAILABLE', 'ยืนยันอีเมลแล้ว แต่ห้องที่เลือกไม่ว่าง', /หน้าที่กดลิงก์/],
    ['NOT_COMPLETED', 'ยืนยันอีเมลแล้ว แต่ยังไม่ได้นัด', /หน้าที่กดลิงก์/],
  ])('shows %s when the link was pressed on another device', async (outcome, title, text) => {
    vi.useFakeTimers();
    try {
      waiting();
      setup();
      mocks.apiRequest.mockResolvedValue({ status: 'VERIFIED', outcome });
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(screen.getByRole('heading', { name: title })).toBeVisible();
      expect(screen.getByText(text)).toBeVisible();
      expect(localStorage).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('can start again here after the slot was full for the link', async () => {
    vi.useFakeTimers();
    try {
      waiting();
      setup();
      fireEvent.change(name(), { target: { value: 'สมหญิง ใจดี' } });
      mocks.apiRequest.mockResolvedValue({ status: 'VERIFIED', outcome: 'SLOT_FULL' });
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      fireEvent.click(screen.getByRole('button', { name: 'เลือกใหม่ในหน้านี้' }));
      expect(name()).toHaveValue('สมหญิง ใจดี');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [{ isEnabled: false, options: makeOptions({ slots: [] }) }, 'ยังไม่เปิดรับนัดดูห้องทางเว็บ'],
    [{ options: makeOptions({ slots: [] }) }, 'ตอนนี้ไม่มีรอบนัดให้เลือก'],
    [{ options: makeOptions({ slots: [makeOptions().slots[1]!] }) }, 'ตอนนี้ไม่มีรอบนัดให้เลือก'],
    [{ options: makeOptions({ rooms: [] }) }, 'ตอนนี้ไม่มีห้องว่างให้นัดดู'],
  ])('gives the contacts of the dorm when nothing can be chosen', (props, title) => {
    setup(props);
    expect(screen.getByRole('heading', { name: title })).toBeVisible();
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toBeVisible();
    expect(screen.queryByLabelText('ชื่อ-นามสกุล')).not.toBeInTheDocument();
  });
});
