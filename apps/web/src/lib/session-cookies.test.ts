import { afterEach, describe, expect, it, vi } from 'vitest';

import { sessionCookieName } from './session-cookies';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('sessionCookieName', () => {
  it('is the __Host- cookie on an https site, never the plain one a sibling domain could plant', () => {
    vi.stubEnv('PUBLIC_SITE_URL', 'https://dorm.example.com');
    expect(sessionCookieName('account')).toBe('__Host-tr_session');
    expect(sessionCookieName('booker')).toBe('__Host-tr_booker');
  });

  it('is the plain cookie on http, which is this machine only', () => {
    vi.stubEnv('PUBLIC_SITE_URL', 'http://localhost:3000');
    expect(sessionCookieName('account')).toBe('tr_session');
    expect(sessionCookieName('booker')).toBe('tr_booker');
  });
});
