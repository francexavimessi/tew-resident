import type { Database } from '../db/client';
import type { Dispatcher } from '../modules/notifications/dispatcher';
import { createFilesService, type FilesLogger } from '../modules/files/service';
import type { StorageDriver } from '../storage/driver';
import { holdSweep } from './hold-sweep';
import { housekeeping } from './housekeeping';
import { invariantCheck } from './invariant-check';
import type { Job } from './job';
import { verificationSweep } from './verification-sweep';

export interface JobDeps {
  db: Database;
  storage: StorageDriver;
  dispatcher: Dispatcher;
  log: FilesLogger;
}

/** Every background job, for the worker and for `jobs run`. */
export function createJobs({ db, storage, dispatcher, log }: JobDeps): Job[] {
  const storedFiles = createFilesService({ db, storage, log });
  return [
    holdSweep,
    { name: 'notification-dispatch', command: 'dispatch', dispatcher },
    verificationSweep(db, storedFiles),
    housekeeping({ db, storage, storedFiles }),
    invariantCheck(db),
  ];
}
