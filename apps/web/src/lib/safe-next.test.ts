import { describe, expect, it } from 'vitest';

import { changePasswordHref, loginHref, safeNext } from './safe-next';

describe('safeNext', () => {
  it.each([
    '/resident',
    '/admin/rooms',
    '/admin/bookings?status=PENDING&id=1',
    '/my/account#phone',
    '/rooms/A101',
  ])('keeps the internal path %s', (path) => {
    expect(safeNext(path)).toBe(path);
  });

  it.each([
    ['another site', 'https://evil.com'],
    ['another site, in capitals', 'HTTPS://evil.com/x'],
    ['a protocol-relative URL', '//evil.com'],
    ['three slashes', '///evil.com'],
    ['a backslash, which browsers read as a slash', '/\\evil.com'],
    ['a backslash further on', '/x\\..\\\\evil.com'],
    ['a tab, which browsers drop', '/\t/evil.com'],
    ['a line break', '/\n/evil.com'],
    ['a leading space', ' //evil.com'],
    ['a dot segment that leaves two slashes', '/.//evil.com'],
    ['a parent segment that leaves two slashes', '/x/..//evil.com'],
    ['an encoded slash', '/%2Fevil.com'],
    ['an encoded slash, small letters', '/%2f%2fevil.com'],
    ['an encoded backslash', '/%5Cevil.com'],
    ['a doubly encoded slash', '/%252Fevil.com'],
    ['an encoded line break', '/x%0d%0aSet-Cookie:a=b'],
    ['a broken escape', '/%E0%A4%A'],
    ['a script', 'javascript:alert(1)'],
    ['data', 'data:text/html,x'],
    ['a path without its slash', 'resident'],
    ['nothing', ''],
    ['no value', undefined],
    ['a repeated parameter', ['/resident', '//evil.com']],
    ['an endless text', `/${'a'.repeat(3000)}`],
  ])('replaces %s with /', (_what, value) => {
    expect(safeNext(value)).toBe('/');
  });

  it.each([
    '/login',
    '/login/',
    '/login?next=/login',
    '/%6Cogin',
    '/x/../login',
    '/forgot-password',
    '/reset-password',
    '/set-password#token=x',
  ])('never leads back to the login pages: %s', (path) => {
    expect(safeNext(path)).toBe('/');
  });

  it.each(['/api/auth/me', '/media/logo/w480', '/api'])('is a page, not %s', (path) => {
    expect(safeNext(path)).toBe('/');
  });

  it('does not mistake other pages for the login pages', () => {
    expect(safeNext('/login-help')).toBe('/login-help');
  });

  it('uses the fallback it is given', () => {
    expect(safeNext('//evil.com', '/resident')).toBe('/resident');
  });
});

describe('loginHref and changePasswordHref', () => {
  it('carry the page to come back to, readable in the address bar', () => {
    expect(loginHref('/my/account')).toBe('/login?next=/my/account');
    expect(changePasswordHref('/resident')).toBe('/change-password?next=/resident');
  });

  it('encode a query, so it stays part of `next`', () => {
    const href = loginHref('/admin/bookings?status=PENDING&id=1#a');
    expect(new URL(href, 'http://x').searchParams.get('next')).toBe(
      '/admin/bookings?status=PENDING&id=1#a',
    );
  });

  it('leave out a page that is not safe, or that would loop', () => {
    expect(loginHref('//evil.com')).toBe('/login');
    expect(loginHref('/login?next=/login')).toBe('/login');
    expect(loginHref(null)).toBe('/login');
    expect(changePasswordHref('/change-password?next=/x')).toBe('/change-password');
  });

  it('let a visitor sign in to change their password', () => {
    expect(loginHref('/change-password')).toBe('/login?next=/change-password');
  });
});
