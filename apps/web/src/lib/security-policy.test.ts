import { afterEach, describe, expect, it, vi } from 'vitest';

import { securityPolicy } from './security-policy';

const directives = () =>
  new Map(
    securityPolicy('abc')
      .split('; ')
      .map((directive) => [directive.split(' ')[0], directive.split(' ').slice(1)]),
  );

afterEach(() => vi.unstubAllEnvs());

describe('the Content-Security-Policy', () => {
  it('runs only our own scripts, those of this answer, and Turnstile', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(directives().get('script-src')).toEqual([
      "'self'",
      "'nonce-abc'",
      'https://challenges.cloudflare.com',
    ]);
  });

  it('lets React use eval() in development only', () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect(directives().get('script-src')).toContain("'unsafe-eval'");
  });

  it('works on http, for the local stack', () => {
    expect(directives().has('upgrade-insecure-requests')).toBe(false);
  });
});
