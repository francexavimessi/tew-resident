import { describe, expect, it } from 'vitest';

import { absoluteUrl, siteUrl } from './site-url';

describe('siteUrl (PUBLIC_SITE_URL)', () => {
  it('is the origin of PUBLIC_SITE_URL, with or without a trailing slash', () => {
    expect(siteUrl({ PUBLIC_SITE_URL: 'https://dorm.example.com' }).href).toBe(
      'https://dorm.example.com/',
    );
    expect(siteUrl({ PUBLIC_SITE_URL: 'https://dorm.example.com/' }).href).toBe(
      'https://dorm.example.com/',
    );
    expect(siteUrl({ PUBLIC_SITE_URL: 'http://127.0.0.1:3910' }).href).toBe(
      'http://127.0.0.1:3910/',
    );
  });

  it('falls back to the `pnpm dev` address outside production', () => {
    expect(siteUrl({}).href).toBe('http://localhost:3000/');
    expect(siteUrl({ NODE_ENV: 'test', PUBLIC_SITE_URL: '' }).href).toBe('http://localhost:3000/');
  });

  it('is required in production: canonical and og:url must never point at a guessed host', () => {
    expect(() => siteUrl({ NODE_ENV: 'production' })).toThrow(/PUBLIC_SITE_URL must be set/);
  });

  it.each(['http://dorm.example.com', 'http://10.0.0.5:3000', 'http://localhost.example.com'])(
    'refuses %j in production: links and session cookies need https',
    (value) => {
      expect(() => siteUrl({ NODE_ENV: 'production', PUBLIC_SITE_URL: value })).toThrow(
        /PUBLIC_SITE_URL must be https in production/,
      );
      expect(siteUrl({ NODE_ENV: 'development', PUBLIC_SITE_URL: value }).origin).toBe(value);
    },
  );

  it.each([
    'https://dorm.example.com',
    'http://localhost:3000',
    'http://127.0.0.1:3910',
    'http://[::1]:3000',
  ])('takes %j in production: https, or this very machine', (value) => {
    expect(siteUrl({ NODE_ENV: 'production', PUBLIC_SITE_URL: value }).origin).toBe(value);
  });

  it.each([
    'dorm.example.com',
    'ftp://dorm.example.com',
    'https://dorm.example.com/th',
    'https://dorm.example.com/?a=1',
    'https://dorm.example.com/#top',
    'https://user:pass@dorm.example.com',
  ])('rejects %j: it must be an http(s) origin', (value) => {
    expect(() => siteUrl({ PUBLIC_SITE_URL: value })).toThrow(/PUBLIC_SITE_URL must be/);
  });
});

describe('absoluteUrl', () => {
  it('puts a site path on PUBLIC_SITE_URL', () => {
    const env = { PUBLIC_SITE_URL: 'https://dorm.example.com' };
    expect(absoluteUrl('/rooms/301', env)).toBe('https://dorm.example.com/rooms/301');
    expect(absoluteUrl('/', env)).toBe('https://dorm.example.com/');
    expect(absoluteUrl('/#lodging', env)).toBe('https://dorm.example.com/#lodging');
    expect(absoluteUrl('/media/placeholder/og.jpg', env)).toBe(
      'https://dorm.example.com/media/placeholder/og.jpg',
    );
  });

  it('refuses anything but a path on this site', () => {
    expect(() => absoluteUrl('https://evil.example/x')).toThrow(/path/);
    expect(() => absoluteUrl('//evil.example/x')).toThrow(/path/);
    expect(() => absoluteUrl('rooms')).toThrow(/path/);
  });
});
