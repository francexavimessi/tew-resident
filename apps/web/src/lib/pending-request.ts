import { useState, useSyncExternalStore } from 'react';
import { z } from 'zod';

import { isWithinHours, readNote, removeNote, type StorageKind, writeNote } from './browser-store';

/**
 * A request whose email is not confirmed yet, so that the page comes back to the same step after a
 * reload, or after the phone closed the app that showed it (LINE) while somebody read the email.
 *
 * It holds the id of the request, the masked email and which room it is about: nothing that opens or
 * confirms anything. Never the code, a token or the address. The tab keeps one copy, and the
 * device another for a booking or a visit, both for PENDING_HOURS; the form itself waits on the
 * server. A lookup stays in the tab: it is quick to repeat, and the device may be shared.
 */
export type PendingKind = 'booking' | 'visit' | 'lookup';

/** Far longer than a code works. After it the link in the email still does, for its 24 hours. */
export const PENDING_HOURS = 2;

const pendingSchema = z.object({
  verificationId: z.uuid(),
  maskedEmail: z.string().max(300),
  /** When the last code was asked for, by the clock of this device, which also reads it. */
  codeSentAt: z.number(),
  /** What the page is about: a room number, or ''. */
  subject: z.string().max(100),
});
export type PendingRequest = z.output<typeof pendingSchema>;

const storedSchema = pendingSchema.extend({
  savedAt: z.number().refine(isWithinHours(PENDING_HOURS)),
});

const keyOf = (kind: PendingKind) => `tr_pending_${kind}`;
const storagesOf = (kind: PendingKind): readonly StorageKind[] =>
  kind === 'lookup' ? ['sessionStorage'] : ['sessionStorage', 'localStorage'];

export function savePending(kind: PendingKind, pending: PendingRequest): void {
  for (const storage of storagesOf(kind)) {
    writeNote(storage, keyOf(kind), { ...pending, savedAt: Date.now() });
  }
}

export function clearPending(kind: PendingKind): void {
  for (const storage of storagesOf(kind)) removeNote(storage, keyOf(kind));
}

/** The copy of this tab, else the one of the device. */
export function readPending(kind: PendingKind): PendingRequest | null {
  // Both are read, so both are removed once they are old.
  const [found] = storagesOf(kind)
    .map((storage) => readNote(storage, keyOf(kind), storedSchema))
    .filter((note) => note !== null);
  return found ?? null;
}

function createStore(kind: PendingKind, subject: string) {
  const listeners = new Set<() => void>();
  let current: PendingRequest | null | undefined;
  const set = (next: PendingRequest | null) => {
    current = next;
    if (next) savePending(kind, next);
    else clearPending(kind);
    for (const listener of listeners) listener();
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: () => {
      if (current === undefined) {
        const found = readPending(kind);
        current = found?.subject === subject ? found : null;
      }
      return current;
    },
    set,
  };
}

/** The waiting request about `subject`, and how to change it. Null in the server's HTML. */
export function usePendingRequest(kind: PendingKind, subject = '') {
  const [store] = useState(() => createStore(kind, subject));
  const pending = useSyncExternalStore(store.subscribe, store.get, () => null);
  return [pending, store.set] as const;
}
