import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BOOKER } from '@/test/admin-booking-fixtures';
import { uuid } from '@/test/admin-fixtures';
import { makeAdminVisit, makeAdminVisitItem, VISIT_ID } from '@/test/admin-visit-fixtures';
import { refresh } from '@/test/fake-navigation';

import { VisitAgenda, type VisitAgendaProps } from './VisitAgenda';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn<(m: string) => Promise<unknown>>() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

const visits = [
  makeAdminVisitItem(),
  makeAdminVisitItem({
    id: uuid(1002),
    status: 'CONFIRMED',
    startsAt: '2026-12-25T04:00:00.000Z',
    endsAt: '2026-12-25T04:30:00.000Z',
    contact: { ...BOOKER, name: 'สมชาย ทดสอบ' },
    scheduleIssue: 'CLOSED_DAY',
  }),
  // 00:30 on Saturday in Bangkok, still Friday in UTC.
  makeAdminVisitItem({
    id: uuid(1003),
    status: 'NO_SHOW',
    startsAt: '2026-12-25T17:30:00.000Z',
    endsAt: '2026-12-25T18:00:00.000Z',
  }),
];
const show = (props: Partial<VisitAgendaProps> = {}) =>
  render(
    <VisitAgenda
      visits={visits}
      at={{ day: '2026-12-25', view: 'week' }}
      today="2026-12-24"
      {...props}
    />,
  );
const rows = (name: RegExp) => within(screen.getByRole('list', { name })).getAllByRole('listitem');

beforeEach(() => {
  window.history.replaceState(null, '', '/admin/visits?date=2026-12-25&view=week');
  refresh.mockReset();
  apiRequest.mockReset().mockResolvedValue(makeAdminVisit());
});

describe('VisitAgenda', () => {
  it('puts the viewings under their day in Bangkok, by time', () => {
    show();
    expect(screen.getAllByRole('heading', { level: 3 }).map((day) => day.textContent)).toEqual([
      expect.stringContaining('วันจันทร์ 21 ธ.ค.'),
      expect.stringContaining('วันอังคาร 22 ธ.ค.'),
      expect.stringContaining('วันพุธ 23 ธ.ค.'),
      expect.stringMatching(/วันพฤหัสบดี 24 ธ\.ค\..*วันนี้/),
      expect.stringContaining('วันศุกร์ 25 ธ.ค.'),
      expect.stringContaining('วันเสาร์ 26 ธ.ค.'),
      expect.stringContaining('วันอาทิตย์ 27 ธ.ค.'),
    ]);
    const friday = rows(/วันศุกร์ 25/);
    expect(friday).toHaveLength(2);
    expect(friday[0]).toHaveTextContent('10:00–10:30 น.');
    expect(friday[1]).toHaveTextContent('11:00–11:30 น.');
    expect(rows(/วันเสาร์ 26/)[0]).toHaveTextContent('00:30–01:00 น.');
  });

  it('says the status in words with an icon, the rooms and what is wrong (AC-6)', () => {
    show();
    const [first, second] = rows(/วันศุกร์ 25/);
    expect(first).toHaveTextContent(BOOKER.name);
    expect(first).toHaveTextContent('301, 302');
    const badge = within(first!).getByText('รอหอพักยืนยัน');
    expect(badge.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(first).not.toHaveTextContent('วันหยุด');
    expect(second).toHaveTextContent('ยืนยันนัดแล้ว');
    expect(second).toHaveTextContent('ตรงกับวันหยุด');
    expect(rows(/วันเสาร์ 26/)[0]).toHaveTextContent('ไม่ได้มาตามนัด');
  });

  it('shows text of a visitor as text', () => {
    const name = '<img src=x onerror=alert(1)>';
    const { container } = show({
      visits: [makeAdminVisitItem({ contact: { ...BOOKER, name } })],
    });
    expect(container).toHaveTextContent(name);
    expect(container.querySelector('img')).toBeNull();
  });

  it('goes to the weeks around it, to today and to one day, and keeps the status', () => {
    show({ at: { day: '2026-12-31', view: 'week', status: 'REQUESTED' } });
    const to = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(to('สัปดาห์ก่อนหน้า')).toBe('/admin/visits?view=week&status=REQUESTED');
    expect(to('สัปดาห์ถัดไป')).toBe('/admin/visits?date=2027-01-07&view=week&status=REQUESTED');
    expect(to('สัปดาห์นี้')).toBe('/admin/visits?view=week&status=REQUESTED');
    expect(to('รายวัน')).toBe('/admin/visits?date=2026-12-31&status=REQUESTED');
    expect(screen.getByRole('link', { name: 'รายสัปดาห์' })).toHaveAttribute('aria-current', 'page');
    const tabs = screen.getByRole('navigation', { name: 'สถานะนัด' });
    expect(within(tabs).getAllByRole('link')).toHaveLength(6);
    expect(within(tabs).getByRole('link', { current: 'page' })).toHaveTextContent('รอหอพักยืนยัน');
    expect(within(tabs).getByRole('link', { name: 'ยกเลิก' })).toHaveAttribute(
      'href',
      '/admin/visits?date=2026-12-31&view=week&status=CANCELLED',
    );
  });

  it('goes to a day that is typed, in the same view', () => {
    show({ at: { day: '2026-12-31', view: 'week', status: 'REQUESTED' } });
    const field = screen.getByLabelText<HTMLInputElement>('ไปวันที่');
    expect(field).toHaveValue('2026-12-31');
    expect(Object.fromEntries(new FormData(field.form!))).toEqual({
      date: '2026-12-31',
      view: 'week',
      status: 'REQUESTED',
    });
  });

  it('says that a day has nothing, and leads to its week', () => {
    show({ visits: [], at: { day: '2026-12-24', view: 'day' } });
    expect(screen.getByText('ไม่มีนัดดูห้องวันนี้')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ดูทั้งสัปดาห์' })).toHaveAttribute(
      'href',
      '/admin/visits?view=week',
    );
  });

  it('opens a viewing in the address, and closing keeps the day and the view', async () => {
    show();
    const row = screen.getByRole('button', { name: /10:00–10:30/ });
    await userEvent.click(row);
    expect(window.location.search).toBe(`?date=2026-12-25&view=week&id=${VISIT_ID}`);
    expect(await screen.findByRole('dialog', { name: /^นัดดูห้อง/ })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(window.location.search).toBe('?date=2026-12-25&view=week');
    expect(row).toHaveFocus();
  });

  it('opens the viewing of a link from the bell, also when it is on another day', async () => {
    window.history.replaceState(null, '', `/admin/visits?id=${VISIT_ID}`);
    show({ visits: [], at: { day: '2026-12-24', view: 'day' } });
    expect(
      await screen.findByRole('dialog', { name: 'นัดดูห้อง 25 ธ.ค. 10:00 น.' }),
    ).toBeInTheDocument();
  });

  it.each(['../blocklist', 'x', `${VISIT_ID}/confirm`])('asks nothing for the id %s', (id) => {
    window.history.replaceState(null, '', `/admin/visits?id=${encodeURIComponent(id)}`);
    show();
    expect(apiRequest).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('after a confirmation closes, says so and reads the agenda again', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: /10:00–10:30/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'ยืนยันนัด' }));
    apiRequest.mockImplementation((method) =>
      Promise.resolve(makeAdminVisit(method === 'POST' ? { status: 'CONFIRMED' } : {})),
    );
    await userEvent.click(screen.getByRole('button', { name: 'ยืนยันนัดนี้' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(/ยืนยันนัดวันศุกร์ 25 ธ\.ค\. 10:00 น\. แล้ว/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });
});
