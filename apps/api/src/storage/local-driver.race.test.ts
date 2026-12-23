import type * as FsPromises from 'node:fs/promises';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createLocalStorageDriver } from './local-driver';

// The real file system, with `rename` replaceable, to remove a directory at the worst moment.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof FsPromises>();
  return { ...actual, rename: vi.fn(actual.rename) };
});

const KEY = 'cache/placeholder/v1/w480.webp';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'tew-driver-race-test-'));
});

afterEach(async () => {
  vi.mocked(rename).mockClear();
  await rm(root, { recursive: true, force: true });
});

/** Before the next rename, removes the directory being written to, as a concurrent prune does. */
function pruneBeforeNextRename() {
  const { rename: realRename } = vi.mocked({ rename });
  const implementation = realRename.getMockImplementation()!;
  realRename.mockImplementationOnce(async (from, to) => {
    await rm(path.dirname(String(to)), { recursive: true, force: true });
    return implementation(from, to);
  });
}

it('writes again once when a prune removes the directory during a write', async () => {
  const storage = createLocalStorageDriver(root);
  pruneBeforeNextRename();
  await storage.put(KEY, Buffer.from('picture'));
  expect((await storage.read(KEY))?.toString()).toBe('picture');
  expect(rename).toHaveBeenCalledTimes(2);
});

it('gives up after the second try', async () => {
  const storage = createLocalStorageDriver(root);
  pruneBeforeNextRename();
  pruneBeforeNextRename();
  await expect(storage.put(KEY, Buffer.from('picture'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(rename).toHaveBeenCalledTimes(2);
});

it('does not repeat a write that failed for another reason', async () => {
  const storage = createLocalStorageDriver(root);
  vi.mocked(rename).mockRejectedValueOnce(Object.assign(new Error('full'), { code: 'ENOSPC' }));
  await expect(storage.put(KEY, Buffer.from('picture'))).rejects.toMatchObject({ code: 'ENOSPC' });
  expect(rename).toHaveBeenCalledTimes(1);
});
