import { mkdtemp, readdir, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { sql } from 'drizzle-orm';
import { afterEach, beforeEach } from 'vitest';

import { settings } from '../src/db/schema';
import type { LockedJob } from '../src/jobs/job';
import { createJobs } from '../src/jobs/registry';
import { type JobRun, runJob, type RunJobOptions } from '../src/jobs/run-job';
import { createLogger } from '../src/log';
import {
  createFilesService,
  type FileRow,
  type FilesService,
  type UploadRequest,
} from '../src/modules/files/service';
import type { StorageDriver } from '../src/storage/driver';
import { createLocalStorageDriver } from '../src/storage/local-driver';
import type { TestDb } from './db';
import { pdf } from './fixtures/files';
import { createTestNotifications, type TestNotifications } from './mail-capture';

export interface JobsClient {
  /** A folder of this test alone. */
  readonly uploads: string;
  readonly storage: StorageDriver;
  readonly files: FilesService;
  readonly notifications: TestNotifications;
  /** What the jobs logged so far, as JSON lines. */
  logs(): string;
  /** The jobs of the worker on this database and folder. */
  jobs(): ReturnType<typeof createJobs>;
  job(name: string): LockedJob;
  run(name: string, options?: Partial<RunJobOptions>): Promise<JobRun>;
  /** The counts of a run that must have worked. */
  details(name: string): Promise<Record<string, number | string>>;
  /** Paths of every file in the folder, without the marks of databases. */
  stored(): Promise<string[]>;
  /** Stores an upload with its row; without `data` a small PDF. */
  upload(kind: UploadRequest['kind'], data?: Buffer): Promise<FileRow>;
  /** As if these stored files had been written this many hours ago. */
  ageStored(file: Pick<FileRow, 'storageKey'>, hours: number): Promise<void>;
}

/** Call once at the top of a test file, after useTestDb. */
export function useJobs(t: TestDb): JobsClient {
  let uploads: string;
  let storage: StorageDriver;
  let files: FilesService;
  let notifications: TestNotifications;
  let lines: string[];

  beforeEach(async () => {
    uploads = await mkdtemp(path.join(tmpdir(), 'tew-jobs-test-'));
    storage = createLocalStorageDriver(uploads);
    files = createFilesService({ db: t.db, storage });
    notifications = createTestNotifications(t.db);
    lines = [];
  });
  afterEach(() => rm(uploads, { recursive: true, force: true }));

  const log = createLogger({
    level: 'trace',
    destination: { write: (line: string) => void lines.push(line) },
  });

  const client: JobsClient = {
    get uploads() {
      return uploads;
    },
    get storage() {
      return storage;
    },
    get files() {
      return files;
    },
    get notifications() {
      return notifications;
    },
    logs: () => lines.join(''),
    jobs: () => createJobs({ db: t.db, storage, dispatcher: notifications, log }),
    job(name) {
      const job = client.jobs().find((known) => known.name === name);
      if (!job || 'dispatcher' in job) throw new Error(`no such job: ${name}`);
      return job;
    },
    run: (name, options) =>
      runJob(t.db, client.job(name), {
        signal: new AbortController().signal,
        log,
        record: true,
        ...options,
      }),
    async details(name) {
      const run = await client.run(name);
      if (run.status !== 'done') throw new Error(`${name}: ${run.status}`);
      return run.outcome.details;
    },
    async stored() {
      const entries = await readdir(uploads, { recursive: true, withFileTypes: true });
      return entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(uploads, path.join(entry.parentPath, entry.name)))
        .filter((file) => !file.startsWith('databases/'))
        .sort();
    },
    upload: (kind, data = pdf()) => files.upload({ kind, data }),
    async ageStored({ storageKey }, hours) {
      const folder = path.join(uploads, storageKey);
      const time = new Date(Date.now() - hours * 3_600_000);
      for (const name of await readdir(folder)) await utimes(path.join(folder, name), time, time);
    },
  };
  return client;
}

/** As if migrations had made this database so many days ago. */
export const ageDatabase = (t: TestDb, days: number) =>
  t.db.update(settings).set({ createdAt: sql`now() - make_interval(days => ${days})` });
