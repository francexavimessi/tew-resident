import { describe, expect, it } from 'vitest';

import { EnvError, envSchema, loadEnv, loadStorageEnv, parseEnv } from './env';

const DATABASE_URL = 'postgres://localhost:5432/tew_resident_test';

/** Made-up values that satisfy every rule of production. */
const PRODUCTION = {
  DATABASE_URL,
  NODE_ENV: 'production',
  UPLOADS_DIR: '/data/uploads',
  PUBLIC_SITE_URL: 'https://dorm.example.test',
  AUTH_HMAC_KEY: 'unit-test-key-0123456789-0123456789',
  SMTP_URL: 'smtps://user:pass@smtp.example.test:465',
  MAIL_FROM: 'หอทดสอบ <no-reply@dorm.example.test>',
  TURNSTILE_SECRET_KEY: '0x-made-up-for-tests',
};

function invalidVariables(source: Record<string, string | undefined>): string[] {
  try {
    loadEnv(source);
  } catch (error) {
    if (error instanceof EnvError) return error.variables.sort();
    throw error;
  }
  return [];
}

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
      PUBLIC_SITE_URL: 'http://localhost:3000',
      AUTH_HMAC_KEY: expect.stringMatching(/^[0-9a-f]{64}$/),
      DISABLED_CHANNELS: [],
      MAIL_HOURLY_CAP: 200,
      TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA',
      ALLOW_TEST_CAPTCHA: false,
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
    expect(invalidVariables({ ...PRODUCTION, UPLOADS_DIR: undefined })).toEqual(['UPLOADS_DIR']);
    expect(invalidVariables({ ...PRODUCTION, UPLOADS_DIR: 'data/uploads' })).toEqual([
      'UPLOADS_DIR',
    ]);
    expect(loadEnv(PRODUCTION).UPLOADS_DIR).toBe('/data/uploads');
  });

  it('starts in development without mail settings (R11)', () => {
    expect(loadEnv({ DATABASE_URL })).not.toHaveProperty('SMTP_URL');
  });

  it('refuses production without the mail, key, address and captcha settings', () => {
    for (const name of [
      'SMTP_URL',
      'MAIL_FROM',
      'AUTH_HMAC_KEY',
      'PUBLIC_SITE_URL',
      'TURNSTILE_SECRET_KEY',
    ]) {
      expect(invalidVariables({ ...PRODUCTION, [name]: undefined })).toEqual([name]);
      expect(invalidVariables({ ...PRODUCTION, [name]: '' })).toEqual([name]);
    }
    expect(invalidVariables({ DATABASE_URL, NODE_ENV: 'production' })).toEqual([
      'AUTH_HMAC_KEY',
      'MAIL_FROM',
      'PUBLIC_SITE_URL',
      'SMTP_URL',
      'TURNSTILE_SECRET_KEY',
      'UPLOADS_DIR',
    ]);
  });

  it.each([
    '1x0000000000000000000000000000000AA',
    '2x0000000000000000000000000000000AA',
    '3x0000000000000000000000000000000AA',
  ])('refuses the Turnstile test key %s in production, unless CI allows it', (key) => {
    const source = { ...PRODUCTION, TURNSTILE_SECRET_KEY: key };
    expect(invalidVariables(source)).toEqual(['TURNSTILE_SECRET_KEY']);
    expect(invalidVariables({ ...source, ALLOW_TEST_CAPTCHA: 'false' })).toEqual([
      'TURNSTILE_SECRET_KEY',
    ]);
    expect(loadEnv({ ...source, ALLOW_TEST_CAPTCHA: 'true' }).TURNSTILE_SECRET_KEY).toBe(key);
  });

  it('never fills in the test key by itself in production, even with ALLOW_TEST_CAPTCHA', () => {
    const source = { ...PRODUCTION, TURNSTILE_SECRET_KEY: '', ALLOW_TEST_CAPTCHA: 'true' };
    expect(invalidVariables(source)).toEqual(['TURNSTILE_SECRET_KEY']);
  });

  it('reads MAIL_HOURLY_CAP as a positive whole number', () => {
    expect(loadEnv({ DATABASE_URL, MAIL_HOURLY_CAP: '3' }).MAIL_HOURLY_CAP).toBe(3);
    for (const cap of ['0', '-1', '1.5', 'many']) {
      expect(invalidVariables({ DATABASE_URL, MAIL_HOURLY_CAP: cap })).toEqual(['MAIL_HOURLY_CAP']);
    }
  });

  it('needs a long AUTH_HMAC_KEY, in development too when it is set', () => {
    expect(invalidVariables({ ...PRODUCTION, AUTH_HMAC_KEY: 'x'.repeat(31) })).toEqual([
      'AUTH_HMAC_KEY',
    ]);
    expect(invalidVariables({ DATABASE_URL, AUTH_HMAC_KEY: 'short' })).toEqual(['AUTH_HMAC_KEY']);
    expect(loadEnv(PRODUCTION).AUTH_HMAC_KEY).toBe(PRODUCTION.AUTH_HMAC_KEY);
  });

  it('gives every development process of one database the same key, and others another', () => {
    const key = loadEnv({ DATABASE_URL }).AUTH_HMAC_KEY;
    expect(loadEnv({ DATABASE_URL }).AUTH_HMAC_KEY).toBe(key);
    expect(loadEnv({ DATABASE_URL: `${DATABASE_URL}2` }).AUTH_HMAC_KEY).not.toBe(key);
  });

  it('needs MAIL_FROM as soon as SMTP_URL is set', () => {
    expect(invalidVariables({ DATABASE_URL, SMTP_URL: 'smtp://127.0.0.1:1025' })).toEqual([
      'MAIL_FROM',
    ]);
  });

  it.each([
    'http://smtp.example.test',
    'smtp.example.test:587',
    // Options such as ?logger=true would print whole messages, codes included.
    'smtp://smtp.example.test:587?logger=true',
    'smtp://smtp.example.test:587/path',
    'smtp://user@smtp.example.test',
    'smtp://user:100%@smtp.example.test',
  ])('refuses SMTP_URL=%s', (SMTP_URL) => {
    expect(invalidVariables({ ...PRODUCTION, SMTP_URL })).toEqual(['SMTP_URL']);
  });

  it.each([
    'no-reply',
    'a@example.test, b@example.test',
    'A <a@example.test>\r\nBcc: b@example.test',
  ])('refuses MAIL_FROM=%j', (MAIL_FROM) => {
    expect(invalidVariables({ ...PRODUCTION, MAIL_FROM })).toEqual(['MAIL_FROM']);
  });

  it('reads PUBLIC_SITE_URL as an origin', () => {
    const read = (PUBLIC_SITE_URL: string) =>
      loadEnv({ DATABASE_URL, PUBLIC_SITE_URL }).PUBLIC_SITE_URL;
    expect(read('https://dorm.example.test/')).toBe('https://dorm.example.test');
    for (const url of ['ftp://a.test', 'https://a.test/path', 'https://a.test?x=1', 'a.test']) {
      expect(() => read(url)).toThrow(/PUBLIC_SITE_URL/);
    }
  });

  it.each(['http://dorm.example.test', 'http://localhost.example.test', 'http://10.0.0.7:3000'])(
    'refuses PUBLIC_SITE_URL=%s in production: links and cookies need https',
    (PUBLIC_SITE_URL) => {
      expect(invalidVariables({ ...PRODUCTION, PUBLIC_SITE_URL })).toEqual(['PUBLIC_SITE_URL']);
      expect(loadEnv({ DATABASE_URL, PUBLIC_SITE_URL }).PUBLIC_SITE_URL).toBe(PUBLIC_SITE_URL);
    },
  );

  it.each(['http://localhost:3100', 'http://127.0.0.1:3100', 'http://[::1]:3100'])(
    'accepts PUBLIC_SITE_URL=%s in production, for a production build on this machine',
    (PUBLIC_SITE_URL) => {
      expect(loadEnv({ ...PRODUCTION, PUBLIC_SITE_URL }).PUBLIC_SITE_URL).toBe(PUBLIC_SITE_URL);
    },
  );

  it('turns off only the channels that nothing depends on', () => {
    const read = (DISABLED_CHANNELS: string) =>
      loadEnv({ DATABASE_URL, DISABLED_CHANNELS }).DISABLED_CHANNELS;
    expect(read('email-admin, in-app')).toEqual(['email-admin', 'in-app']);
    expect(() => read('email-verification')).toThrow(/DISABLED_CHANNELS/);
  });

  it('lets the seed run without the mail settings', () => {
    const source = { DATABASE_URL, NODE_ENV: 'production', UPLOADS_DIR: '/data/uploads' };
    expect(loadStorageEnv(source).UPLOADS_DIR).toBe('/data/uploads');
    expect(() => loadStorageEnv({ ...source, UPLOADS_DIR: 'data' })).toThrow(/UPLOADS_DIR/);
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
