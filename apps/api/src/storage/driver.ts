import type { Readable } from 'node:stream';

/**
 * Where uploaded files and their variants live (plan A1: a local Docker volume now; an
 * S3-compatible driver can be added later behind the same interface).
 *
 * Keys are relative `/`-separated paths that the server builds itself, never from client input,
 * for example `room_photo/3f/3f0c…/w480.webp`. Every driver checks them with `assertStorageKey`
 * anyway, so a bad key can never reach outside the storage root (R6).
 */
export interface StorageDriver {
  /** Writes an object, replacing one with the same key. Readers never see a partial write. */
  put(key: string, data: Uint8Array): Promise<void>;
  /** Opens an object for streaming, or returns null when there is none. */
  open(key: string): Promise<StoredObject | null>;
  /** Reads a whole object, or returns null when there is none. */
  read(key: string): Promise<Buffer | null>;
  /** Keys of every object under `prefix/`, sorted. */
  list(prefix: string): Promise<string[]>;
  /**
   * What is stored under `prefix/`, by the last `/` of the keys (all variants of an upload are one
   * group), with the time of the last write. Counts writes that never finished too.
   */
  listGroups(prefix: string): Promise<StoredGroup[]>;
  /** Removes every object under `prefix/` (and `prefix` itself). Nothing there is not an error. */
  deletePrefix(prefix: string): Promise<void>;
}

export interface StoredGroup {
  /** For `deletePrefix`. */
  prefix: string;
  modifiedAt: Date;
}

export interface StoredObject {
  /** Bytes. */
  size: number;
  stream: Readable;
}

export class InvalidStorageKeyError extends Error {
  constructor() {
    // The key is not included: it may come from a request.
    super('Invalid storage key');
    this.name = 'InvalidStorageKeyError';
  }
}

/**
 * One path segment: lowercase letters, digits, `_`, `-` and `.`, not starting with `.`.
 * That rules out `.`, `..`, hidden names, separators, NUL, spaces and percent-encoding.
 */
const SEGMENT = /^[a-z0-9_-][a-z0-9_.-]{0,127}$/;
const MAX_SEGMENTS = 8;

export function isStorageKey(key: string): boolean {
  const segments = key.split('/');
  return segments.length <= MAX_SEGMENTS && segments.every((segment) => SEGMENT.test(segment));
}

export function assertStorageKey(key: string): void {
  if (!isStorageKey(key)) throw new InvalidStorageKeyError();
}
