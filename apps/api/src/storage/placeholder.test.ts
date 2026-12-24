import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';

import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { png } from '../../test/fixtures/files';
import type { StorageDriver } from './driver';
import { createLocalStorageDriver } from './local-driver';
import {
  getPlaceholder,
  PLACEHOLDER_CACHE_PREFIX,
  placeholderCacheKey,
  placeholderSvg,
  type PlaceholderSource,
  renderPlaceholder,
} from './placeholder';

const VERSION = {
  dormName: 'หอพักทดสอบ',
  logoFileId: null,
  updatedAt: new Date('2026-12-01T00:00:00Z'),
};

describe('placeholderSvg', () => {
  const linesOf = (name: string) =>
    [
      ...placeholderSvg(name, { width: 960, height: 720, logo: null }).matchAll(
        />([^<>]+)<\/text>/g,
      ),
    ].map(([, line]) => line);

  it('draws a long name in two lines, split between words, and a short one in one', () => {
    expect(linesOf('หอพักฟ้าใส')).toEqual(['หอพักฟ้าใส']);
    const long = 'หอพักสวัสดีมีสุข อพาร์ตเมนต์และห้องเช่ารายเดือน สาขามหาวิทยาลัยเชียงใหม่';
    const lines = linesOf(long);
    expect(lines).toHaveLength(2);
    expect(lines.join('').replaceAll(' ', '')).toBe(long.replaceAll(' ', ''));
  });

  it('leaves out emoji, which one colour turns into a blot', () => {
    expect(linesOf('หอพักฟ้าใส 🏠❤️')).toEqual(['หอพักฟ้าใส']);
    expect(linesOf('🏠')).toEqual([]);
  });

  it('writes the dorm name as text, escaped', () => {
    const svg = placeholderSvg('บ้าน <A> & "B"', { width: 960, height: 720, logo: null });
    expect(svg).toContain('บ้าน &lt;A&gt; &amp; &quot;B&quot;');
    expect(svg).not.toContain('<A>');
  });

  it('leaves the name out when the profile has none', () => {
    expect(placeholderSvg('  ', { width: 960, height: 720, logo: null })).not.toContain('<text');
  });
});

describe('renderPlaceholder', () => {
  it.each([
    ['w480.webp', 'webp', 480, 360],
    ['w960.avif', 'heif', 960, 720],
    ['w1600.webp', 'webp', 1600, 1200],
    ['og.jpg', 'jpeg', 1200, 630],
  ] as const)('renders %s as %s at %i×%i', async (variant, format, width, height) => {
    const data = await renderPlaceholder({ dormName: 'หอพักทดสอบ', logo: null }, variant);
    expect(await sharp(data).metadata()).toMatchObject({ format, width, height });
  });

  it('changes with the dorm name', async () => {
    const first = await renderPlaceholder({ dormName: 'หอพักแรก', logo: null }, 'w480.webp');
    const second = await renderPlaceholder({ dormName: 'หอพักที่สอง', logo: null }, 'w480.webp');
    expect(first.equals(second)).toBe(false);
  });

  it('draws the logo when there is one', async () => {
    const without = await renderPlaceholder({ dormName: 'หอพัก', logo: null }, 'og.jpg');
    const withLogo = await renderPlaceholder({ dormName: 'หอพัก', logo: await png() }, 'og.jpg');
    expect(without.equals(withLogo)).toBe(false);
  });

  it('renders without a name or logo', async () => {
    const data = await renderPlaceholder({ dormName: '', logo: null }, 'w480.webp');
    expect((await sharp(data).metadata()).width).toBe(480);
  });

  it('ignores a logo it cannot decode', async () => {
    const data = await renderPlaceholder(
      { dormName: 'หอพัก', logo: Buffer.from('not a picture') },
      'w480.webp',
    );
    expect((await sharp(data).metadata()).width).toBe(480);
  });
});

describe('placeholderCacheKey', () => {
  it('is stable for the same profile', () => {
    expect(placeholderCacheKey(VERSION)).toBe(placeholderCacheKey({ ...VERSION }));
    expect(placeholderCacheKey(VERSION)).toMatch(/^[0-9a-f]{16,}$/);
  });

  it.each([
    ['updatedAt', { updatedAt: new Date('2026-12-02T00:00:00Z') }],
    ['dormName', { dormName: 'หอพักใหม่' }],
    ['logoFileId', { logoFileId: '0b0e7d8c-1d61-4a43-9a4b-3d1f0a6a7a10' }],
  ])('changes with %s', (_field, change) => {
    expect(placeholderCacheKey({ ...VERSION, ...change })).not.toBe(placeholderCacheKey(VERSION));
  });
});

describe('getPlaceholder (disk cache)', () => {
  let root: string;
  let storage: StorageDriver;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'tew-placeholder-test-'));
    storage = createLocalStorageDriver(root);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function source(version = VERSION): PlaceholderSource {
    return { version, loadLogo: () => Promise.resolve(null) };
  }

  it('stores the rendered picture under its cache key and serves it from there next time', async () => {
    const first = await getPlaceholder(storage, source(), 'w480.webp');
    const key = `${PLACEHOLDER_CACHE_PREFIX}/${placeholderCacheKey(VERSION)}/w480.webp`;
    expect(await storage.list(PLACEHOLDER_CACHE_PREFIX)).toEqual([key]);
    expect((await sharp(await buffer(first.object.stream)).metadata()).width).toBe(480);

    // Whatever is cached is what gets served.
    await storage.put(key, Buffer.from('cached bytes'));
    const second = await getPlaceholder(storage, source(), 'w480.webp');
    expect((await buffer(second.object.stream)).toString()).toBe('cached bytes');
    expect(second.etag).toBe(first.etag);
  });

  it('renders again and drops the old pictures when the profile changes', async () => {
    const before = await getPlaceholder(storage, source(), 'w480.webp');
    await buffer(before.object.stream);

    const changed = { ...VERSION, dormName: 'หอพักใหม่', updatedAt: new Date() };
    const after = await getPlaceholder(storage, source(changed), 'w480.webp');
    await buffer(after.object.stream);

    expect(after.etag).not.toBe(before.etag);
    expect(await storage.list(PLACEHOLDER_CACHE_PREFIX)).toEqual([
      `${PLACEHOLDER_CACHE_PREFIX}/${placeholderCacheKey(changed)}/w480.webp`,
    ]);
  });

  it('renders once for requests that miss the cache at the same time', async () => {
    let renders = 0;
    const counting: PlaceholderSource = {
      version: VERSION,
      loadLogo: () => {
        renders += 1;
        return Promise.resolve(null);
      },
    };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => getPlaceholder(storage, counting, 'w480.webp')),
    );
    expect(renders).toBe(1);
    // Every request still gets its own complete stream.
    const bodies = await Promise.all(results.map(({ object }) => buffer(object.stream)));
    for (const [index, body] of bodies.entries()) {
      expect(body.length).toBe(results[index]?.object.size);
      expect(body.equals(bodies[0]!)).toBe(true);
    }
    // Another size is another picture.
    await buffer((await getPlaceholder(storage, counting, 'og.jpg')).object.stream);
    expect(renders).toBe(2);
  });

  it('tries again after a failed render', async () => {
    const failing = { version: VERSION, loadLogo: () => Promise.reject(new Error('no logo')) };
    await expect(getPlaceholder(storage, failing, 'w480.webp')).rejects.toThrow('no logo');
    const { object } = await getPlaceholder(storage, source(), 'w480.webp');
    expect((await buffer(object.stream)).length).toBe(object.size);
  });

  it('serves the picture even when old versions cannot be removed', async () => {
    await storage.put(`${PLACEHOLDER_CACHE_PREFIX}/old/w480.webp`, Buffer.from('old'));
    const stubborn: StorageDriver = {
      ...storage,
      deletePrefix: () => Promise.reject(new Error('directory not empty')),
    };
    const { object } = await getPlaceholder(stubborn, source(), 'w480.webp');
    expect((await buffer(object.stream)).length).toBe(object.size);
  });

  it('loads the logo only when it has to render', async () => {
    let loads = 0;
    const counting: PlaceholderSource = {
      version: VERSION,
      loadLogo: () => {
        loads += 1;
        return Promise.resolve(null);
      },
    };
    await buffer((await getPlaceholder(storage, counting, 'og.jpg')).object.stream);
    await buffer((await getPlaceholder(storage, counting, 'og.jpg')).object.stream);
    expect(loads).toBe(1);
  });
});
