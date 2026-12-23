import { render } from '@testing-library/react';
import { ROOM_STATUSES, type RoomStatus } from '@tew-resident/shared/room-status';
import { describe, expect, it } from 'vitest';

import { RoomStatusBadge } from './RoomStatusBadge';

const EXPECTED: Record<RoomStatus, { text: string; icon: string }> = {
  AVAILABLE: { text: 'ว่าง', icon: 'lucide-circle-check' },
  RESERVED: { text: 'ติดจอง', icon: 'lucide-clock' },
  OCCUPIED: { text: 'ไม่ว่าง', icon: 'lucide-circle-x' },
  MAINTENANCE: { text: 'ปิดปรับปรุง', icon: 'lucide-wrench' },
};

function renderBadge(status: RoomStatus, variant?: 'pill' | 'plain') {
  const { container } = render(<RoomStatusBadge status={status} variant={variant} />);
  const badge = container.firstElementChild as HTMLElement;
  return { badge, icon: badge.querySelector('svg') };
}

describe('RoomStatusBadge', () => {
  it.each(ROOM_STATUSES)('%s shows its icon and its Thai word, not just a colour', (status) => {
    const { badge, icon } = renderBadge(status);
    expect(badge).toHaveTextContent(new RegExp(`^${EXPECTED[status].text}$`));
    expect(badge).toBeVisible();
    expect(icon).toHaveClass(EXPECTED[status].icon);
    expect(badge).toHaveAttribute('data-status', status);
  });

  it.each(ROOM_STATUSES)('%s hides its icon from screen readers, which read the word', (status) => {
    const { icon } = renderBadge(status);
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });

  it('uses a different icon for each status', () => {
    const icons = ROOM_STATUSES.map((s) => renderBadge(s).icon?.getAttribute('class'));
    expect(new Set(icons).size).toBe(ROOM_STATUSES.length);
  });

  it.each(ROOM_STATUSES)('%s keeps the icon and word in the plain variant', (status) => {
    const { badge, icon } = renderBadge(status, 'plain');
    expect(badge).toHaveTextContent(EXPECTED[status].text);
    expect(icon).toHaveClass(EXPECTED[status].icon);
  });
});
