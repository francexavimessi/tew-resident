import { mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { InvalidStorageKeyError, type StorageDriver } from './driver';
import { createLocalStorageDriver } from './local-driver';

let parent: string;
let root: string;
let storage: StorageDriver;

beforeEach(async () => {
  // The storage root sits inside `parent`, so a write that escaped the root would land in `parent`.
  parent = await mkdtemp(path.join(tmpdir(), 'tew-storage-test-'));
  root = path.join(parent, 'uploads');
  storage = createLocalStorageDriver(root);
});

afterEach(async () => {
  await rm(parent, { recursive: true, force: true });
});

async function allFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();
}

describe('local storage driver', () => {
  it('lists groups with the time of their last write, unfinished writes included', async () => {
    const [first, second] = ['room_photo/ab/id-1', 'room_photo/cd/id-2'];
    for (const name of ['w480.webp', 'w960.webp'])
      await storage.put(`${first}/${name}`, Buffer.from('x'));
    await storage.put(`${second}/w480.webp`, Buffer.from('x'));
    await storage.put('dorm_image/ef/id-3/w480.webp', Buffer.from('x'));
    const [old, newer, newest] = ['2027-01-01', '2027-01-02', '2027-01-03'].map((d) => new Date(d));
    await utimes(path.join(root, first, 'w480.webp'), newer!, newer!);
    await utimes(path.join(root, first, 'w960.webp'), old!, old!);
    await utimes(path.join(root, second, 'w480.webp'), old!, old!);
    await writeFile(path.join(root, second, '.tmp-1'), 'x');
    await utimes(path.join(root, second, '.tmp-1'), newest!, newest!);

    expect(await storage.listGroups('room_photo')).toEqual([
      { prefix: first, modifiedAt: newer },
      { prefix: second, modifiedAt: newest },
    ]);
    expect(await storage.listGroups('payment_slip')).toEqual([]);
  });

  it('writes, opens and reads an object', async () => {
    await storage.put('room_photo/ab/id-1/w480.webp', Buffer.from('hello'));

    expect((await storage.read('room_photo/ab/id-1/w480.webp'))?.toString()).toBe('hello');
    const opened = await storage.open('room_photo/ab/id-1/w480.webp');
    expect(opened?.size).toBe(5);
    expect(await text(opened!.stream)).toBe('hello');
  });

  it('returns null for an object that does not exist', async () => {
    expect(await storage.read('room_photo/ab/missing/w480.webp')).toBeNull();
    expect(await storage.open('room_photo/ab/missing/w480.webp')).toBeNull();
  });

  it('returns null when the key names a directory', async () => {
    await storage.put('room_photo/ab/id-1/w480.webp', Buffer.from('x'));
    expect(await storage.open('room_photo/ab/id-1')).toBeNull();
    expect(await storage.read('room_photo/ab/id-1')).toBeNull();
  });

  it('replaces an object and leaves no temporary file behind', async () => {
    await storage.put('cache/x/w480.webp', Buffer.from('first'));
    await storage.put('cache/x/w480.webp', Buffer.from('second'));

    expect((await storage.read('cache/x/w480.webp'))?.toString()).toBe('second');
    expect(await allFiles(root)).toEqual([path.join('cache', 'x', 'w480.webp')]);
  });

  it('lists the keys under a prefix', async () => {
    await storage.put('room_photo/ab/id-1/w480.webp', Buffer.from('1'));
    await storage.put('room_photo/ab/id-1/og.jpg', Buffer.from('2'));
    await storage.put('room_photo/ab/id-10/og.jpg', Buffer.from('3'));

    expect(await storage.list('room_photo/ab/id-1')).toEqual([
      'room_photo/ab/id-1/og.jpg',
      'room_photo/ab/id-1/w480.webp',
    ]);
    expect(await storage.list('room_photo/zz')).toEqual([]);
  });

  it('deletes everything under a prefix, but not a sibling that shares its first letters', async () => {
    await storage.put('room_photo/ab/id-1/w480.webp', Buffer.from('1'));
    await storage.put('room_photo/ab/id-1/og.jpg', Buffer.from('2'));
    await storage.put('room_photo/ab/id-10/og.jpg', Buffer.from('3'));

    await storage.deletePrefix('room_photo/ab/id-1');

    expect(await storage.list('room_photo')).toEqual(['room_photo/ab/id-10/og.jpg']);
  });

  it('removes directories left empty by a delete, up to the root', async () => {
    await storage.put('room_photo/ab/id-1/w480.webp', Buffer.from('1'));
    await storage.deletePrefix('room_photo/ab/id-1');

    expect(await readdir(root)).toEqual([]);
    expect((await stat(root)).isDirectory()).toBe(true);
  });

  it('ignores a delete of something that is not there', async () => {
    await expect(storage.deletePrefix('room_photo/ab/none')).resolves.toBeUndefined();
  });

  describe('keys are checked (R6: path traversal)', () => {
    const unsafe = [
      '',
      '/etc/passwd',
      '../outside',
      'room_photo/../../outside',
      'room_photo/./x',
      'room_photo//x',
      'room_photo/x/',
      '.hidden/x',
      'room_photo\\..\\x',
      'room_photo/x\0y',
      'room photo/x',
      'Room_Photo/x',
      'room_photo/%2e%2e/x',
    ];

    it.each(unsafe)('rejects %j for every operation', async (key) => {
      await expect(storage.put(key, Buffer.from('x'))).rejects.toThrow(InvalidStorageKeyError);
      await expect(storage.open(key)).rejects.toThrow(InvalidStorageKeyError);
      await expect(storage.read(key)).rejects.toThrow(InvalidStorageKeyError);
      await expect(storage.list(key)).rejects.toThrow(InvalidStorageKeyError);
      await expect(storage.deletePrefix(key)).rejects.toThrow(InvalidStorageKeyError);
    });

    it('never writes outside the root', async () => {
      await writeFile(path.join(parent, 'outside'), 'keep');
      for (const key of unsafe) {
        await storage.put(key, Buffer.from('x')).catch(() => undefined);
        await storage.deletePrefix(key).catch(() => undefined);
      }
      expect(await allFiles(parent)).toEqual(['outside']);
    });
  });
});
