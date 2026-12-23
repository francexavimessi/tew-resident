import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ADMIN_SECTIONS } from '@/lib/admin-pages';

import { AdminMenuButton, AdminNav } from './AdminNav';

const at = vi.hoisted(() => ({ path: '/admin' }));
vi.mock('next/navigation', () => ({ usePathname: () => at.path }));

beforeEach(() => {
  at.path = '/admin';
});

describe('AdminNav', () => {
  it('links only to pages that exist, and lists the others as coming later', () => {
    render(<AdminNav />);
    const ready = ADMIN_SECTIONS.filter(({ isReady }) => isReady);
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([
      ...ready.map(({ href }) => href),
      '/',
    ]);
    const later = screen.getByRole('list', { name: 'เร็ว ๆ นี้' });
    expect(
      within(later)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(ADMIN_SECTIONS.filter(({ isReady }) => !isReady).map(({ label }) => label));
  });

  it.each([
    ['/admin', 'ภาพรวม'],
    ['/admin/rooms', 'ห้อง'],
    ['/admin/rooms/archived', 'ห้อง'],
  ])('at %s marks %s only', (path, label) => {
    at.path = path;
    render(<AdminNav />);
    const current = screen.getAllByRole('link').filter((link) => link.hasAttribute('aria-current'));
    expect(current.map((link) => link.textContent)).toEqual([label]);
  });
});

describe('the menu on a phone', () => {
  it('opens by keyboard, closes with Escape and gives the focus back', async () => {
    const user = userEvent.setup();
    render(<AdminMenuButton />);
    await user.tab();
    await user.keyboard('{Enter}');
    const menu = screen.getByRole('dialog', { name: 'เมนูหลังบ้าน' });
    expect(within(menu).getByRole('link', { name: 'ห้อง' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'เมนู' })).toHaveFocus();
  });

  it('closes when another page has opened', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AdminMenuButton />);
    await user.click(screen.getByRole('button', { name: 'เมนู' }));
    at.path = '/admin/rooms';
    rerender(<AdminMenuButton />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
