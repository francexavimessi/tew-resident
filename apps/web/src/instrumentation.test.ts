import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { register } from './instrumentation';

const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never);
const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  exit.mockClear();
  log.mockClear();
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
});
afterEach(() => vi.unstubAllEnvs());

describe('the start of the web server', () => {
  it('ends with a plain message without the Turnstile site key in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TURNSTILE_SITE_KEY', '');
    await register();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/TURNSTILE_SITE_KEY must be set/));
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('ends with a plain message when the address of the site is not https in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('TURNSTILE_SITE_KEY', '0x4AAAAAAAexample');
    vi.stubEnv('PUBLIC_SITE_URL', 'http://dorm.example.com');
    await register();
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/PUBLIC_SITE_URL must be https/));
    expect(exit).toHaveBeenCalledWith(1);

    exit.mockClear();
    vi.stubEnv('PUBLIC_SITE_URL', 'https://dorm.example.com');
    await register();
    expect(exit).not.toHaveBeenCalled();
  });

  it('needs nothing in development', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    await register();
    expect(exit).not.toHaveBeenCalled();
  });
});
