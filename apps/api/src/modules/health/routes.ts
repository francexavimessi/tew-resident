import type { FastifyPluginCallback, onSendHookHandler } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

/**
 * Health checks (plan A6, AC-28):
 *   GET /api/health/live  200 while the process runs (Docker healthcheck); no database involved.
 *   GET /api/health       the database answers `SELECT 1` within 2 s → 200, else 503.
 * The body is only `status`, `db` and `version` (P2 adds `jobs`, T24); it never carries a
 * connection string, host or error text. Both are `no-store`.
 *
 * Checks that arrive while a ping is still running share it, so however often a dead database is
 * probed, health checks hold at most one connection. That ping ends by the limits of db/client.ts.
 */

export const HEALTH_DB_TIMEOUT_MS = 2000;

export interface HealthRoutesOptions {
  /** APP_VERSION. */
  version: string;
  /** Runs `SELECT 1`. Without it only /api/health/live is served. */
  ping?: () => Promise<unknown>;
  timeoutMs?: number;
}

const healthSchema = z
  .object({
    status: z.enum(['ok', 'error']),
    db: z.enum(['ok', 'error']),
    version: z.string(),
  })
  .strict();

const liveSchema = z.object({ status: z.literal('ok') }).strict();

const noStore: onSendHookHandler = (_request, reply, payload, done) => {
  reply.header('cache-control', 'no-store');
  done(null, payload);
};

class PingTimeout extends Error {
  constructor(ms: number) {
    super(`database did not answer within ${ms} ms`);
    this.name = 'PingTimeout';
  }
}

/** Resolves when `ping` does, rejects when it fails or takes longer than `ms`. */
async function withTimeout(ping: () => Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      ping(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new PingTimeout(ms)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export const healthRoutes: FastifyPluginCallback<HealthRoutesOptions> = (
  instance,
  { version, ping, timeoutMs = HEALTH_DB_TIMEOUT_MS },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);

  let running: Promise<unknown> | undefined;
  const sharedPing = (run: () => Promise<unknown>) =>
    (running ??= run().finally(() => {
      running = undefined;
    }));

  app.get(
    '/api/health/live',
    { config: { access: 'PUBLIC' }, schema: { response: { 200: liveSchema } } },
    () => ({
      status: 'ok' as const,
    }),
  );

  if (ping) {
    app.get(
      '/api/health',
      {
        config: { access: 'PUBLIC' },
        schema: { response: { 200: healthSchema, 503: healthSchema } },
      },
      async (request, reply) => {
        try {
          await withTimeout(() => sharedPing(ping), timeoutMs);
          return { status: 'ok' as const, db: 'ok' as const, version };
        } catch (error) {
          // The log keeps the reason (it strips row values); the response never does.
          request.log.warn({ err: error }, 'health check: database unavailable');
          return reply.code(503).send({ status: 'error', db: 'error', version });
        }
      },
    );
  }

  done();
};
