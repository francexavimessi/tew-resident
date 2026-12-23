import { render, screen } from '@testing-library/react';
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
});
