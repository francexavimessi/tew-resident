import AxeBuilder from '@axe-core/playwright';
import { type APIRequestContext, expect } from '@playwright/test';

import type { PublicRoomDetail } from '../packages/shared/src/schemas/public.ts';
import { allRooms, publicRoom } from './support/api.ts';
import { withE2eDb } from './support/db.ts';
import { expectedDorm } from './support/seed-config.ts';
import { BASE_URL, INDEXABLE_API_URL, INDEXABLE_BASE_URL } from './support/stack.ts';
import { test } from './support/test.ts';

/**
 * SEO of the public pages (plan T10): metadata in the server HTML (AC-34), sitemap and robots in
 * both SITE_INDEXABLE modes (AC-35), JSON-LD (AC-36), og:image (AC-43) and alt text (AC-37).
 * Pages are read as raw HTML with `request`, as a crawler sees them (no JavaScript).
 */

const USER_AGENTS = {
  browser:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'LINE in-app browser':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0',
  Googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
} as const;

const DISALLOWED = [
  '/admin',
  '/resident',
  '/my',
  '/api',
  '/login',
  '/forgot-password',
  '/reset-password',
  '/set-password',
  '/change-password',
  '/verify',
  '/visit',
  '/rooms/*/book',
];

function decode(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function attributes(tag: string): Record<string, string> {
  return Object.fromEntries(
    [...tag.matchAll(/([a-zA-Z:-]+)="([^"]*)"/g)].map(([, name, value]) => [
      name ?? '',
      decode(value ?? ''),
    ]),
  );
}

interface Head {
  lang: string | undefined;
  title: string | undefined;
  /** content of <meta name|property="…"> by name, in the first <head> of the response */
  meta: Map<string, string[]>;
  canonical: string | undefined;
}

/** What a crawler that does not run JavaScript finds in the <head> of the server HTML. */
function readHead(html: string): Head {
  const head = /<head>([\s\S]*?)<\/head>/.exec(html)?.[1] ?? '';
  const meta = new Map<string, string[]>();
  for (const [tag] of head.matchAll(/<meta\s[^>]*>/g)) {
    const { name, property, content } = attributes(tag);
    const key = name ?? property;
    if (key && content !== undefined) meta.set(key, [...(meta.get(key) ?? []), content]);
  }
  const canonical = [...head.matchAll(/<link\s[^>]*>/g)]
    .map(([tag]) => attributes(tag))
    .find((link) => link.rel === 'canonical')?.href;
  const title = /<title>([\s\S]*?)<\/title>/.exec(head)?.[1];
  return {
    lang: /<html\s[^>]*lang="([^"]+)"/.exec(html)?.[1],
    title: title === undefined ? undefined : decode(title),
    meta,
    canonical,
  };
}

async function html(
  request: APIRequestContext,
  url: string,
  userAgent: string = USER_AGENTS.browser,
): Promise<string> {
  const response = await request.get(url, { headers: { 'user-agent': userAgent } });
  expect(response.status(), `GET ${url}`).toBe(200);
  return response.text();
}

function one(head: Head, key: string): string {
  const values = head.meta.get(key) ?? [];
  expect(values, `<meta ${key}>`).toHaveLength(1);
  return values[0] ?? '';
}

function jsonLd(page: string): Record<string, unknown>[] {
  return [...page.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(
    ([, json]) => {
      expect(json).not.toContain('<');
      return JSON.parse(json ?? '') as Record<string, unknown>;
    },
  );
}

/** Same URL whatever Next does with the trailing slash of the origin. */
function sameUrl(actual: string | undefined, path: string, base = BASE_URL): void {
  expect(actual).toBeDefined();
  expect(new URL(actual ?? '').href).toBe(new URL(path, base).href);
}

function baht(satang: number): string {
  return (satang / 100).toLocaleString('en-US');
}

async function roomWithStatus(
  request: APIRequestContext,
  pick: (status: string) => boolean,
): Promise<PublicRoomDetail> {
  const room = (await allRooms(request)).find((r) => pick(r.status));
  if (!room) throw new Error('the seeded dorm has no such room');
  return publicRoom(request, room.number);
}

test.describe('AC-34: title, description, canonical, Open Graph and Twitter card in the HTML', () => {
  test('every public page, for a browser, LINE and a crawler, in the first <head>', async ({
    request,
  }) => {
    const dorm = await expectedDorm();
    const available = await roomWithStatus(request, (s) => s === 'AVAILABLE');
    const taken = await roomWithStatus(request, (s) => s !== 'AVAILABLE');
    const type = dorm.config.roomTypes[0]?.code ?? 'x';
    const floor = dorm.floors[0]?.number ?? 1;

    const pages: [string, string][] = [
      ['/', '/'],
      ['/rooms', '/rooms'],
      [`/rooms?view=plan&floor=${floor}&type=${type}&available=1`, '/rooms'],
      [`/rooms/${available.number}`, `/rooms/${available.number}`],
      [`/rooms/${taken.number}`, `/rooms/${taken.number}`],
      ['/privacy', '/privacy'],
    ];

    for (const [name, userAgent] of Object.entries(USER_AGENTS)) {
      const titles = new Map<string, string>();
      const descriptions = new Map<string, string>();
      for (const [path, canonical] of pages) {
        const head = readHead(await html(request, path, userAgent));
        const where = `${path} for ${name}`;

        expect(head.lang, where).toBe('th');
        expect(head.title, where).toBeTruthy();
        const description = one(head, 'description');
        expect(description, where).toBeTruthy();
        sameUrl(head.canonical, canonical);
        sameUrl(one(head, 'og:url'), canonical);
        expect(one(head, 'og:title'), where).toBe(head.title);
        expect(one(head, 'og:description'), where).toBe(description);
        expect(one(head, 'og:locale'), where).toBe('th_TH');
        expect(one(head, 'og:type'), where).toBe('website');
        const image = new URL(one(head, 'og:image'));
        expect(image.origin, where).toBe(new URL(BASE_URL).origin);
        expect(image.pathname, where).toMatch(/^\/media\/[^/]+\/og\.jpg$/);
        expect(one(head, 'twitter:card'), where).toBe('summary_large_image');
        expect(one(head, 'twitter:title'), where).toBe(head.title);
        expect(one(head, 'twitter:image'), where).toBe(one(head, 'og:image'));
        // Every page names the dorm.
        expect(`${head.title} ${description}`, where).toContain(dorm.config.dorm.name);

        if (canonical !== path) continue; // a filtered /rooms shares the title of /rooms
        titles.set(path, head.title ?? '');
        descriptions.set(path, description);
      }
      expect(new Set(titles.values()).size, `unique titles for ${name}`).toBe(titles.size);
      expect(new Set(descriptions.values()).size, `unique descriptions for ${name}`).toBe(
        descriptions.size,
      );
    }
  });

  test('AC-18: /rooms/<number in another letter case> has the stored number as canonical', async ({
    request,
  }) => {
    const number = 'CASE-1';
    await withE2eDb((db) =>
      db.query(
        `INSERT INTO rooms (floor_id, number, room_type_id, size_sqm, monthly_rent_satang, deposit_satang)
         SELECT f.id, $1, t.id, 20, 300000, 600000
         FROM floors f, room_types t
         WHERE f.archived_at IS NULL AND t.archived_at IS NULL
         ORDER BY f.number, t.code LIMIT 1`,
        [number],
      ),
    );
    try {
      const page = await html(request, '/rooms/case-1');
      const head = readHead(page);
      sameUrl(head.canonical, `/rooms/${number}`);
      sameUrl(one(head, 'og:url'), `/rooms/${number}`);
      expect(jsonLd(page)[0]?.url).toBe(new URL(`/rooms/${number}`, BASE_URL).href);
      expect(page).toContain(`href="/rooms/${number}/book"`);

      const book = readHead(await html(request, '/rooms/case-1/book'));
      expect(book.title).toBe(`จองห้อง ${number}`);
      sameUrl(book.canonical, `/rooms/${number}/book`);
    } finally {
      await withE2eDb((db) => db.query('DELETE FROM rooms WHERE number = $1', [number]));
    }
  });

  test('the descriptions say where the dorm is and what it costs', async ({ request }) => {
    const dorm = await expectedDorm();
    const district = dorm.config.dorm.address?.district;
    if (!district) throw new Error('the seed config has no district');
    const rents = dorm.rooms.map((room) => room.rentSatang);
    const room = await roomWithStatus(request, (s) => s === 'AVAILABLE');

    const home = readHead(await html(request, '/'));
    expect(home.title).toContain(`${baht(Math.min(...rents))} บาท/เดือน`);
    expect(one(home, 'description')).toContain(district);

    const rooms = readHead(await html(request, '/rooms'));
    expect(one(rooms, 'description')).toContain(district);
    expect(one(rooms, 'description')).toContain(
      `${baht(Math.min(...rents))}–${baht(Math.max(...rents))} บาท`,
    );

    const detail = readHead(await html(request, `/rooms/${room.number}`));
    expect(detail.title).toContain(`ห้อง ${room.number} `);
    expect(detail.title).toContain(`${baht(room.rentSatang)} บาท/เดือน`);
    expect(one(detail, 'description')).toContain(district);
  });
});

test.describe('AC-35: sitemap', () => {
  test('lists /, /rooms, /privacy and every room of the API, as full URLs with lastmod', async ({
    request,
  }) => {
    const dorm = await expectedDorm();
    const response = await request.get('/sitemap.xml');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('xml');
    const xml = await response.text();

    const entries = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, entry]) => ({
      loc: /<loc>([^<]+)<\/loc>/.exec(entry ?? '')?.[1],
      lastmod: /<lastmod>([^<]+)<\/lastmod>/.exec(entry ?? '')?.[1],
    }));
    for (const entry of entries) {
      expect(Date.parse(entry.lastmod ?? ''), `lastmod of ${entry.loc}`).not.toBeNaN();
    }

    const api = await request.get('/api/public/sitemap');
    const { rooms } = ((await api.json()) as { data: { rooms: { number: string }[] } }).data;
    expect(rooms.map((room) => room.number).sort()).toEqual(
      dorm.rooms.map((room) => room.number).sort(),
    );
    const expected = [
      '/',
      '/rooms',
      '/privacy',
      ...rooms.map((room) => `/rooms/${encodeURIComponent(room.number)}`),
    ].map((path) => new URL(path, BASE_URL).href);
    expect(entries.map((entry) => new URL(entry.loc ?? '').href).sort()).toEqual(expected.sort());
    expect(entries.filter((entry) => entry.loc?.endsWith('/book'))).toEqual([]);
  });

  test('has a room added to the database on the next fetch, and drops it once gone', async ({
    request,
  }) => {
    const number = 'SEO-1';
    const loc = `<loc>${new URL(`/rooms/${number}`, BASE_URL).href}</loc>`;
    expect(await (await request.get('/sitemap.xml')).text()).not.toContain(loc);

    await withE2eDb((db) =>
      db.query(
        `INSERT INTO rooms (floor_id, number, room_type_id, size_sqm, monthly_rent_satang, deposit_satang)
         SELECT f.id, $1, t.id, 20, 300000, 600000
         FROM floors f, room_types t
         WHERE f.archived_at IS NULL AND t.archived_at IS NULL
         ORDER BY f.number, t.code LIMIT 1`,
        [number],
      ),
    );
    try {
      expect(await (await request.get('/sitemap.xml')).text()).toContain(loc);
    } finally {
      await withE2eDb((db) => db.query('DELETE FROM rooms WHERE number = $1', [number]));
    }
    expect(await (await request.get('/sitemap.xml')).text()).not.toContain(loc);
  });
});

function robotsLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

test.describe('AC-35, R10: robots.txt and noindex with SITE_INDEXABLE=false (the default)', () => {
  test('robots.txt blocks the whole site and the API says it is not indexable', async ({
    request,
  }) => {
    const response = await request.get('/robots.txt');
    expect(response.status()).toBe(200);
    expect(robotsLines(await response.text())).toEqual(['User-Agent: *', 'Disallow: /']);

    const site = await request.get('/api/public/site');
    expect(((await site.json()) as { data: { indexable: boolean } }).data.indexable).toBe(false);
  });

  test('every public page and the booking step are noindex', async ({ request }) => {
    const room = await roomWithStatus(request, (s) => s === 'AVAILABLE');
    for (const path of [
      '/',
      '/rooms',
      `/rooms/${room.number}`,
      '/privacy',
      `/rooms/${room.number}/book`,
    ]) {
      const head = readHead(await html(request, path));
      expect(head.meta.get('robots'), path).toEqual(['noindex, nofollow']);
    }
  });
});

test.describe('AC-35: robots.txt and noindex with SITE_INDEXABLE=true', () => {
  test.skip(
    !INDEXABLE_BASE_URL,
    'needs E2E_INDEXABLE_BASE_URL: a stack whose API has SITE_INDEXABLE=true',
  );
  const base = INDEXABLE_BASE_URL ?? '';

  test('robots.txt allows the public pages, blocks every private path and names the sitemap', async ({
    request,
  }) => {
    // The one switch: this web app has no setting of its own, its API says the site is indexable.
    const site = await request.get(`${INDEXABLE_API_URL ?? ''}/api/public/site`);
    expect(((await site.json()) as { data: { indexable: boolean } }).data.indexable).toBe(true);

    const response = await request.get(`${base}/robots.txt`);
    expect(response.status()).toBe(200);
    const lines = robotsLines(await response.text());
    expect(lines[0]).toBe('User-Agent: *');
    expect(lines.filter((line) => line.startsWith('Allow: '))).toEqual([
      'Allow: /',
      'Allow: /rooms',
      'Allow: /privacy',
    ]);
    expect(lines.filter((line) => line.startsWith('Disallow: '))).toEqual(
      DISALLOWED.map((path) => `Disallow: ${path}`),
    );
    expect(lines).not.toContain('Disallow: /');
    expect(lines.some((line) => /^Disallow: \/media/.test(line))).toBe(false);
    expect(lines).toContain(`Sitemap: ${new URL('/sitemap.xml', base).href}`);
  });

  test('the public pages have no noindex, but the booking step still has', async ({ request }) => {
    const room = await roomWithStatus(request, (s) => s === 'AVAILABLE');
    for (const path of ['/', '/rooms', `/rooms/${room.number}`, '/privacy']) {
      const head = readHead(await html(request, `${base}${path}`));
      expect(head.meta.get('robots'), path).toBeUndefined();
      sameUrl(head.canonical, path, base);
    }
    const book = readHead(await html(request, `${base}/rooms/${room.number}/book`));
    expect(book.meta.get('robots')).toEqual(['noindex, nofollow']);
  });
});

test.describe('AC-36: JSON-LD', () => {
  test('/ is the dorm as a LodgingBusiness', async ({ request }) => {
    const dorm = await expectedDorm();
    const { config } = dorm;
    const rents = dorm.rooms.map((room) => room.rentSatang);
    const min = Math.min(...rents);
    const max = Math.max(...rents);

    const [ld, ...rest] = jsonLd(await html(request, '/'));
    expect(rest).toEqual([]);
    expect(ld).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'LodgingBusiness',
      '@id': new URL('/#lodging', BASE_URL).href,
      name: config.dorm.name,
      url: new URL('/', BASE_URL).href,
      address: { '@type': 'PostalAddress', addressCountry: 'TH' },
      priceRange: min === max ? `฿${baht(min)}` : `฿${baht(min)}–฿${baht(max)}`,
    });
    expect(ld?.description).toBeTruthy();
    if (config.dorm.phone) expect(ld?.telephone).toBe(config.dorm.phone);
    if (config.dorm.geo) {
      expect(ld?.geo).toEqual({
        '@type': 'GeoCoordinates',
        latitude: config.dorm.geo.lat,
        longitude: config.dorm.geo.lng,
      });
    }
    expect(Array.isArray(ld?.image)).toBe(true);
    for (const image of ld?.image as string[])
      expect(image.startsWith(`${BASE_URL}/media/`)).toBe(true);
  });

  test('a room is a Product (Room) with an Offer in THB per month, in stock only when free', async ({
    request,
  }) => {
    for (const room of [
      await roomWithStatus(request, (s) => s === 'AVAILABLE'),
      await roomWithStatus(request, (s) => s !== 'AVAILABLE'),
    ]) {
      const [ld, ...rest] = jsonLd(await html(request, `/rooms/${room.number}`));
      expect(rest).toEqual([]);
      const page = new URL(`/rooms/${room.number}`, BASE_URL).href;
      expect(ld).toMatchObject({
        '@context': 'https://schema.org',
        '@type': 'Product',
        additionalType: 'https://schema.org/Room',
        name: `ห้อง ${room.number} ${room.typeName}`,
        url: page,
        image: expect.arrayContaining([new URL(room.ogImage, BASE_URL).href]),
        additionalProperty: [
          { '@type': 'PropertyValue', name: 'ขนาดห้อง', value: room.sizeSqm, unitCode: 'MTK' },
          { '@type': 'PropertyValue', name: 'ชั้น', value: room.floor.label },
        ],
        offers: {
          '@type': 'Offer',
          price: `${room.rentSatang / 100}.00`,
          priceCurrency: 'THB',
          priceSpecification: {
            '@type': 'UnitPriceSpecification',
            price: `${room.rentSatang / 100}.00`,
            priceCurrency: 'THB',
            unitCode: 'MON',
          },
          availability:
            room.status === 'AVAILABLE'
              ? 'https://schema.org/InStock'
              : 'https://schema.org/OutOfStock',
          seller: { '@id': new URL('/#lodging', BASE_URL).href },
        },
      });
    }
  });
});

test.describe('AC-43: og:image', () => {
  test('a room page shows the room’s cover; a room with no picture at all the fallback', async ({
    request,
  }) => {
    const dorm = await expectedDorm();
    const typePhotos = new Map(dorm.config.roomTypes.map((t) => [t.code, t.photos.length]));
    const hasType = (room: (typeof dorm.rooms)[number]) =>
      (typePhotos.get(room.roomTypeCode) ?? 0) > 0;
    // Its own photos if the config has such a room, else its type's (the cover falls back, A3).
    const pictured = dorm.rooms.find((room) => room.photos.length > 0) ?? dorm.rooms.find(hasType);
    const bare = dorm.rooms.find((room) => room.photos.length === 0 && !hasType(room));
    if (!pictured || !bare) {
      throw new Error('the seed config needs a room with a picture and one without any');
    }

    const detail = await publicRoom(request, pictured.number);
    expect(detail.cover.src).not.toBe('/media/placeholder');
    const image = one(readHead(await html(request, `/rooms/${pictured.number}`)), 'og:image');
    expect(image).toBe(new URL(`${detail.cover.src}/og.jpg`, BASE_URL).href);
    expect(image).toBe(new URL(detail.ogImage, BASE_URL).href);
    const jpeg = await request.get(image);
    expect(jpeg.status()).toBe(200);
    expect(jpeg.headers()['content-type']).toBe('image/jpeg');

    expect(one(readHead(await html(request, `/rooms/${bare.number}`)), 'og:image')).toBe(
      new URL('/media/placeholder/og.jpg', BASE_URL).href,
    );
  });
});

test.describe('AC-37 and /privacy', () => {
  test('every picture on the public pages has Thai alt text', async ({ page, request }) => {
    const room = await roomWithStatus(request, (s) => s === 'AVAILABLE');
    for (const path of ['/', '/rooms', '/rooms?view=plan', `/rooms/${room.number}`, '/privacy']) {
      await page.goto(path);
      const images = await page.locator('img').evaluateAll((all) =>
        all.map((img) => ({
          src: img.getAttribute('src'),
          alt: img.getAttribute('alt'),
          // alt="" is right only for a picture inside a link or button whose text already names
          // it (WCAG H2): the header logo next to the dorm name.
          besideItsName: Boolean(img.closest('a, button')?.textContent?.trim()),
        })),
      );
      // The floor plan and /privacy may have no picture at all (a dorm without a logo).
      if (!['/privacy', '/rooms?view=plan'].includes(path)) {
        expect(images.length, path).toBeGreaterThan(0);
      }
      for (const { src, alt, besideItsName } of images) {
        const where = `<img src="${src}"> on ${path}`;
        if (alt === '' && besideItsName) continue;
        expect(alt, where).toMatch(/[\u0E00-\u0E7F]/);
      }
    }
  });

  test('/privacy is marked as a draft, names the dorm and has no serious axe violation', async ({
    page,
  }) => {
    const dorm = await expectedDorm();
    await page.goto('/privacy');
    await expect(page.getByRole('note')).toContainText('ร่าง — รอยืนยันข้อความ');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(dorm.config.dorm.name);
    await expect(page.getByRole('region', { name: 'ระยะเวลาที่เก็บข้อมูล' })).toContainText(
      'จะกำหนดก่อนเปิดใช้งานจริง',
    );
    const { violations } = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(
      violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
    ).toEqual([]);
  });
});
