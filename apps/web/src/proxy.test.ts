import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch as doesProxyMatch } from 'next/experimental/testing/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import nextConfig from '../next.config';
import { config, proxy } from './proxy';

const matches = (url: string) => doesProxyMatch({ config, nextConfig, url });

function visit(path: string, headers: Record<string, string> = {}) {
  return proxy(new NextRequest(new URL(path, 'http://localhost:3000'), { headers }));
}

beforeEach(() => {
  vi.stubEnv('PUBLIC_SITE_URL', 'http://localhost:3000');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('proxy', () => {
  it.each([
    '/admin',
    '/admin/rooms',
    '/resident',
    '/resident/bills',
    '/my/account',
    '/my/bills/1',
    '/change-password',
  ])('needs an account for %s', (path) => {
    expect(matches(path)).toBe(true);
    expect(visit(path).status).toBe(307);
  });

  it.each([
    '/',
    '/rooms',
    '/rooms/301/book',
    '/visit',
    '/verify',
    '/my/bookings',
    '/login',
    '/set-password',
    '/privacy',
    '/residents',
    '/no-such-page',
  ])('asks nobody to log in at %s, but gives it the security policy', (path) => {
    expect(matches(path)).toBe(true);
    const { status, headers } = visit(path, { 'x-tr-path': '/admin' });
    expect(status).toBe(200);
    expect(headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(headers.get('x-middleware-request-x-tr-path')).toBeNull();
  });

  it.each(['/_next/static/chunks/a.js', '/api/health', '/media/placeholder/w480', '/healthz'])(
    'leaves %s alone',
    (path) => {
      expect(matches(path)).toBe(false);
    },
  );

  it('gives Next the same policy as the browser, with a new nonce for every request', () => {
    const nonces = [1, 2].map(() => {
      const { headers } = visit('/rooms', {
        'content-security-policy': "script-src 'nonce-chosen'",
      });
      const policy = headers.get('content-security-policy') ?? '';
      expect(headers.get('x-middleware-request-content-security-policy')).toBe(policy);
      return /script-src 'self' 'nonce-([^']+)' /.exec(policy)?.[1];
    });
    expect(nonces[0]).toMatch(/^[A-Za-z0-9+/=]{24,}$/);
    expect(nonces[0]).not.toBe('chosen');
    expect(nonces[1]).not.toBe(nonces[0]);
  });

  it('sends a visitor without an account cookie to the login page, with the way back', () => {
    const response = visit('/admin/bookings?status=PENDING', { cookie: 'tr_booker=x' });
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('next')).toBe('/admin/bookings?status=PENDING');
  });

  it('shows the plain path in the address bar', () => {
    expect(visit('/my/account').headers.get('location')).toBe(
      'http://localhost:3000/login?next=/my/account',
    );
  });

  it('lets a request with the cookie through and tells the guards its path', () => {
    const response = visit('/resident?a=1', { cookie: 'tr_session=x', 'x-tr-path': '//evil.com' });
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('x-middleware-request-x-tr-path')).toBe('/resident?a=1');
  });

  it('counts only the __Host- cookie on an https site', () => {
    vi.stubEnv('PUBLIC_SITE_URL', 'https://dorm.example.com');
    expect(visit('/resident', { cookie: 'tr_session=x' }).status).toBe(307);
    expect(visit('/resident', { cookie: '__Host-tr_session=x' }).status).toBe(200);
  });
});
