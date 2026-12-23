import { describe, expect, it } from 'vitest';

import { DISALLOWED_PATHS, NOINDEX, publicPageRobots, robotsRules } from './noindex';

const SITE = new URL('https://dorm.example.com');

describe('robotsRules (robots.txt, AC-35)', () => {
  it('blocks the whole site while it is not indexable (the default, R10)', () => {
    expect(robotsRules(false, SITE)).toEqual({ rules: { userAgent: '*', disallow: '/' } });
  });

  it('when indexable, allows the public pages and blocks every private one, with the sitemap', () => {
    expect(robotsRules(true, SITE)).toEqual({
      rules: {
        userAgent: '*',
        allow: ['/', '/rooms', '/privacy'],
        disallow: [
          '/admin',
          '/resident',
          '/my',
          '/api',
          '/login',
          '/forgot-password',
          '/reset-password',
          '/set-password',
          '/change-password',
          '/verify',
          '/visit',
          '/rooms/*/book',
        ],
      },
      sitemap: 'https://dorm.example.com/sitemap.xml',
    });
  });

  it('never blocks /media, so room pictures can be indexed', () => {
    expect(DISALLOWED_PATHS.some((path) => '/media/placeholder/og.jpg'.startsWith(path))).toBe(
      false,
    );
  });
});

describe('publicPageRobots (<meta name="robots"> of the public pages)', () => {
  it('is noindex, nofollow while the site is not indexable', () => {
    expect(publicPageRobots(false)).toEqual({ index: false, follow: false });
    expect(NOINDEX).toEqual({ index: false, follow: false });
  });

  it('adds nothing once the site is indexable', () => {
    expect(publicPageRobots(true)).toBeUndefined();
  });
});
