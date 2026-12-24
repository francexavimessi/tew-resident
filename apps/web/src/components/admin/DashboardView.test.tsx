import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { makeCounts, makeDashboard } from '@/test/admin-fixtures';
import { refresh } from '@/test/fake-navigation';

import { DashboardView } from './DashboardView';

vi.mock('next/navigation', () => import('@/test/fake-navigation'));

const card = (label: string) => screen.getByRole('group', { name: label });

describe('DashboardView (AC-25)', () => {
  it('shows the numbers of the API as they are, also where they do not add up', () => {
    render(<DashboardView dashboard={makeDashboard()} />);
    expect(card('ห้องทั้งหมด')).toHaveTextContent('10');
    expect(card('ว่าง')).toHaveTextContent('4');
    expect(card('ติดจอง')).toHaveTextContent('1');
    expect(card('ไม่ว่าง')).toHaveTextContent('3');
    expect(card('ปิดปรับปรุง')).toHaveTextContent('2');
    // Not 3 ÷ 10: it is not computed here.
    expect(card('อัตราการเข้าพัก')).toHaveTextContent('30.5%');
    expect(card('การจองรออนุมัติ')).toHaveTextContent('7');
  });

  it('has a table by floor, with headers', () => {
    render(<DashboardView dashboard={makeDashboard()} />);
    const table = screen.getByRole('table', { name: 'ห้องแต่ละชั้น' });
    const row = within(table).getByRole('row', { name: /^ชั้น 2/ });
    expect(
      within(row)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['6', '0', '0', '3', '0']);
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['ชั้น', 'ทั้งหมด', 'ว่าง', 'ติดจอง', 'ไม่ว่าง', 'ปิดปรับปรุง']);
  });

  it('links to the bookings that wait', () => {
    render(<DashboardView dashboard={makeDashboard()} />);
    expect(within(card('การจองรออนุมัติ')).getByRole('link')).toHaveAttribute(
      'href',
      '/admin/bookings?status=PENDING',
    );
  });

  it.each([
    ['no floors', [], /เริ่มจากเพิ่มชั้น/],
    ['no rooms', [{ id: 'x', number: 1, label: 'ชั้น 1', rooms: makeCounts({}, 0) }], /เพิ่มห้อง/],
  ])('with %s shows the first step instead of zeros', (_, floors, text) => {
    render(
      <DashboardView
        dashboard={makeDashboard({ rooms: makeCounts({}, 0), floors, pendingBookings: 0 })}
      />,
    );
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /ไปที่หน้าห้อง/ })).toHaveAttribute('href', '/admin/rooms');
    expect(screen.queryByRole('group')).toBeNull();
  });

  it.each([true, false])('is read again when the admin comes back (rooms: %s)', (hasRooms) => {
    refresh.mockReset();
    const { floors, ...dashboard } = makeDashboard();
    render(
      <DashboardView
        dashboard={
          hasRooms
            ? { ...dashboard, floors }
            : { ...dashboard, floors: [], rooms: { ...dashboard.rooms, total: 0 } }
        }
      />,
    );
    fireEvent(document, new Event('visibilitychange'));
    expect(refresh).toHaveBeenCalledOnce();
  });
});
