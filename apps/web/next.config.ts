import path from 'node:path';

import type { NextConfig } from 'next';

/** Where `pnpm dev` runs the API. In production Caddy routes /api and /media to the api service. */
const DEV_API_ORIGIN = 'http://localhost:4000';

const nextConfig: NextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  // Monorepo root, so the standalone output traces workspace packages too.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  // @tew-resident/shared ships TypeScript source.
  transpilePackages: ['@tew-resident/shared'],

  // Metadata in the first <head> for every user agent (AC-34), not streamed into <body> for the
  // ones Next does not list as HTML-limited bots (LINE's link preview, for one). The public pages
  // have no Suspense boundary (no-JS, AC-34), so the response waits for the same data anyway.
  htmlLimitedBots: /.*/,

  // forbidden() for pages that are not for this person: a real 403 (lib/auth.ts, app/forbidden.tsx).
  // Still experimental in Next 16; e2e/auth.spec.ts checks the status.
  experimental: { authInterrupts: true },

  // Pictures come from the API's pre-built /media variants (AVIF/WebP chosen by Accept), not
  // from the Next image optimizer. deviceSizes must equal MEDIA_VARIANT_WIDTHS (next.config.test).
  images: {
    loader: 'custom',
    loaderFile: './src/lib/image-loader.ts',
    deviceSizes: [480, 960, 1600],
    imageSizes: [],
  },

  // The Content-Security-Policy needs a new nonce for every answer: src/proxy.ts. The rest of the
  // headers are the same for the whole site and come from Caddy (deploy/Caddyfile).
  // eslint-disable-next-line @typescript-eslint/require-await -- Next expects an async function
  async headers() {
    return [{ source: '/:path*', headers: [{ key: 'X-Frame-Options', value: 'DENY' }] }];
  },

  // eslint-disable-next-line @typescript-eslint/require-await -- Next expects an async function
  async rewrites() {
    if (process.env.NODE_ENV === 'production') return [];
    return [
      { source: '/api/:path*', destination: `${DEV_API_ORIGIN}/api/:path*` },
      { source: '/media/:path*', destination: `${DEV_API_ORIGIN}/media/:path*` },
    ];
  },
};

export default nextConfig;
