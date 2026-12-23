import type { z } from 'zod';

/**
 * Small notes in the storage of the browser. Storage can be blocked or full: a note is then not
 * kept, and the page works without it. What is read back is checked, since anybody can edit it.
 */
export type StorageKind = 'sessionStorage' | 'localStorage';

function tryStorage<T>(kind: StorageKind, access: (storage: Storage) => T): T | undefined {
  try {
    return access(window[kind]);
  } catch {
    return undefined;
  }
}

export const writeNote = (kind: StorageKind, key: string, value: object): void =>
  void tryStorage(kind, (storage) => storage.setItem(key, JSON.stringify(value)));

export const removeNote = (kind: StorageKind, key: string): void =>
  void tryStorage(kind, (storage) => storage.removeItem(key));

/** Null, and the note is removed, when it does not fit `schema`. */
export function readNote<Schema extends z.ZodType>(
  kind: StorageKind,
  key: string,
  schema: Schema,
): z.output<Schema> | null {
  const note = tryStorage(kind, (storage) => {
    const text = storage.getItem(key);
    return text === null ? null : { value: JSON.parse(text) as unknown };
  });
  if (note === null) return null;
  const parsed = schema.safeParse(note?.value);
  if (parsed.success) return parsed.data;
  removeNote(kind, key);
  return null;
}

/** For a schema: a time at most `hours` ago. A clock that was set back does not count as old. */
export const isWithinHours = (hours: number) => (time: number) =>
  Date.now() - time < hours * 3_600_000;
