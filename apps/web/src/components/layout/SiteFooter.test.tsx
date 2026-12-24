import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { SiteFooter } from './SiteFooter';

describe('SiteFooter', () => {
  it('shows the dorm name, address, phone and LINE from the site profile', () => {
    render(
      <SiteFooter
        dormName="หอพักเทวา"
        address={'99/1 ถนนสุขุมวิท\nบางนา กรุงเทพฯ 10260'}
        phone="08-1234-5678"
        lineUrl="https://line.me/R/ti/p/@tewresident"
      />,
    );

    expect(screen.getByRole('contentinfo')).toHaveTextContent('หอพักเทวา');
    expect(screen.getByText(/99\/1 ถนนสุขุมวิท/)).toBeVisible();
    expect(screen.getByRole('link', { name: /08-1234-5678/ })).toHaveAttribute(
      'href',
      'tel:0812345678',
    );
    const line = screen.getByRole('link', { name: /LINE/ });
    expect(line).toHaveAttribute('href', 'https://line.me/R/ti/p/@tewresident');
    expect(line).toHaveAttribute('target', '_blank');
    expect(line).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('links the privacy notice', () => {
    render(<SiteFooter dormName="หอพักเทวา" />);
    expect(screen.getByRole('link', { name: 'ประกาศความเป็นส่วนตัว' })).toHaveAttribute(
      'href',
      '/privacy',
    );
  });

  it('links the bookings of a guest (AC-12)', () => {
    render(<SiteFooter dormName="หอพักเทวา" />);
    expect(screen.getByRole('link', { name: 'การจองของฉัน' })).toHaveAttribute(
      'href',
      '/my/bookings',
    );
  });

  it('has links that are high enough for a finger', () => {
    render(<SiteFooter dormName="หอพักเทวา" phone="021234567" lineUrl="https://line.me/x" />);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(4);
    for (const link of links) expect(link).toHaveClass('min-h-11');
  });

  it('leaves out contact details that are not set', () => {
    render(<SiteFooter dormName="หอพักเทวา" />);
    expect(screen.queryByRole('link', { name: /โทร|LINE/ })).not.toBeInTheDocument();
  });

  it('only links LINE over https', () => {
    render(<SiteFooter dormName="หอพักเทวา" lineUrl="javascript:alert(1)" />);
    expect(screen.queryByRole('link', { name: /LINE/ })).not.toBeInTheDocument();
  });
});
