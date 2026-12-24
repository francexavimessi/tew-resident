import { existsSync } from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import nextConfig from './next.config';
import { MEDIA_VARIANT_WIDTHS } from './src/lib/image-loader';

describe('next.config', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('builds a standalone server without the X-Powered-By header', () => {
    expect(nextConfig.output).toBe('standalone');
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it('lets no other site put a page into a frame', async () => {
    expect(await nextConfig.headers?.()).toEqual([
      { source: '/:path*', headers: [{ key: 'X-Frame-Options', value: 'DENY' }] },
    ]);
  });

  it('forwards /api and /media to the local API in development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(await nextConfig.rewrites?.()).toEqual([
      { source: '/api/:path*', destination: 'http://localhost:4000/api/:path*' },
      { source: '/media/:path*', destination: 'http://localhost:4000/media/:path*' },
    ]);
  });

  it('loads pictures from the /media variants instead of the Next image optimizer', () => {
    expect(nextConfig.images).toEqual({
      loader: 'custom',
      loaderFile: './src/lib/image-loader.ts',
      // srcset lists only the widths the API stores
      deviceSizes: [...MEDIA_VARIANT_WIDTHS],
      imageSizes: [],
    });
    expect(existsSync(path.join(import.meta.dirname, 'src/lib/image-loader.ts'))).toBe(true);
  });

  it('has no rewrites in production, where Caddy routes /api and /media', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(await nextConfig.rewrites?.()).toEqual([]);
  });

  it('puts <title>, description, canonical and Open Graph in the first <head> for every user agent (AC-34)', () => {
    // Streamed metadata lands in <body> for user agents Next does not list as HTML-limited bots,
    // such as LINE's link preview. The public pages wait for their data anyway (no Suspense, for
    // no-JS), so blocking on metadata costs nothing.
    const bots = nextConfig.htmlLimitedBots;
    expect(bots).toBeInstanceOf(RegExp);
    for (const userAgent of [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'curl/8.7.1',
    ]) {
      expect(new RegExp(bots?.source ?? '(?!)', 'i').test(userAgent)).toBe(true);
    }
  });
});
