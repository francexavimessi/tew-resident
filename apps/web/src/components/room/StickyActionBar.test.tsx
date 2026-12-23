import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { StickyActionBar } from './StickyActionBar';

const contacts = {
  phone: '020000000',
  lineUrl: 'https://line.me/R/ti/p/%40example-dorm',
  visitsEnabled: true,
};

describe('StickyActionBar', () => {
  it('offers booking (orange), a call and LINE for an available room', () => {
    render(<StickyActionBar roomNumber="301" status="AVAILABLE" {...contacts} />);
    const book = screen.getByRole('link', { name: 'จองห้องนี้' });
    expect(book).toHaveAttribute('href', '/rooms/301/book');
    expect(book).toHaveClass('bg-cta');
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toHaveAttribute(
      'href',
      'tel:020000000',
    );
    const line = screen.getByRole('link', { name: /^LINE/ });
    expect(line).toHaveAttribute('href', 'https://line.me/R/ti/p/%40example-dorm');
    expect(line).toHaveAttribute('target', '_blank');
    expect(line).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it.each(['RESERVED', 'OCCUPIED', 'MAINTENANCE'] as const)(
    'has no booking button for a %s room, and points to the free rooms instead',
    (status) => {
      render(<StickyActionBar roomNumber="302" status={status} {...contacts} />);
      expect(screen.queryByRole('link', { name: 'จองห้องนี้' })).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'นัดดูห้อง' })).not.toBeInTheDocument();
      const other = screen.getByRole('link', { name: 'ดูห้องว่างอื่น' });
      expect(other).toHaveAttribute('href', '/rooms?available=1');
      expect(other).not.toHaveClass('bg-cta');
      expect(screen.getByRole('link', { name: 'โทร 020000000' })).toBeInTheDocument();
    },
  );

  it('offers a viewing beside the booking while the dorm takes them (AC-57)', () => {
    const { rerender } = render(
      <StickyActionBar roomNumber="301" status="AVAILABLE" {...contacts} />,
    );
    const visit = screen.getByRole('link', { name: 'นัดดูห้อง' });
    expect(visit).toHaveAttribute('href', '/visit?room=301');
    expect(visit).not.toHaveClass('bg-cta');
    rerender(
      <StickyActionBar roomNumber="301" status="AVAILABLE" {...contacts} visitsEnabled={false} />,
    );
    expect(screen.queryByRole('link', { name: 'นัดดูห้อง' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'จองห้องนี้' })).toBeInTheDocument();
  });

  it('leaves out a call or LINE the dorm has not set', () => {
    render(
      <StickyActionBar
        roomNumber="301"
        status="AVAILABLE"
        phone={null}
        lineUrl={null}
        visitsEnabled
      />,
    );
    expect(screen.queryByRole('link', { name: /โทร/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /LINE/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'จองห้องนี้' })).toBeInTheDocument();
  });

  it('is fixed to the bottom on phones only, above the safe area', () => {
    render(<StickyActionBar roomNumber="301" status="AVAILABLE" {...contacts} />);
    const bar = screen.getByRole('group', { name: 'จองและติดต่อ' });
    expect(bar).toHaveClass('fixed', 'bottom-0', 'lg:hidden');
    expect(bar.className).toContain('env(safe-area-inset-bottom)');
    // globals.css pads <body> while this marker is on the page, so the footer is not covered.
    expect(bar).toHaveAttribute('data-sticky-action-bar');
  });
});
