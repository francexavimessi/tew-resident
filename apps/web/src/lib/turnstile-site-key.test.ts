import { describe, expect, it } from 'vitest';

import { ALWAYS_PASSES_TEST_SITE_KEY, turnstileSiteKey } from './turnstile-site-key';

const REAL = '0x4AAAAAAAexampleexample';

describe('turnstileSiteKey (TURNSTILE_SITE_KEY)', () => {
  it('is the key of the widget', () => {
    expect(turnstileSiteKey({ NODE_ENV: 'production', TURNSTILE_SITE_KEY: REAL })).toBe(REAL);
  });

  it("is Cloudflare's public test key outside production", () => {
    expect(turnstileSiteKey({})).toBe(ALWAYS_PASSES_TEST_SITE_KEY);
    expect(turnstileSiteKey({ NODE_ENV: 'development', TURNSTILE_SITE_KEY: '' })).toBe(
      ALWAYS_PASSES_TEST_SITE_KEY,
    );
  });

  it('is required in production, and says so', () => {
    expect(() => turnstileSiteKey({ NODE_ENV: 'production' })).toThrow(
      /TURNSTILE_SITE_KEY must be set in production/,
    );
  });

  it('refuses a test key in production, which the real secret key would never accept', () => {
    const env = { NODE_ENV: 'production', TURNSTILE_SITE_KEY: ALWAYS_PASSES_TEST_SITE_KEY };
    expect(() => turnstileSiteKey(env)).toThrow(/test key/);
    expect(turnstileSiteKey({ ...env, ALLOW_TEST_CAPTCHA: 'true' })).toBe(
      ALWAYS_PASSES_TEST_SITE_KEY,
    );
  });

  it('refuses the longer secret key in its place, without repeating it: this one is public', () => {
    const secret = `0x4AAAAAAA${'s'.repeat(25)}`;
    const start = () => turnstileSiteKey({ NODE_ENV: 'production', TURNSTILE_SITE_KEY: secret });
    expect(start).toThrow(/not the secret key/);
    expect(start).not.toThrow(new RegExp(secret));
  });
});
