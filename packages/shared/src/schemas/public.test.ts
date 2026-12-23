import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { MAX_BAHT, MAX_SATANG } from '../money';
import {
  MAX_CARD_AMENITIES,
  mediaRefSchema,
  ogImageSchema,
  PII_KEY_DENYLIST,
  PUBLIC_KEY_ALLOWLIST,
  PUBLIC_RESPONSE_SCHEMAS,
  publicRoomCardSchema,
  publicRoomDetailSchema,
  publicRoomsQuerySchema,
  publicRoomSuggestionsQuerySchema,
  publicRoomSuggestionsSchema,
} from './public';

const FILE_ID = '0b6f9c4e-1d2a-4c3b-9e8f-7a6b5c4d3e2f';

const card = {
  number: '301',
  typeCode: 'air',
  typeName: 'ห้องแอร์',
  sizeSqm: 24,
  rentSatang: 450_000,
  status: 'AVAILABLE',
  cover: { src: `/media/${FILE_ID}`, alt: 'ห้อง 301 ห้องแอร์ 24 ตร.ม.' },
  tags: ['ห้องมุม'],
  amenities: [{ code: 'air', label: 'เครื่องปรับอากาศ', icon: 'AirVent' }],
  moveInTotalSatang: 1_400_000,
} as const;

describe('publicRoomCardSchema', () => {
  it('accepts a card with amenities and the move-in total', () => {
    expect(publicRoomCardSchema.parse(card)).toEqual(card);
  });

  it('rejects any key it does not list, so a personal field can never slip through (R2)', () => {
    expect(() => publicRoomCardSchema.parse({ ...card, tenantName: 'x' })).toThrow();
    expect(() =>
      publicRoomCardSchema.parse({ ...card, cover: { ...card.cover, fileId: FILE_ID } }),
    ).toThrow();
  });

  it(`allows at most ${MAX_CARD_AMENITIES} amenities, each with an allowlisted icon`, () => {
    const amenity = card.amenities[0];
    expect(MAX_CARD_AMENITIES).toBe(4);
    expect(() =>
      publicRoomCardSchema.parse({ ...card, amenities: Array.from({ length: 5 }, () => amenity) }),
    ).toThrow();
    expect(() =>
      publicRoomCardSchema.parse({ ...card, amenities: [{ ...amenity, icon: 'wifi' }] }),
    ).toThrow();
  });

  it('needs whole, non-negative satang', () => {
    expect(() => publicRoomCardSchema.parse({ ...card, moveInTotalSatang: 10.5 })).toThrow();
    expect(() => publicRoomCardSchema.parse({ ...card, rentSatang: -1 })).toThrow();
  });
});

describe('media references', () => {
  it('point only at public media: a file id or the placeholder', () => {
    expect(mediaRefSchema.parse({ src: '/media/placeholder', alt: 'หอ' }).src).toBe(
      '/media/placeholder',
    );
    for (const src of [
      `/api/files/${FILE_ID}`,
      `/media/${FILE_ID}/w480`,
      '/media/../etc/passwd',
      `https://example.com/media/${FILE_ID}`,
    ]) {
      expect(() => mediaRefSchema.parse({ src, alt: 'x' }), src).toThrow();
    }
    expect(() => mediaRefSchema.parse({ src: '/media/placeholder', alt: '' })).toThrow();
  });

  it('og images are the og.jpg variant of a file or of the placeholder', () => {
    expect(ogImageSchema.parse(`/media/${FILE_ID}/og.jpg`)).toBe(`/media/${FILE_ID}/og.jpg`);
    expect(ogImageSchema.parse('/media/placeholder/og.jpg')).toBe('/media/placeholder/og.jpg');
    expect(() => ogImageSchema.parse(`/media/${FILE_ID}/w480`)).toThrow();
  });
});

describe('publicRoomDetailSchema', () => {
  it('has no room note: it is internal, for admins only (spec §2)', () => {
    expect(Object.keys(publicRoomDetailSchema.shape)).not.toContain('note');
  });

  it('needs a gallery with at least the cover', () => {
    const shape = publicRoomDetailSchema.shape;
    expect(() => shape.gallery.parse([])).toThrow();
    expect(
      shape.gallery.parse([
        { src: '/media/placeholder', alt: 'หอ', category: null, caption: null },
      ]),
    ).toHaveLength(1);
  });

  it('accepts only https tour links', () => {
    const { tourUrl } = publicRoomDetailSchema.shape;
    expect(tourUrl.parse('https://example.com/tour')).toBe('https://example.com/tour');
    expect(tourUrl.parse(null)).toBeNull();
    expect(() => tourUrl.parse('javascript:alert(1)')).toThrow();
    expect(() => tourUrl.parse('http://example.com/tour')).toThrow();
  });
});

describe('publicRoomsQuerySchema', () => {
  const parse = (query: Record<string, unknown>) => publicRoomsQuerySchema.safeParse(query);
  const fieldsOf = (query: Record<string, unknown>) => {
    const result = parse(query);
    expect(result.success).toBe(false);
    return Object.fromEntries(
      (result.error?.issues ?? []).map((issue) => [issue.path.join('.'), issue.message]),
    );
  };

  it('reads every filter, prices in baht', () => {
    expect(
      parse({ floor: '3', type: 'air', min: '3000', max: '5000', available: '1' }).data,
    ).toEqual({ floor: 3, type: 'air', min: 3000, max: 5000, available: true });
    expect(parse({ floor: '-1' }).data).toEqual({ floor: -1 });
  });

  it('treats empty values as unset and ignores parameters it does not know (view)', () => {
    expect(
      parse({ floor: '', type: '', min: '', max: '', available: '', view: 'plan' }).data,
    ).toEqual({});
  });

  it('rejects malformed values with a Thai message per field (QA-P1-PUB-02)', () => {
    const thai = /[฀-๿]/;
    const cases: [Record<string, unknown>, string][] = [
      [{ min: 'abc' }, 'min'],
      [{ min: '-1' }, 'min'],
      [{ min: '1e9' }, 'min'],
      [{ max: '4500.50' }, 'max'],
      [{ min: '123456789' }, 'min'],
      [{ available: '2' }, 'available'],
      [{ available: 'true' }, 'available'],
      [{ floor: 'two' }, 'floor'],
      [{ floor: ['1', '2'] }, 'floor'],
      [{ type: '<script>' }, 'type'],
      [{ type: 'x'.repeat(65) }, 'type'],
      [{ min: '5000', max: '3000' }, 'max'],
    ];
    for (const [query, field] of cases) {
      const fields = fieldsOf(query);
      expect(Object.keys(fields), JSON.stringify(query)).toEqual([field]);
      expect(fields[field], JSON.stringify(query)).toMatch(thai);
    }
  });

  it('accepts prices up to the most baht an integer satang column holds, and no more', () => {
    expect(MAX_BAHT * 100).toBeLessThanOrEqual(MAX_SATANG);
    expect(parse({ min: '21474836', max: '21474836' }).data).toEqual({
      min: 21_474_836,
      max: 21_474_836,
    });
    expect(fieldsOf({ min: '21474837' }).min).toMatch(/[฀-๿]/);
    expect(fieldsOf({ max: '99999999' }).max).toMatch(/[฀-๿]/);
  });

  it('accepts a max equal to the min', () => {
    expect(parse({ min: '4500', max: '4500' }).data).toEqual({ min: 4500, max: 4500 });
  });
});

describe('publicRoomSuggestionsQuerySchema', () => {
  const parse = (query: Record<string, unknown>) =>
    publicRoomSuggestionsQuerySchema.safeParse(query);

  it('defaults to 6 rooms and reads limit, exclude and type; empty values count as unset', () => {
    expect(parse({}).data).toEqual({ limit: 6 });
    expect(parse({ limit: '', exclude: '', type: '', other: 'x' }).data).toEqual({ limit: 6 });
    expect(parse({ limit: '12', exclude: 'A-101', type: 'air-24' }).data).toEqual({
      limit: 12,
      exclude: 'A-101',
      type: 'air-24',
    });
  });

  it.each([
    [{ limit: '0' }, 'limit'],
    [{ limit: '13' }, 'limit'],
    [{ limit: '-1' }, 'limit'],
    [{ limit: '1.5' }, 'limit'],
    [{ limit: 'abc' }, 'limit'],
    [{ limit: ['1', '2'] }, 'limit'],
    [{ exclude: '30 1' }, 'exclude'],
    [{ exclude: 'A'.repeat(11) }, 'exclude'],
    [{ exclude: ['101', '102'] }, 'exclude'],
    [{ type: '<script>' }, 'type'],
  ])('rejects %j with a Thai message for %s', (query, field) => {
    const issues = parse(query).error?.issues ?? [];
    expect(issues.map((issue) => issue.path.join('.'))).toEqual([field]);
    expect(issues[0]?.message).toMatch(/[฀-๿]/);
  });
});

describe('publicRoomSuggestionsSchema', () => {
  it('is a list of at most 12 strict room cards', () => {
    expect(publicRoomSuggestionsSchema.parse([card])).toEqual([card]);
    expect(() => publicRoomSuggestionsSchema.parse([{ ...card, note: 'x' }])).toThrow();
    expect(() =>
      publicRoomSuggestionsSchema.parse(Array.from({ length: 13 }, () => card)),
    ).toThrow();
  });
});

describe('PII guard on every public response schema (AC-4, R10)', () => {
  /** Every property path of a JSON schema, arrays as `*`. */
  function keyPaths(schema: unknown, prefix = ''): string[] {
    if (typeof schema !== 'object' || schema === null) return [];
    const node = schema as Record<string, unknown>;
    const paths: string[] = [];
    const properties = node.properties as Record<string, unknown> | undefined;
    for (const [key, child] of Object.entries(properties ?? {})) {
      const path = prefix ? `${prefix}.${key}` : key;
      paths.push(path, ...keyPaths(child, path));
    }
    if (node.items) paths.push(...keyPaths(node.items, prefix ? `${prefix}.*` : '*'));
    for (const key of ['anyOf', 'oneOf', 'allOf'] as const) {
      for (const option of (node[key] as unknown[] | undefined) ?? []) {
        paths.push(...keyPaths(option, prefix));
      }
    }
    return paths;
  }

  it('has no key that names a person, contact, slip, user or tenant, except the allowlist', () => {
    const flagged: string[] = [];
    for (const [name, schema] of Object.entries(PUBLIC_RESPONSE_SCHEMAS)) {
      const json = z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' });
      for (const path of new Set(keyPaths(json))) {
        if (PII_KEY_DENYLIST.test(path.split('.').at(-1) ?? '')) flagged.push(`${name}:${path}`);
      }
    }
    expect(flagged.filter((entry) => !PUBLIC_KEY_ALLOWLIST.has(entry))).toEqual([]);
    // The walker sees nested keys, and the allowlist has no stale entry.
    expect(flagged.sort()).toEqual([...PUBLIC_KEY_ALLOWLIST].sort());
  });

  it('closes every object, so unknown keys fail serialization instead of leaking', () => {
    for (const [name, schema] of Object.entries(PUBLIC_RESPONSE_SCHEMAS)) {
      const json = JSON.stringify(z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' }));
      const objects = json.match(/"type":"object"/g)?.length ?? 0;
      const closed = json.match(/"additionalProperties":false/g)?.length ?? 0;
      expect(closed, name).toBe(objects);
    }
  });
});
