import pg from 'pg';
import type { Logger } from 'pino';

import { DB_TIMEOUTS } from '../../db/client';
import type { Dispatcher, DispatchSummary } from './dispatcher';
import { OUTBOX_CHANNEL } from './outbox';

export const OUTBOX_POLL_MS = 5_000;

export type OutboxCycle = { ok: true; summary: DispatchSummary } | { ok: false };

export interface OutboxLoopOptions {
  /** For a connection of its own: LISTEN needs one that stays open, outside the pool. */
  databaseUrl: string;
  dispatcher: Dispatcher;
  log: Pick<Logger, 'warn'>;
  /** Retries and missed NOTIFYs wait at most this long. */
  pollMs?: number;
  /** After every run, and at least once per `pollMs` while there is nothing to send. */
  onCycle?: (cycle: OutboxCycle) => void | Promise<void>;
  /** During a run, after every few deliveries. */
  onProgress?: () => Promise<void>;
}

export interface OutboxLoop {
  start(): void;
  /** Finishes the deliveries in progress, then closes the connection. */
  stop(): Promise<void>;
}

/**
 * Runs the dispatcher whenever an event is committed (LISTEN) and every few seconds. Outlives
 * database failures: it logs, waits for the next poll and connects again. Several loops, in one or
 * more processes, can run at once.
 */
export function createOutboxLoop({
  databaseUrl,
  dispatcher,
  log,
  pollMs = OUTBOX_POLL_MS,
  onCycle,
  onProgress,
}: OutboxLoopOptions): OutboxLoop {
  const stopping = new AbortController();
  let listener: pg.Client | undefined;
  let running: Promise<void> | undefined;
  let notified = false;
  let wake: () => void = () => undefined;

  const notify = () => {
    notified = true;
    wake();
  };

  async function listen(): Promise<void> {
    if (listener) return;
    const client = new pg.Client({
      connectionString: databaseUrl,
      application_name: 'tew-resident-outbox',
      connectionTimeoutMillis: DB_TIMEOUTS.connectMs,
      query_timeout: DB_TIMEOUTS.queryMs,
      keepAlive: true,
    });
    const forget = () => {
      if (listener === client) listener = undefined;
    };
    client.on('error', forget);
    client.on('end', forget);
    client.on('notification', notify);
    try {
      await client.connect();
      await client.query(`LISTEN ${pg.escapeIdentifier(OUTBOX_CHANNEL)}`);
      listener = client;
    } catch (error) {
      void client.end().catch(() => undefined);
      throw error;
    }
  }

  async function cycle(): Promise<void> {
    try {
      // Before the run, so an event committed during it is not missed.
      await listen().catch((error: unknown) =>
        log.warn({ err: error }, 'cannot listen for new notifications; polling instead'),
      );
      const summary = await dispatcher.runOnce({ signal: stopping.signal, onProgress });
      await onCycle?.({ ok: true, summary });
    } catch (error) {
      log.warn({ err: error }, 'sending notifications failed; trying again soon');
      await Promise.resolve(onCycle?.({ ok: false })).catch(() => undefined);
    }
  }

  function wait(): Promise<void> {
    if (notified || stopping.signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, pollMs);
      wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  async function run(): Promise<void> {
    while (!stopping.signal.aborted) {
      notified = false;
      await cycle();
      await wait();
    }
    await listener?.end().catch(() => undefined);
  }

  return {
    start() {
      running ??= run();
    },
    async stop() {
      stopping.abort();
      wake();
      await running;
    },
  };
}
