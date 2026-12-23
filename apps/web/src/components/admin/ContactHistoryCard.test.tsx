import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { BOOKER, makeStanding } from '@/test/admin-booking-fixtures';
import { uuid } from '@/test/admin-fixtures';

import { ContactHistoryCard } from './ContactHistoryCard';

const standing = makeStanding({
  history: {
    email: { bookings: 5, cancelledByBooker: 2, expired: 1, rejected: 0, noShows: 0 },
    phone: { bookings: 7, cancelledByBooker: 3, expired: 1, rejected: 1, noShows: 4 },
  },
  blocks: {
    email: null,
    phone: { id: uuid(801), reason: 'ไม่มาตามนัด 4 ครั้ง', createdAt: '2026-12-20T03:00:00.000Z' },
  },
});

function show(now = standing) {
  const onBlock = vi.fn();
  const onUnblock = vi.fn();
  render(
    <ContactHistoryCard contact={BOOKER} standing={now} onBlock={onBlock} onUnblock={onUnblock} />,
  );
  return { onBlock, onUnblock };
}
const cells = (name: string) =>
  within(screen.getByRole('row', { name: new RegExp(`^${name}`) }))
    .getAllByRole('cell')
    .map((cell) => cell.textContent);

describe('ContactHistoryCard (AC-53)', () => {
  it('counts for the email and for the phone, each apart', () => {
    show();
    expect(cells('จองทั้งหมด')).toEqual(['5', '7']);
    expect(cells('ยกเลิกเอง')).toEqual(['2', '3']);
    expect(cells('หมดเวลากันห้อง')).toEqual(['1', '1']);
    expect(cells('ถูกปฏิเสธ')).toEqual(['0', '1']);
    expect(cells('ไม่มาตามนัด')).toEqual(['0', '4']);
  });

  it('says in words, with an icon, which of them is blocked and why', () => {
    show();
    const phone = screen.getByRole('group', { name: `เบอร์โทร ${BOOKER.phone}` });
    const badge = within(phone).getByText('ถูกบล็อก');
    expect(badge.querySelector('svg')).not.toBeNull();
    expect(phone).toHaveTextContent('ไม่มาตามนัด 4 ครั้ง');
    expect(phone).toHaveTextContent('20 ธ.ค. 2569');
    const email = screen.getByRole('group', { name: `อีเมล ${BOOKER.email}` });
    expect(within(email).queryByText('ถูกบล็อก')).toBeNull();
  });

  it('offers to block what is free, and to unblock what is blocked', async () => {
    const { onBlock, onUnblock } = show();
    await userEvent.click(screen.getByRole('button', { name: 'บล็อกอีเมลนี้' }));
    expect(onBlock).toHaveBeenCalledWith({ kind: 'EMAIL', value: BOOKER.email });
    await userEvent.click(screen.getByRole('button', { name: 'ปลดบล็อกเบอร์โทรนี้' }));
    expect(onUnblock).toHaveBeenCalledWith({ id: uuid(801), kind: 'PHONE', value: BOOKER.phone });
    expect(screen.queryByRole('button', { name: 'บล็อกเบอร์โทรนี้' })).toBeNull();
  });
});
