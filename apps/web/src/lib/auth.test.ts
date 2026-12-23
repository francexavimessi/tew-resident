import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeMe } from '@/test/account-fixtures';

const incoming = vi.hoisted(() => ({ headers: new Headers(), cookies: new Map<string, string>() }));
const apiGet = vi.hoisted(() => vi.fn());

vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(incoming.headers),
  cookies: () => Promise.resolve({ has: (name: string) => incoming.cookies.has(name) }),
}));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
  forbidden: () => {
    throw new Error('FORBIDDEN');
  },
}));
vi.mock('@/lib/api/server', () => ({ apiGet }));

const { getCurrentUser, requireAuth, requireCurrentResident, requirePageRole, requireSession } =
  await import('./auth');

const admin = makeMe({ role: 'ADMIN', isCurrentResident: false, residence: null });
const former = makeMe({ isCurrentResident: false, residence: null });
const unauthenticated = new ApiError(401, 'UNAUTHENTICATED', 'กรุณาเข้าสู่ระบบ');

beforeEach(() => {
  incoming.cookies = new Map([['tr_session', 'token']]);
  incoming.headers = new Headers({ 'x-tr-path': '/admin/rooms?floor=3' });
  apiGet.mockReset().mockResolvedValue(makeMe());
});

describe('getCurrentUser', () => {
  it('asks the API who it is, with the account session', async () => {
    await expect(getCurrentUser()).resolves.toEqual(makeMe());
    expect(apiGet).toHaveBeenCalledWith('/api/auth/me', expect.anything(), { session: 'account' });
  });

  it('is nobody without a cookie, and does not ask the API', async () => {
    incoming.cookies.clear();
    await expect(getCurrentUser()).resolves.toBeNull();
    expect(apiGet).not.toHaveBeenCalled();
  });

  it('is nobody when the cookie has outlived its session', async () => {
    apiGet.mockRejectedValue(unauthenticated);
    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it('fails when the API does, rather than call the visitor signed out', async () => {
    apiGet.mockRejectedValue(new ApiError(500, 'INTERNAL', 'x'));
    await expect(getCurrentUser()).rejects.toThrow('x');
  });
});

describe('requireAuth', () => {
  it('returns the person', async () => {
    await expect(requireAuth()).resolves.toEqual(makeMe());
  });

  it('sends a visitor to the login page and keeps the page they wanted', async () => {
    apiGet.mockRejectedValue(unauthenticated);
    await expect(requireAuth()).rejects.toThrow('REDIRECT /login?next=/admin/rooms%3Ffloor%3D3');
  });

  it('works without the header of proxy.ts, and does not trust it', async () => {
    apiGet.mockRejectedValue(unauthenticated);
    incoming.headers = new Headers();
    await expect(requireAuth()).rejects.toThrow('REDIRECT /login');
    incoming.headers = new Headers({ 'x-tr-path': '//evil.com' });
    await expect(requireAuth()).rejects.toThrow(/^REDIRECT \/login$/);
  });

  it('makes them change a temporary password first, and keeps the page too', async () => {
    apiGet.mockResolvedValue(makeMe({ mustChangePassword: true }));
    await expect(requireAuth()).rejects.toThrow(
      'REDIRECT /change-password?next=/admin/rooms%3Ffloor%3D3',
    );
  });
});

describe('requireSession (for /change-password)', () => {
  it('lets in someone who must change their password', async () => {
    const me = makeMe({ mustChangePassword: true });
    apiGet.mockResolvedValue(me);
    await expect(requireSession()).resolves.toEqual(me);
  });
});

describe('requirePageRole', () => {
  it('lets in the role and answers 403 to another', async () => {
    await expect(requirePageRole(['ADMIN'])).rejects.toThrow('FORBIDDEN');
    apiGet.mockResolvedValue(admin);
    await expect(requirePageRole(['ADMIN'])).resolves.toEqual(admin);
  });

  it('asks a visitor to sign in before anything else', async () => {
    apiGet.mockRejectedValue(unauthenticated);
    await expect(requirePageRole(['ADMIN'])).rejects.toThrow('REDIRECT /login');
  });
});

describe('requireCurrentResident', () => {
  it('returns the person with their room', async () => {
    await expect(requireCurrentResident()).resolves.toMatchObject({
      residence: { roomNumber: '301' },
    });
  });

  it('is 403 for an admin and for a former resident (AC-8, AC-16)', async () => {
    apiGet.mockResolvedValue(admin);
    await expect(requireCurrentResident()).rejects.toThrow('FORBIDDEN');
    apiGet.mockResolvedValue(former);
    await expect(requireCurrentResident()).rejects.toThrow('FORBIDDEN');
  });
});
