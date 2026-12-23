import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { BOOKER, makePage, makeTenancy, makeTenancyItem } from '@/test/admin-booking-fixtures';
import { uuid } from '@/test/admin-fixtures';
import { refresh } from '@/test/fake-navigation';

import { TenancyTable } from './TenancyTable';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn<(m: string) => Promise<unknown>>() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

const open = async () => {
  render(<TenancyTable list={makePage([makeTenancyItem()])} status="ACTIVE" />);
  await userEvent.click(screen.getByRole('button', { name: /^ห้อง 301/ }));
  await screen.findByRole('heading', { name: 'สัญญาเช่าห้อง 301' });
};

beforeEach(() => {
  window.history.replaceState(null, '', '/admin/residents');
  refresh.mockReset();
  apiRequest.mockReset().mockResolvedValue(makeTenancy());
});

describe('TenancyTable (AC-16)', () => {
  it('lists who lives where, and has a tab for who has left', () => {
    render(<TenancyTable list={makePage([makeTenancyItem()])} status="ACTIVE" />);
    const [item] = within(screen.getByRole('list', { name: 'ผู้อาศัย' })).getAllByRole('listitem');
    expect(item).toHaveTextContent(BOOKER.name);
    expect(item).toHaveTextContent(BOOKER.phone);
    expect(item).toHaveTextContent('1 พ.ย. 2569');
    expect(screen.getByRole('link', { name: 'ย้ายออกแล้ว' })).toHaveAttribute(
      'href',
      '/admin/residents?status=ENDED',
    );
  });

  it('shows the readings at the start, and the booking it came from', async () => {
    await open();
    expect(screen.getByRole('dialog')).toHaveTextContent('3,456');
    expect(screen.getByRole('link', { name: 'ดูการจอง' })).toHaveAttribute(
      'href',
      `/admin/bookings?id=${uuid(501)}`,
    );
  });

  it('checks out, says so and reads the list again', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'เช็กเอาต์' }));
    await userEvent.click(screen.getByRole('radio', { name: 'ว่าง' }));
    apiRequest.mockResolvedValue(makeTenancy({ status: 'ENDED', endDate: '2026-12-24' }));
    await userEvent.click(screen.getByRole('button', { name: 'เช็กเอาต์' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(/เช็กเอาต์ห้อง 301 แล้ว/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('shows the tenancy as it is when somebody else was first', async () => {
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'เช็กเอาต์' }));
    await userEvent.click(screen.getByRole('radio', { name: 'ว่าง' }));
    apiRequest.mockRejectedValueOnce(new ApiError(409, 'INVALID_TRANSITION', 'สัญญานี้สิ้นสุดไปแล้ว'));
    apiRequest.mockResolvedValue(
      makeTenancy({
        status: 'ENDED',
        endDate: '2026-12-24',
        endedBy: { id: uuid(902), fullName: 'แอดมินอีกคน' },
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'เช็กเอาต์' }));
    expect(await screen.findByText('สัญญานี้สิ้นสุดไปแล้ว')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('แอดมินอีกคน');
    expect(screen.queryByRole('button', { name: 'เช็กเอาต์' })).toBeNull();
  });
});
