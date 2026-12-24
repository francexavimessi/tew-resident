import { randomUUID } from 'node:crypto';
import path from 'node:path';

import multipart from '@fastify/multipart';
import proxyAddr from '@fastify/proxy-addr';
import Fastify, { LogController } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { sql } from 'drizzle-orm';
import type { DestinationStream } from 'pino';

import { createTurnstile } from './captcha/turnstile';
import type { CaptchaVerifier } from './captcha/verifier';
import type { Env } from './config/env';
import type { Database } from './db/client';
import { authPlugin } from './http/auth-plugin';
import { bookerPlugin } from './http/booker-plugin';
import { errorHandler, notFoundHandler } from './http/error-handler';
import { BODY_LIMIT, createRouteGuards } from './http/guards';
import { originCheck } from './http/origin-check';
import { createLogger } from './log';
import type { Mailer } from './mail/mailer';
import { authRoutes } from './modules/auth/routes';
import { bookerRoutes } from './modules/booker/routes';
import { adminBookingRoutes } from './modules/bookings/admin-routes';
import { bookerBookingRoutes } from './modules/bookings/booker-routes';
import { confirmBooking } from './modules/bookings/confirm';
import { publicBookingRoutes } from './modules/bookings/public-routes';
import { catalogRoutes } from './modules/catalog/routes';
import { blocklistRoutes } from './modules/contacts/routes';
import { dashboardRoutes } from './modules/dashboard/routes';
import { MULTIPART_OPTIONS } from './modules/files/multipart';
import { resolveSessions } from './modules/files/access';
import {
  BOOKER_UPLOADS,
  createUploadSlots,
  GUEST_UPLOADS,
  type UploadLimits,
} from './modules/files/upload-slots';
import { filesRoutes } from './modules/files/routes';
import { createFilesService } from './modules/files/service';
import { floorsRoutes } from './modules/floors/routes';
import { readJobsStatus } from './modules/health/jobs-status';
import { healthRoutes, type HealthRoutesOptions } from './modules/health/routes';
import { notificationsRoutes } from './modules/notifications/routes';
import { publicRoutes } from './modules/public/routes';
import { roomTypesRoutes } from './modules/room-types/routes';
import { roomsRoutes } from './modules/rooms/routes';
import { settingsRoutes } from './modules/settings/routes';
import { tenanciesRoutes } from './modules/tenancies/routes';
import { usersRoutes } from './modules/users/routes';
import type { VerificationHandlers } from './modules/verification/handlers';
import { verificationRoutes } from './modules/verification/routes';
import { createVerificationService } from './modules/verification/service';
import { adminVisitRoutes } from './modules/visits/admin-routes';
import { bookerVisitRoutes } from './modules/visits/booker-routes';
import { confirmVisitRequest } from './modules/visits/confirm';
import { publicVisitRoutes } from './modules/visits/public-routes';
import { createLocalStorageDriver } from './storage/local-driver';

/** Ids from the web app or Caddy are kept only if they are short and plain; otherwise a new UUID. */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Exactly one proxy (Caddy) sits in front of the API. Trust the X-Forwarded-* headers it sets (of
 * X-Forwarded-For, the last hop), and only when the connection itself comes from TRUSTED_PROXIES.
 * A plain hop count (`trustProxy: 1`) is not used: Fastify 5.12+ treats it as "trust nothing".
 */
function trustOneProxy(trustedProxies: string[]) {
  const isTrusted = proxyAddr.compile(trustedProxies);
  return (address: string, hop: number): boolean => hop === 0 && isTrusted(address, hop);
}

/**
 * Errors the router raises before any route or hook runs: a malformed percent escape or a path
 * segment longer than maxParamLength (100). Nothing can live at such a path, so they get the API's
 * 404 instead of Fastify's own body, which echoes the path.
 */
const ROUTER_NOT_FOUND_CODES = new Set(['FST_ERR_BAD_URL', 'FST_ERR_MAX_PARAM_LENGTH']);

/**
 * How long a client may take to send a request, headers and body. The web app gives up an upload
 * after 180 s (apps/web, lib/api/upload.ts), so whoever waits for an answer is never cut off here.
 * Node looks for requests that are over it every CHECK_INTERVAL_MS, answers 408 and closes the
 * connection. The time that the answer takes does not count.
 *
 * The headers alone have HEADERS_TIMEOUT_MS. That must not be longer than the whole: Node then
 * ends nothing.
 */
const REQUEST_TIMEOUT_MS = 185_000;
const HEADERS_TIMEOUT_MS = 60_000;
const CHECK_INTERVAL_MS = 10_000;

/**
 * On every answer. The API answers with JSON, which is never a page: nothing may run in it, and
 * nobody may show it in a frame. The files have a policy of their own (modules/files/routes.ts).
 * @fastify/helmet would add nothing here: HSTS and the rest come from Caddy (deploy/Caddyfile), and
 * its Cross-Origin-Resource-Policy would keep room pictures from other sites, such as Google.
 */
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
};

export interface BuildAppOptions {
  /** Where logs go. Defaults to stdout. */
  logDestination?: DestinationStream;
  /**
   * The database. With it the app serves everything;
   * without it only /api/health/live (tests of the HTTP layer). The caller owns the connection
   * and closes it.
   */
  db?: Database;
  /** For the test email of the settings. Without SMTP_URL null, the default. */
  mailer?: Mailer | null;
  /** Tests pass a fake. Default: Cloudflare Turnstile with TURNSTILE_SECRET_KEY. */
  captcha?: CaptchaVerifier;
  /**
   * What a proven email does for bookings and visits. Tests pass their own; the default is the
   * real one of each.
   */
  verificationHandlers?: VerificationHandlers;
  /** Shorter times and fewer places, for tests of uploads that stop half way. */
  uploads?: {
    requestTimeoutMs?: number;
    checkIntervalMs?: number;
    guests?: UploadLimits;
    bookers?: UploadLimits;
  };
  /** Test hooks for /api/health: a different ping, time limit or time since the start. */
  health?: Pick<HealthRoutesOptions, 'ping' | 'timeoutMs'> & { uptimeMs?: () => number };
}

/**
 * Builds the Fastify app without listening, so server.ts and tests (via `app.inject`) share it.
 * Routes are validated and serialized with zod schemas.
 */
export function buildApp(env: Env, options: BuildAppOptions = {}) {
  const requestTimeout = options.uploads?.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const app = Fastify({
    loggerInstance: createLogger({ level: env.LOG_LEVEL, destination: options.logDestination }),
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
    trustProxy: trustOneProxy(env.TRUSTED_PROXIES),
    // Also for paths that do not exist. Routes open to everyone read less: see http/guards.ts.
    bodyLimit: BODY_LIMIT,
    requestTimeout,
    http: {
      headersTimeout: Math.min(HEADERS_TIMEOUT_MS, requestTimeout),
      connectionsCheckingInterval: options.uploads?.checkIntervalMs ?? CHECK_INTERVAL_MS,
    },
    requestIdHeader: false,
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming)
        ? incoming
        : randomUUID();
    },
    frameworkErrors: (error, request, reply) => {
      reply
        .headers(SECURITY_HEADERS)
        .header('x-request-id', request.id)
        .header('cache-control', 'no-store');
      if (ROUTER_NOT_FOUND_CODES.has(error.code)) {
        request.log.info({ errorCode: 'NOT_FOUND', statusCode: 404 }, 'request rejected');
        void notFoundHandler(request, reply);
      } else {
        void errorHandler(error, request, reply);
      }
    },
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Before any route: each must declare `config.access`, which puts its guard in front.
  const guards = createRouteGuards();
  app.decorate('routes', guards.routes);
  app.addHook('onRoute', guards.onRoute);
  app.addHook('onReady', (done) => {
    guards.assertDeclared();
    done();
  });

  app.addHook('onRequest', (request, reply, done) => {
    reply.headers(SECURITY_HEADERS).header('x-request-id', request.id);
    done();
  });
  // Every route, also those of later tasks: no request that changes something from another site.
  app.addHook('onRequest', originCheck(env.PUBLIC_SITE_URL));

  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  // Uploads: one file of at most 5 MiB per request; routes read it with readUpload (T3), and those
  // that are not for admins only in one of a few places (modules/files/upload-slots.ts).
  void app.register(multipart, MULTIPART_OPTIONS);

  const { db, mailer = null } = options;
  const startedAt = performance.now();
  const uptimeMs = options.health?.uptimeMs ?? (() => performance.now() - startedAt);
  void app.register(healthRoutes, {
    version: env.APP_VERSION,
    ping: options.health?.ping ?? (db ? () => db.execute(sql`SELECT 1`) : undefined),
    jobs: db ? () => readJobsStatus(db, uptimeMs()) : undefined,
    timeoutMs: options.health?.timeoutMs,
  });

  if (db) {
    const files = createFilesService({
      db,
      storage: createLocalStorageDriver(path.resolve(env.UPLOADS_DIR)),
      log: app.log,
    });
    const captcha =
      options.captcha ??
      createTurnstile({
        secret: env.TURNSTILE_SECRET_KEY,
        hostname: new URL(env.PUBLIC_SITE_URL).hostname,
        log: app.log,
      });
    const verification = createVerificationService({
      db,
      hmacKey: env.AUTH_HMAC_KEY,
      mailHourlyCap: env.MAIL_HOURLY_CAP,
      handlers: {
        BOOKING: confirmBooking,
        VISIT: confirmVisitRequest,
        ...options.verificationHandlers,
      },
      log: app.log,
    });
    void app.register(authPlugin, { db });
    void app.register(bookerPlugin, { db });
    void app.register(authRoutes, { db, hmacKey: env.AUTH_HMAC_KEY });
    // /media/* for everyone; /api/files/* for the account and booker sessions.
    void app.register(filesRoutes, { files, resolveActors: resolveSessions });
    void app.register(publicRoutes, { prefix: '/api/public', db, indexable: env.SITE_INDEXABLE });
    void app.register(verificationRoutes, { verification });
    void app.register(bookerRoutes, { db, captcha, verification });
    const intake = {
      db,
      files,
      captcha,
      verification,
      hmacKey: env.AUTH_HMAC_KEY,
      log: app.log,
    };
    void app.register(publicBookingRoutes, {
      ...intake,
      uploadSlots: createUploadSlots(options.uploads?.guests ?? GUEST_UPLOADS),
    });
    void app.register(bookerBookingRoutes, {
      ...intake,
      uploadSlots: createUploadSlots(options.uploads?.bookers ?? BOOKER_UPLOADS),
    });
    void app.register(adminBookingRoutes, { db });
    void app.register(publicVisitRoutes, intake);
    void app.register(bookerVisitRoutes, intake);
    void app.register(adminVisitRoutes, { db });
    void app.register(tenanciesRoutes, { db });
    void app.register(blocklistRoutes, { db });
    void app.register(settingsRoutes, { db, files, mailer, hmacKey: env.AUTH_HMAC_KEY });
    void app.register(roomTypesRoutes, { db, files });
    void app.register(catalogRoutes, { db });
    void app.register(floorsRoutes, { db, files });
    void app.register(roomsRoutes, { db, files });
    void app.register(dashboardRoutes, { db });
    void app.register(usersRoutes, { db, hmacKey: env.AUTH_HMAC_KEY });
    void app.register(notificationsRoutes, { db });
  }

  return app;
}

export type App = ReturnType<typeof buildApp>;
