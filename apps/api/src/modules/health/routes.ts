import type { FastifyPluginCallback, onSendHookHandler } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';

import type { JobsStatus } from './jobs-status';

/**
 * Health checks (plan A6, AC-28):
 *   GET /api/health/live  200 while the process runs (Docker healthcheck); no database involved.
 *   GET /api/health       the database answers within 2 s and the background jobs run → 200,
 *                         else 503.
 * The body is only `status`, `db`, `jobs` (jobs-status.ts; not without a database) and `version`; it
 * never carries a connection string, host or error text. Both are `no-store`.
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
  /** Whether the worker does its work. */
  jobs?: () => Promise<JobsStatus>;
  timeoutMs?: number;
}

const healthSchema = z
  .object({
    status: z.enum(['ok', 'error']),
    db: z.enum(['ok', 'error']),
    jobs: z.enum(['ok', 'starting', 'stale']).optional(),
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

/** What `check` resolves to. Rejects when it fails or takes longer than `ms`. */
async function withTimeout<Result>(check: () => Promise<Result>, ms: number): Promise<Result> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      check(),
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
  { version, ping, jobs, timeoutMs = HEALTH_DB_TIMEOUT_MS },
  done,
) => {
  const app = instance.withTypeProvider<ZodTypeProvider>();
  app.addHook('onSend', noStore);

  let running: Promise<JobsStatus | undefined> | undefined;
  const sharedCheck = (run: () => Promise<unknown>) =>
    (running ??= run()
      .then(() => jobs?.())
      .finally(() => {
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
          const jobsStatus = await withTimeout(() => sharedCheck(ping), timeoutMs);
          if (jobsStatus === 'stale') {
            request.log.warn('health check: the background jobs do not run');
            return reply.code(503).send({ status: 'error', db: 'ok', jobs: 'stale', version });
          }
          return { status: 'ok' as const, db: 'ok' as const, jobs: jobsStatus, version };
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
