import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { z } from 'zod';

/**
 * `health-wait [--ready-seconds 90] [--jobs-seconds 120]`: waits until this release works, for
 * scripts/deploy.sh, which runs it in the `api` container (plan A6).
 *
 *   1. /api/health and /healthz of the web server answer 200. `jobs: starting` is good enough: the
 *      worker of a first deployment has not had its turn yet.
 *   2. When /api/health reports `jobs`, they become `ok`.
 *
 * Exits 0 when all is well, 1 when a time is over, 2 for wrong arguments.
 */
const USAGE = 'Usage: health-wait [--ready-seconds <seconds>] [--jobs-seconds <seconds>]';
const READY_MS = 90_000;
const JOBS_MS = 120_000;
const POLL_MS = 500;
/** More than /api/health takes to give up on the database. */
const REQUEST_MS = 5000;
const LAST_REQUEST_MS = 1000;

export interface HealthWaitOptions {
  apiUrl?: string;
  webUrl?: string;
  /** How long the two may take to answer 200. */
  readyMs?: number;
  /** How long the jobs may take after that. */
  jobsMs?: number;
  pollMs?: number;
  output?: NodeJS.WritableStream;
}

const secondsSchema = z.coerce.number().positive().max(3600).optional();
const healthSchema = z.object({ db: z.string(), jobs: z.string().optional() });

interface Answer {
  ok: boolean;
  jobs?: string | undefined;
  /** For the person who reads the log of a failed deployment. */
  text: string;
}

async function ask(name: string, url: string, timeoutMs: number): Promise<Answer> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    const body = healthSchema.safeParse(await response.json().catch(() => null));
    const details = body.success
      ? ` (db: ${body.data.db}, jobs: ${body.data.jobs ?? 'not reported'})`
      : '';
    return {
      ok: response.status === 200,
      jobs: body.data?.jobs,
      text: `${name}: ${response.status}${details}`,
    };
  } catch {
    return { ok: false, text: `${name}: no answer` };
  }
}

function readTimes(args: string[]) {
  try {
    const { values } = parseArgs({
      args,
      options: { 'ready-seconds': { type: 'string' }, 'jobs-seconds': { type: 'string' } },
    });
    const ready = secondsSchema.parse(values['ready-seconds']);
    const jobs = secondsSchema.parse(values['jobs-seconds']);
    return { readyMs: ready && ready * 1000, jobsMs: jobs && jobs * 1000 };
  } catch {
    return null;
  }
}

export async function healthWait(
  args: string[],
  {
    apiUrl = `http://127.0.0.1:${process.env.PORT ?? 4000}/api/health`,
    webUrl = 'http://web:3000/healthz',
    readyMs = READY_MS,
    jobsMs = JOBS_MS,
    pollMs = POLL_MS,
    output = process.stdout,
  }: HealthWaitOptions = {},
): Promise<number> {
  const say = (text: string) => void output.write(`health-wait: ${text}\n`);
  const times = readTimes(args);
  if (!times) {
    say(USAGE);
    return 2;
  }

  /** Asks both until `isGood` or the time is over. Null then, after saying what they answered. */
  async function until(ms: number, isGood: (api: Answer, web: Answer) => boolean) {
    const deadline = performance.now() + ms;
    for (;;) {
      // Also the last try gets a fair chance. AbortSignal.timeout takes whole numbers only.
      const left = Math.ceil(Math.max(LAST_REQUEST_MS, deadline - performance.now()));
      const limit = Math.min(REQUEST_MS, left);
      const [api, web] = await Promise.all([ask('api', apiUrl, limit), ask('web', webUrl, limit)]);
      if (isGood(api, web)) return api;
      if (performance.now() + pollMs >= deadline) {
        say(`gave up after ${Math.round(ms / 1000)} s; ${api.text}; ${web.text}`);
        return null;
      }
      await sleep(pollMs);
    }
  }

  const ready = await until(times.readyMs ?? readyMs, (api, web) => api.ok && web.ok);
  if (!ready) return 1;
  if (ready.jobs !== undefined && ready.jobs !== 'ok') {
    say(`the site answers; waiting for the background jobs (${ready.jobs})`);
    const isDone = (api: Answer) => api.ok && api.jobs === 'ok';
    if (!(await until(times.jobsMs ?? jobsMs, isDone))) return 1;
  }
  say('ok');
  return 0;
}
