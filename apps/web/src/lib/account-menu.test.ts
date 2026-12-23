import { describe, expect, it } from 'vitest';

import { makeMe } from '@/test/account-fixtures';

import { accountLinks, homePath } from './account-menu';

const former = makeMe({ isCurrentResident: false, residence: null });
const admin = makeMe({ role: 'ADMIN', isCurrentResident: false, residence: null });

describe('homePath', () => {
  it('is /resident for a current resident and /my/account for a former one', () => {
    expect(homePath(makeMe())).toBe('/resident');
    expect(homePath(former)).toBe('/my/account');
  });

  it('is a page that exists for an admin, until T27 builds /admin', () => {
    expect(homePath(admin)).toBe('/my/account');
  });
});

describe('accountLinks', () => {
  it('shows "my room" to a current resident only', () => {
    expect(accountLinks(makeMe()).map(({ href }) => href)).toEqual(['/resident', '/my/account']);
    expect(accountLinks(former).map(({ href }) => href)).toEqual(['/my/account']);
    expect(accountLinks(admin).map(({ href }) => href)).toEqual(['/my/account']);
  });
});
