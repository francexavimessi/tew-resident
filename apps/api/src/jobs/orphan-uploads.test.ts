import { describe, expect, it } from 'vitest';

import { reasonToKeep } from './orphan-uploads';

const databaseSince = new Date('2027-01-01T00:00:00Z');
const orphans = (count: number, modifiedAt = new Date('2027-02-01T00:00:00Z')) =>
  Array.from({ length: count }, (_, index) => ({
    prefix: `room_photo/00/${index}`,
    modifiedAt,
  }));
const base = { isShared: false, databaseSince };

describe('reasonToKeep', () => {
  it('lets a few leftovers of this database go', () => {
    expect(reasonToKeep({ ...base, known: 5, orphans: orphans(5) })).toBeNull();
    expect(reasonToKeep({ ...base, known: 90, orphans: orphans(10) })).toBeNull();
  });

  it('keeps everything when another database uses the folder', () => {
    expect(reasonToKeep({ ...base, isShared: true, known: 90, orphans: orphans(1) })).toBe(
      'another-database',
    );
  });

  it('keeps everything when one upload is older than the database', () => {
    const [old] = orphans(1, new Date('2026-12-31T23:59:59Z'));
    expect(reasonToKeep({ ...base, known: 90, orphans: [...orphans(1), old!] })).toBe(
      'older-than-database',
    );
  });

  it.each([
    [0, 1],
    [1, 2],
    [5, 6],
    [89, 11],
  ])('keeps everything when %i uploads have a row and %i have none', (known, count) => {
    expect(reasonToKeep({ ...base, known, orphans: orphans(count) })).toBe('too-many');
  });
});
