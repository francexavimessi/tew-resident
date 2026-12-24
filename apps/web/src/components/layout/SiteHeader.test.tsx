import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { SiteHeader } from './SiteHeader';

describe('SiteHeader', () => {
  it('links the dorm name home and shows the logo from the site profile', () => {
    render(<SiteHeader dormName="หอพักเทวา" logo={{ src: '/media/logo1', alt: 'โลโก้หอพักเทวา' }} />);

    const home = screen.getByRole('link', { name: 'หอพักเทวา' });
    expect(home).toHaveAttribute('href', '/');
    // The name is next to the logo, so the logo is decorative inside the link.
    const logo = home.querySelector('img');
    expect(logo).toHaveAttribute('alt', '');
    expect(logo?.getAttribute('src')).toMatch(/^\/media\/logo1\/w\d+$/);
  });

  it('shows the first letter of the name when there is no logo', () => {
    render(<SiteHeader dormName="Tew Resident" logo={null} />);
    const home = screen.getByRole('link', { name: 'Tew Resident' });
    expect(home.querySelector('img')).toBeNull();
    expect(home).toHaveTextContent(/^TTew Resident$/);
  });

  it('is a banner with a link to the available rooms', () => {
    render(<SiteHeader dormName="หอพักเทวา" />);
    expect(screen.getByRole('banner')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ห้องว่าง' })).toHaveAttribute('href', '/rooms');
  });

  it('leads a guest back to their bookings (AC-12)', () => {
    render(<SiteHeader dormName="หอพักเทวา" />);
    expect(screen.getByRole('link', { name: 'การจองของฉัน' })).toHaveAttribute(
      'href',
      '/my/bookings',
    );
  });

  it('has the links behind one button on a phone', async () => {
    const user = userEvent.setup();
    render(<SiteHeader dormName="หอพักเทวา" />);
    const button = screen.getByRole('button', { name: 'เมนู' });
    const list = document.getElementById(button.getAttribute('aria-controls') ?? '');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(list).toHaveClass('max-sm:hidden');
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    expect(list).not.toHaveClass('max-sm:hidden');
    await user.keyboard('{Escape}');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();
  });
});
