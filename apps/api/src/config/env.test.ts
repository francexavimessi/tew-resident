import { describe, expect, it } from 'vitest';

import { EnvError, envSchema, loadEnv, parseEnv } from './env';

const DATABASE_URL = 'postgres://localhost:5432/tew_resident_test';

describe('loadEnv', () => {
  it('throws when DATABASE_URL is missing, naming the variable', () => {
    expect(() => loadEnv({})).toThrow(EnvError);
    expect(() => loadEnv({})).toThrow(/DATABASE_URL/);
  });

  it('treats an empty DATABASE_URL as missing', () => {
    expect(() => loadEnv({ DATABASE_URL: '' })).toThrow(/DATABASE_URL/);
  });

  it('rejects a DATABASE_URL that is not a Postgres URL', () => {
    expect(() => loadEnv({ DATABASE_URL: 'mysql://localhost:3306/db' })).toThrow(/DATABASE_URL/);
    expect(() => loadEnv({ DATABASE_URL: 'not a url' })).toThrow(/DATABASE_URL/);
  });

  it('accepts postgres:// and postgresql:// URLs', () => {
    expect(loadEnv({ DATABASE_URL }).DATABASE_URL).toBe(DATABASE_URL);
    expect(loadEnv({ DATABASE_URL: 'postgresql://db:5432/app' }).DATABASE_URL).toBe(
      'postgresql://db:5432/app',
    );
  });

  it('applies defaults for optional variables', () => {
    expect(loadEnv({ DATABASE_URL })).toEqual({
      NODE_ENV: 'development',
      HOST: '127.0.0.1',
      PORT: 4000,
      LOG_LEVEL: 'info',
      DATABASE_URL,
      UPLOADS_DIR: '.data/uploads',
      SITE_INDEXABLE: false,
      APP_VERSION: 'dev',
      TRUSTED_PROXIES: ['127.0.0.0/8', '::1'],
    });
  });

  it('treats empty optional variables as unset', () => {
    const env = loadEnv({ DATABASE_URL, PORT: '', LOG_LEVEL: '' });
    expect(env.PORT).toBe(4000);
    expect(env.LOG_LEVEL).toBe('info');
  });

  it('parses PORT as a number', () => {
    expect(loadEnv({ DATABASE_URL, PORT: '4100' }).PORT).toBe(4100);
  });

  it('lists every invalid variable in one error', () => {
    let error: unknown;
    try {
      loadEnv({ PORT: 'abc', NODE_ENV: 'staging', LOG_LEVEL: 'loud' });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(EnvError);
    expect((error as EnvError).variables.sort()).toEqual([
      'DATABASE_URL',
      'LOG_LEVEL',
      'NODE_ENV',
      'PORT',
    ]);
  });

  it('never puts variable values in the error message', () => {
    const secret = 'Sentinel-Not-A-Real-Secret-91827';
    const values = {
      DATABASE_URL: `mysql://app:${secret}@localhost/db`,
      PORT: secret,
      NODE_ENV: secret,
      LOG_LEVEL: secret,
    };
    let error: unknown;
    try {
      loadEnv(values);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(EnvError);
    expect(String((error as Error).message)).not.toContain(secret);
    expect(JSON.stringify(error)).not.toContain(secret);
  });

  it('ignores variables it does not know about', () => {
    expect(loadEnv({ DATABASE_URL, SOMETHING_ELSE: 'x' })).not.toHaveProperty('SOMETHING_ELSE');
  });

  it('parses only the variables of a narrower schema (the migrate CLI needs DATABASE_URL)', () => {
    const schema = envSchema.pick({ DATABASE_URL: true, LOG_LEVEL: true });
    expect(parseEnv(schema, { DATABASE_URL, PORT: 'not a port' })).toEqual({
      DATABASE_URL,
      LOG_LEVEL: 'info',
    });
    expect(() => parseEnv(schema, {})).toThrow(/DATABASE_URL/);
  });

  it('reads UPLOADS_DIR', () => {
    expect(loadEnv({ DATABASE_URL, UPLOADS_DIR: '/data/uploads' }).UPLOADS_DIR).toBe(
      '/data/uploads',
    );
  });

  it('requires an absolute UPLOADS_DIR in production, so uploads never land inside a container', () => {
    let error: unknown;
    try {
      loadEnv({ DATABASE_URL, NODE_ENV: 'production' });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(EnvError);
    expect((error as EnvError).variables).toEqual(['UPLOADS_DIR']);

    expect(() =>
      loadEnv({ DATABASE_URL, NODE_ENV: 'production', UPLOADS_DIR: 'data/uploads' }),
    ).toThrow(/UPLOADS_DIR/);
    expect(
      loadEnv({ DATABASE_URL, NODE_ENV: 'production', UPLOADS_DIR: '/data/uploads' }).UPLOADS_DIR,
    ).toBe('/data/uploads');
  });

  it('keeps the site out of search engines unless SITE_INDEXABLE is true (R10)', () => {
    expect(loadEnv({ DATABASE_URL }).SITE_INDEXABLE).toBe(false);
    expect(loadEnv({ DATABASE_URL, SITE_INDEXABLE: 'true' }).SITE_INDEXABLE).toBe(true);
    expect(loadEnv({ DATABASE_URL, SITE_INDEXABLE: 'false' }).SITE_INDEXABLE).toBe(false);
    expect(() => loadEnv({ DATABASE_URL, SITE_INDEXABLE: 'maybe' })).toThrow(/SITE_INDEXABLE/);
  });

  it('reads TRUSTED_PROXIES as a list of addresses and CIDR ranges', () => {
    const { TRUSTED_PROXIES } = loadEnv({
      DATABASE_URL,
      TRUSTED_PROXIES: '172.28.0.0/16, 10.0.0.7,fd00:1::/64',
    });
    expect(TRUSTED_PROXIES).toEqual(['172.28.0.0/16', '10.0.0.7', 'fd00:1::/64']);
  });

  it.each([
    '10.0.0.0/8',
    '10.0.0.7/32',
    '::1/128',
    'fd00:1:2::/48',
    '::ffff:10.0.0.7',
    '::ffff:10.0.0.0/104',
    '::ffff:ac1c:0/112',
  ])('accepts TRUSTED_PROXIES=%s', (TRUSTED_PROXIES) => {
    expect(loadEnv({ DATABASE_URL, TRUSTED_PROXIES }).TRUSTED_PROXIES).toEqual([TRUSTED_PROXIES]);
  });

  it.each([
    'caddy',
    'uniquelocal',
    '172.28.0.0/33',
    '172.28.0.0/',
    '172.28.0.0/255.255.0.0',
    '172.28.0',
    'fd00::/129',
    '0.0.0.0/0',
    '::/0',
    '10.0.0.7,,10.0.0.8',
    // Much of the internet: whoever connects could then choose their own address.
    '0.0.0.0/1',
    '10.0.0.0/7',
    '2000::/3',
    'fd00::/47',
    // The same for IPv4 written as IPv6, in any spelling, and for ranges around it.
    '::ffff:0:0/96',
    '::ffff:0.0.0.0/96',
    '::ffff:10.0.0.0/103',
    '0:0:0:0:0:ffff:0:0/97',
    '::/64',
    '::/80',
    '0:0:0:1::/63',
    'fe80::1%eth0',
  ])('refuses TRUSTED_PROXIES=%s', (TRUSTED_PROXIES) => {
    expect(() => loadEnv({ DATABASE_URL, TRUSTED_PROXIES })).toThrow(/TRUSTED_PROXIES/);
  });

  it('reads APP_VERSION, the release shown by /api/health, and accepts only a plain tag', () => {
    expect(loadEnv({ DATABASE_URL, APP_VERSION: '3f2a9c1' }).APP_VERSION).toBe('3f2a9c1');
    expect(loadEnv({ DATABASE_URL, APP_VERSION: 'v1.2.0-rc.1' }).APP_VERSION).toBe('v1.2.0-rc.1');
    expect(() => loadEnv({ DATABASE_URL, APP_VERSION: '<script>' })).toThrow(/APP_VERSION/);
    expect(() => loadEnv({ DATABASE_URL, APP_VERSION: 'x'.repeat(65) })).toThrow(/APP_VERSION/);
  });
});
