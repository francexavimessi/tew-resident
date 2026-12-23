import type { FastifyContextConfig, FastifyPluginCallback } from 'fastify';
import { describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { loadEnv } from '../config/env';

const newApp = () =>
  buildApp(
    loadEnv({
      DATABASE_URL: 'postgres://unused.example.test/unused_test',
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
    }),
  );

const handler = () => ({ data: 'ok' });

function newAppWith(method: string | string[]) {
  const app = newApp();
  app.route({ method, url: '/any', handler });
  return app;
}

describe('config.access is required (AC-8)', () => {
  it('does not start with a route without it, and says what to write', async () => {
    const app = newApp();
    app.get('/open', handler);
    app.get('/empty', { config: {} }, handler);
    await expect(app.ready()).rejects.toThrow(
      /GET \/open: config\.access must be PUBLIC.*\nGET \/empty: config\.access/,
    );
    await expect(newAppWith('GET').listen({ host: '127.0.0.1', port: 0 })).rejects.toThrow(
      /config\.access/,
    );
  });

  it('serves such a route to nobody, even when the failed start is ignored', async () => {
    const app = newAppWith('GET');
    await expect(app.ready()).rejects.toThrow();
    const res = await app.inject({ method: 'GET', url: '/any' }).catch(() => null);
    expect(res?.statusCode ?? 500).toBe(500);
  });

  it('covers routes inside plugins', async () => {
    const app = newApp();
    const plugin: FastifyPluginCallback = (child, _options, done) => {
      child.post('/inside', handler);
      done();
    };
    void app.register(plugin, { prefix: '/deep' });
    await expect(app.ready()).rejects.toThrow(/POST \/deep\/inside: config\.access/);
  });

  it.each([['HEAD'], ['OPTIONS'], [['GET', 'POST']]])('covers a route for %j', async (method) => {
    await expect(newAppWith(method).ready()).rejects.toThrow(`${[method].flat().join(',')} /any`);
  });

  it.each([
    ['an unknown class', { access: 'ADMN' }],
    ['a name every object has', { access: 'constructor' }],
    ['a booker scope without BOOKER', { access: 'PUBLIC', bookerScope: 'EMAIL' }],
    ['an unknown booker scope', { access: 'BOOKER', bookerScope: 'ITEM' }],
    ['the password exception without AUTH', { access: 'ADMIN', allowPasswordChangePending: true }],
    ['FILE anywhere but /api/files/:fileId', { access: 'FILE' }],
  ])('refuses %s', async (_case, config) => {
    const app = newApp();
    app.get('/wrong', { config: config as FastifyContextConfig }, handler);
    await expect(app.ready()).rejects.toThrow(/GET \/wrong: /);
  });
});

describe('app.routes', () => {
  it('lists each method and path with its access, without the HEAD routes Fastify adds', async () => {
    const app = newApp();
    const before = app.routes.length;
    app.route({
      method: ['GET', 'POST'],
      url: '/both',
      config: { access: 'PUBLIC' },
      handler,
    });
    expect(app.routes.slice(before)).toEqual([
      { method: 'GET', url: '/both', access: 'PUBLIC' },
      { method: 'POST', url: '/both', access: 'PUBLIC' },
    ]);
    await app.ready();
    expect(app.routes).toContainEqual({
      method: 'GET',
      url: '/api/health/live',
      access: 'PUBLIC',
    });
    expect(app.hasRoute({ method: 'HEAD', url: '/both' })).toBe(true);
  });
});
