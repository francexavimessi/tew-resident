import { existsSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { ADMIN_PAGES, ADMIN_SECTIONS, notificationPath } from './admin-pages';

const file = (href: string) => path.join(import.meta.dirname, '../app', href, 'page.tsx');

describe('ADMIN_SECTIONS and ADMIN_PAGES', () => {
  // A task that adds a page switches it on; one that is only planned is never linked to.
  it.each(ADMIN_PAGES.map((page) => [page.href, page] as const))(
    '%s is ready if, and only if, its page exists',
    (href, page) => {
      expect(page.isReady).toBe(existsSync(file(href)));
    },
  );

  it('has the whole menu of the plan', () => {
    expect(ADMIN_SECTIONS.map(({ href }) => href)).toEqual([
      '/admin',
      '/admin/rooms',
      '/admin/bookings',
      '/admin/visits',
      '/admin/residents',
      '/admin/blocklist',
      '/admin/meters',
      '/admin/bills',
      '/admin/maintenance',
      '/admin/announcements',
      '/admin/settings',
      '/admin/users',
    ]);
  });
});

describe('notificationPath', () => {
  it('follows a path to a page of this site', () => {
    expect(notificationPath('/admin/rooms?floor=3')).toBe('/admin/rooms?floor=3');
    expect(notificationPath('/rooms/301')).toBe('/rooms/301');
    expect(notificationPath('/admin/bookings?id=1')).toBe('/admin/bookings?id=1');
  });

  it.each([
    '//evil.example',
    'https://evil.example/admin',
    'javascript:alert(1)',
    '/\\evil',
    '/api/x',
  ])('never follows %s', (link) => {
    expect(notificationPath(link)).toBeNull();
  });

  it('does not lead to an admin page that is not there', () => {
    expect(notificationPath('/admin/bills?id=1')).toBeNull();
    expect(notificationPath('/admin/no-such-page')).toBeNull();
  });
});
