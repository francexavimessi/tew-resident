import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  assertStorageKey,
  InvalidStorageKeyError,
  type StorageDriver,
  type StoredObject,
} from './driver';

/** Temporary files start with a dot, which no key segment can, so they are never listed or served. */
const TEMP_PREFIX = '.tmp-';

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR';
}

/**
 * Stores objects as files under `root` (UPLOADS_DIR; the `uploads` volume in containers).
 * A key maps to the path of its segments below the root. Writes go to a temporary file in the same
 * directory and are renamed into place, so a reader sees the old file or the new one, never half.
 */
export function createLocalStorageDriver(root: string): StorageDriver {
  const base = path.resolve(root);

  function pathOf(key: string): string {
    assertStorageKey(key);
    const full = path.join(base, ...key.split('/'));
    const relative = path.relative(base, full);
    // assertStorageKey already rules this out; checked again because it guards the file system.
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new InvalidStorageKeyError();
    }
    return full;
  }

  /** Removes directories left empty, from `dir` up to (not including) the root. */
  async function pruneEmptyParents(dir: string): Promise<void> {
    let current = dir;
    while (current !== base && current.startsWith(base + path.sep)) {
      try {
        await rmdir(current);
      } catch {
        return; // not empty, already gone, or not ours to remove
      }
      current = path.dirname(current);
    }
  }

  async function write(full: string, data: Uint8Array): Promise<void> {
    const dir = path.dirname(full);
    await mkdir(dir, { recursive: true });
    const temp = path.join(dir, `${TEMP_PREFIX}${randomUUID()}`);
    try {
      await writeFile(temp, data, { flag: 'wx' });
      await rename(temp, full);
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  return {
    async put(key, data) {
      const full = pathOf(key);
      try {
        await write(full, data);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        // A concurrent deletePrefix removed the directory between mkdir and rename: once more.
        await write(full, data);
      }
    },

    async open(key): Promise<StoredObject | null> {
      const full = pathOf(key);
      let handle;
      try {
        handle = await open(full, 'r');
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
      try {
        const stats = await handle.stat();
        if (!stats.isFile()) {
          await handle.close();
          return null;
        }
        return { size: stats.size, stream: handle.createReadStream() };
      } catch (error) {
        await handle.close();
        throw error;
      }
    },

    async read(key) {
      try {
        return await readFile(pathOf(key));
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },

    async list(prefix) {
      const dir = pathOf(prefix);
      let entries;
      try {
        entries = await readdir(dir, { recursive: true, withFileTypes: true });
      } catch (error) {
        if (isMissing(error)) return [];
        throw error;
      }
      return entries
        .filter((entry) => entry.isFile() && !entry.name.startsWith(TEMP_PREFIX))
        .map((entry) => path.relative(base, path.join(entry.parentPath, entry.name)))
        .map((relative) => relative.split(path.sep).join('/'))
        .sort();
    },

    async deletePrefix(prefix) {
      const full = pathOf(prefix);
      await rm(full, { recursive: true, force: true });
      await pruneEmptyParents(path.dirname(full));
    },
  };
}
