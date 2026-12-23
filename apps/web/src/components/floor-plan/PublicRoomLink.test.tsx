import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makeRoom } from '@/test/room-fixtures';

import { PublicRoomLink } from './PublicRoomLink';

describe('PublicRoomLink', () => {
  it('links to the room page', () => {
    render(<PublicRoomLink room={makeRoom({ number: '301' })} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/rooms/301');
  });

  it('has a full accessible name with the status as a word', () => {
    render(
      <PublicRoomLink room={makeRoom({ number: '301', typeName: 'แอร์', rentSatang: 450_000 })} />,
    );
    expect(screen.getByRole('link')).toHaveAccessibleName('ห้อง 301 ว่าง แอร์ 4,500 บาทต่อเดือน');
  });

  it('is named by its visible text in the same order, plus hidden words (WCAG 2.5.3)', () => {
    // "label in name" (axe label-content-name-mismatch): the words a sighted voice-control user
    // reads on the tile must be found, in order, in its name; an aria-label that rewords them fails.
    render(<PublicRoomLink room={makeRoom({ number: '301', typeName: 'แอร์' })} />);
    const link = screen.getByRole('link');
    expect(link).not.toHaveAttribute('aria-label');
    const shown = link.cloneNode(true) as HTMLElement;
    shown.querySelectorAll('.sr-only').forEach((el) => el.remove());
    const visible = shown.textContent.replace(/\s+/g, ' ').trim();
    expect(visible).toBe('301 ว่าง แอร์ 4,500 บาท');
    expect(link).toHaveAccessibleName(new RegExp(visible));
  });

  it.each([
    ['RESERVED', 'ติดจอง'],
    ['OCCUPIED', 'ไม่ว่าง'],
    ['MAINTENANCE', 'ปิดปรับปรุง'],
  ] as const)('still links a %s room, named with the word "%s"', (status, word) => {
    render(<PublicRoomLink room={makeRoom({ number: '502', status })} />);
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', '/rooms/502');
    expect(link).toHaveAccessibleName(new RegExp(`^ห้อง 502 ${word} `));
  });

  it('shows number, type, price and the status icon and word', () => {
    render(
      <PublicRoomLink
        room={makeRoom({ number: '301', typeName: 'แอร์ สตูดิโอ', status: 'RESERVED' })}
      />,
    );
    const link = screen.getByRole('link');
    expect(link).toHaveTextContent('301');
    expect(link).toHaveTextContent('แอร์ สตูดิโอ');
    expect(link).toHaveTextContent('4,500 บาท');
    expect(link).toHaveTextContent('ติดจอง');
    expect(link.querySelector('svg.lucide-clock')).toHaveAttribute('aria-hidden', 'true');
  });

  it('cuts a long type name to one line instead of widening the tile', () => {
    render(<PublicRoomLink room={makeRoom({ typeName: 'แอร์ สตูดิโอ ห้องมุม วิวสวน' })} />);
    expect(screen.getByText('แอร์ สตูดิโอ ห้องมุม วิวสวน')).toHaveClass('truncate');
  });

  it('encodes room numbers in the URL', () => {
    render(<PublicRoomLink room={makeRoom({ number: 'A-01' })} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/rooms/A-01');
  });

  it('has a one-line row layout for the photo view, named by its visible text (WCAG 2.5.3)', () => {
    render(<PublicRoomLink room={makeRoom({ number: '502', status: 'OCCUPIED' })} layout="row" />);
    const link = screen.getByRole('link');
    // Every word of the row is visible, so the text is the name; an aria-label that differs
    // from it fails "label in name" (axe label-content-name-mismatch).
    expect(link).not.toHaveAttribute('aria-label');
    expect(link).toHaveAccessibleName('ห้อง 502 แอร์ 4,500 บาท/เดือน ไม่ว่าง');
    expect(link).toHaveTextContent('ห้อง 502');
    expect(link).toHaveTextContent('ไม่ว่าง');
  });
});
