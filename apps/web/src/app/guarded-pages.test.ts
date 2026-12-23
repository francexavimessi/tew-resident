import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const APP = import.meta.dirname;
const read = (file: string) => readFileSync(path.join(APP, file), 'utf8');
const files = readdirSync(APP, { recursive: true, encoding: 'utf8' });
const pages = files.filter((file) => path.basename(file) === 'page.tsx');

/** Its own folder and every one above it. */
function layoutsOf(page: string): string[] {
  const folders = path.dirname(page).split(path.sep);
  return folders
    .map((_, index) => path.join(...folders.slice(0, index + 1), 'layout.tsx'))
    .filter((layout) => files.includes(layout));
}

const GUARD = /await (?:requireAuth|requireSession|requirePageRole|requireCurrentResident)\(/;
/** Bookers have a session of their own there (T29). */
const isForAccounts = (page: string) =>
  /^(?:admin|resident|my)\//.test(page) && !page.startsWith('my/bookings/');

describe('pages for signed-in people (AC-8)', () => {
  // A layout is not rendered again when a visitor follows a link inside it, so its guard alone
  // would let somebody go on after their session or tenancy has ended.
  it.each(pages.filter(isForAccounts))('%s checks the session itself', (page) => {
    expect(read(page)).toMatch(GUARD);
  });

  it.each(pages.filter(isForAccounts))(
    '%s has a layout that checks too, before anything is sent',
    (page) => {
      expect(layoutsOf(page).some((layout) => GUARD.test(read(layout)))).toBe(true);
    },
  );

  it('are found by this test', () => {
    expect(pages.filter(isForAccounts)).toEqual(
      expect.arrayContaining([
        'admin/page.tsx',
        'admin/rooms/page.tsx',
        'resident/page.tsx',
        'my/(account)/account/page.tsx',
      ]),
    );
  });

  it.each(files.filter((file) => /^admin\/(?:.*\/)?(?:page|layout)\.tsx$/.test(file)))(
    '%s is for admins only',
    (file) => {
      expect(read(file)).toMatch(/await requirePageRole\(\['ADMIN'\]\)/);
    },
  );
});

describe('pages outside the public group (AC-35, R10)', () => {
  it.each(pages.filter((page) => !page.startsWith('(public)/')))('%s is noindex', (page) => {
    expect([page, ...layoutsOf(page)].some((file) => /robots: NOINDEX/.test(read(file)))).toBe(
      true,
    );
  });
});
