import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import type { LightMyRequestResponse } from 'fastify';
import { expect } from 'vitest';

import type { Database } from '../src/db/client';
import type { RegisteredRoute, RouteAccess } from '../src/http/guards';
import { openSession } from '../src/modules/auth/session';
import { openBookerSession } from '../src/modules/booker/session';
import type { StorageDriver } from '../src/storage/driver';
import {
  type FileKind,
  isPublicKind,
  privateImageVariant,
  storageKeyFor,
  variantKey,
} from '../src/storage/uploads';
import { type TestApi, testPasswordHash } from './auth-client';
import {
  type Booking,
  createBooking,
  createFile,
  createRoom,
  createTenancy,
  createUser,
  createVisit,
  type FileRow,
  type Room,
  type User,
  type Visit,
} from './factories';

/**
 * Runs the rows of authz-matrix.ts. To add a route, only that file needs to change; its header
 * says how.
 */

export const ACTORS = [
  'guest',
  'bookerItem',
  'bookerEmail',
  'resident',
  'formerResident',
  'admin',
] as const;
export type Actor = (typeof ACTORS)[number];

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

/** What a row's request can use. Made anew for every actor, so a request may use it up. */
export interface World {
  db: Database;
  /** The signed-in account; for actors without one, some other resident. Owns "my" items. */
  owner: User;
  room: Room;
  /** PENDING. The booker's own: their session has its email, or is for this very item. */
  booking: Booking;
  /** REQUESTED, with the same email as `booking`. */
  visit: Visit;
  /** Stores a file that can really be downloaded. */
  file(kind: FileKind, ownerUserId?: string): Promise<FileRow>;
}

export interface RequestParts {
  /** Values for the `:name` parts of the route. */
  params?: Record<string, string>;
  query?: Record<string, string>;
  /** An object for JSON, or a Buffer with its content-type in `headers`. */
  payload?: object;
  headers?: Record<string, string>;
}

export interface MatrixRow {
  /** Exactly as the app registers it: `GET /api/admin/rooms/:id`. */
  route: `${Method} /${string}`;
  access: RouteAccess;
  /** The status each actor gets for the same, valid request. */
  statuses: Record<Actor, number>;
  /** Tells several rows of one route apart. */
  note?: string;
  /** What the bookerItem session is for. Default: `world.booking`. */
  bookerItem?: 'booking' | 'visit';
  request?: (world: World) => RequestParts | Promise<RequestParts>;
}

export interface Harness {
  api: TestApi;
  db: Database;
  /** The storage the app reads (UPLOADS_DIR). */
  storage: StorageDriver;
}

interface Credentials {
  session?: string;
  booker?: string;
}

const CLIENT = { ip: '203.0.113.10' };

async function createAccount(
  db: Database,
  actor: 'resident' | 'formerResident' | 'admin',
  overrides: { mustChangePassword?: boolean } = {},
): Promise<{ user: User; session: string }> {
  const user = await createUser(db, {
    role: actor === 'admin' ? 'ADMIN' : 'RESIDENT',
    fullName: 'บัญชีทดสอบ',
    passwordHash: await testPasswordHash(),
    ...overrides,
  });
  if (actor === 'resident') await createTenancy(db, { userId: user.id });
  if (actor === 'formerResident') {
    await createTenancy(db, { userId: user.id, status: 'ENDED', endDate: '2027-02-01' });
  }
  const { token } = await db.transaction((tx) => openSession(tx, user, CLIENT));
  return { user, session: token };
}

async function createWorld(
  { db, storage }: Harness,
  actor: Actor,
  bookerItem: MatrixRow['bookerItem'] = 'booking',
  account: { mustChangePassword?: boolean } = {},
): Promise<{ world: World; credentials: Credentials }> {
  const contact = {
    contactEmail: `${randomUUID()}@example.test`,
    contactName: 'ผู้จองทดสอบ',
    contactPhone: '0812345678',
  };
  const room = await createRoom(db);
  const booking = await createBooking(db, { ...contact, roomId: room.id });
  const visit = await createVisit(db, contact);

  let owner: User | undefined;
  const credentials: Credentials = {};
  if (actor === 'bookerItem' || actor === 'bookerEmail') {
    const email = contact.contactEmail;
    const item = bookerItem === 'visit' ? { visitId: visit.id } : { bookingId: booking.id };
    const { token } = await db.transaction((tx) =>
      openBookerSession(
        tx,
        actor === 'bookerEmail' ? { scope: 'EMAIL', email } : { scope: 'ITEM', email, ...item },
      ),
    );
    credentials.booker = token;
  } else if (actor !== 'guest') {
    const { user, session } = await createAccount(db, actor, account);
    owner = user;
    credentials.session = session;
  }

  const world: World = {
    db,
    owner: owner ?? (await createUser(db, { fullName: 'บัญชีทดสอบ' })),
    room,
    booking,
    visit,
    async file(kind, ownerUserId) {
      const id = randomUUID();
      const variant = isPublicKind(kind) ? 'w480.webp' : privateImageVariant(kind);
      const storageKey = storageKeyFor(kind, id);
      await storage.put(variantKey(storageKey, variant), Buffer.from('test picture'));
      return createFile(db, { id, kind, ownerUserId, storageKey, variants: [variant] });
    },
  };
  return { world, credentials };
}

function urlOf(route: string, { params = {}, query = {} }: RequestParts): string {
  const used = new Set<string>();
  const path = route.slice(route.indexOf(' ') + 1).replace(/:(\w+)/g, (_match, name: string) => {
    const value = params[name];
    if (value === undefined) throw new Error(`the row "${route}" gives no params.${name}`);
    used.add(name);
    return encodeURIComponent(value);
  });
  const unknown = Object.keys(params).filter((name) => !used.has(name));
  if (unknown.length > 0) throw new Error(`the row "${route}" has no :${unknown.join(', :')}`);
  const search = new URLSearchParams(query).toString();
  return search ? `${path}?${search}` : path;
}

export const methodOf = ({ route }: Pick<MatrixRow, 'route'>) =>
  route.slice(0, route.indexOf(' ')) as Method;

let addresses = 0;
/** A new address each time, so no limit per address counts requests of different actors. */
const nextIp = () => {
  addresses += 1;
  return `10.${(addresses >> 16) & 255}.${(addresses >> 8) & 255}.${addresses & 255}`;
};

function send(
  { api }: Harness,
  row: MatrixRow,
  parts: RequestParts,
  credentials: Credentials,
  options: { method?: 'HEAD'; origin?: null } = {},
): Promise<LightMyRequestResponse> {
  return api.request({
    method: options.method ?? methodOf(row),
    url: urlOf(row.route, parts),
    body: parts.payload,
    headers: { ...parts.headers, ...(options.origin === null ? { origin: undefined } : {}) },
    ip: nextIp(),
    ...credentials,
  });
}

const CODES: Record<number, string> = {
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
};
const describeStatus = (status: number) =>
  CODES[status] === undefined ? String(status) : `${status} ${CODES[status]}`;

function describeAnswer(res: LightMyRequestResponse): string {
  if (res.statusCode < 400) return String(res.statusCode);
  return `${res.statusCode} ${res.json<{ error: { code: string } }>().error.code}`;
}

/** Sends the row's request as every actor and compares all the answers with the row at once. */
export async function checkStatuses(harness: Harness, row: MatrixRow): Promise<void> {
  const actual: Partial<Record<Actor, string>> = {};
  const head: Partial<Record<Actor, number>> = {};
  for (const actor of ACTORS) {
    const { world, credentials } = await createWorld(harness, actor, row.bookerItem);
    const parts = (await row.request?.(world)) ?? {};
    actual[actor] = describeAnswer(await send(harness, row, parts, credentials));
    if (methodOf(row) === 'GET') {
      const res = await send(harness, row, parts, credentials, { method: 'HEAD' });
      head[actor] = res.statusCode;
      expect(res.body).toBe('');
    }
  }
  const expected = Object.fromEntries(
    ACTORS.map((actor) => [actor, describeStatus(row.statuses[actor])]),
  );
  expect(actual, row.route).toEqual(expected);
  if (methodOf(row) === 'GET') {
    expect(head, `HEAD of ${row.route}`).toEqual(row.statuses);
  }
}

/** What differs between two requests that did the same thing to different test data. */
function withoutIdentity(body: string): string {
  return body
    .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}@example\.test/g, '<email>')
    .replace(/[^\s"@]+@example\.test/g, '<email>')
    .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<id>')
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)/g, '<time>')
    .replace(/"R\d+"/g, '"<room>"');
}

/**
 * AC-8: a PUBLIC or BOOKER route answers the same whether or not somebody is signed in. Reads are
 * repeated on the same data; anything else gets equal new data each time, since it may use it up.
 */
export async function checkIgnoresAccount(harness: Harness, row: MatrixRow): Promise<void> {
  const accounts = [
    { name: 'RESIDENT', session: (await createAccount(harness.db, 'resident')).session },
    { name: 'ADMIN', session: (await createAccount(harness.db, 'admin')).session },
  ];
  const isRead = methodOf(row) === 'GET';

  for (const actor of ['guest', 'bookerItem', 'bookerEmail'] as const) {
    const prepare = async () => {
      const { world, credentials } = await createWorld(harness, actor, row.bookerItem);
      return { parts: (await row.request?.(world)) ?? {}, credentials };
    };
    const shared = await prepare();
    const ask = async (session?: string) => {
      const { parts, credentials } = isRead ? shared : await prepare();
      const signedIn = session === undefined ? {} : { session };
      const res = await send(harness, row, parts, { ...credentials, ...signedIn });
      return {
        status: res.statusCode,
        cookies: res.cookies.map(({ name }) => name),
        body: isRead ? res.body : withoutIdentity(res.body),
      };
    };
    const signedOut = await ask();
    for (const { name, session } of accounts) {
      expect(await ask(session), `${row.route} as ${actor} with an ${name} cookie`).toEqual(
        signedOut,
      );
    }
  }
}

/**
 * The answer to someone who must change their password first (AC-33). `unreadableBody` replaces the
 * body with broken JSON: only a guard still answers 403, a handler that ran and then refused cannot.
 */
export async function answerWithPasswordChangePending(
  harness: Harness,
  row: MatrixRow,
  actor: 'resident' | 'admin',
  { unreadableBody = false } = {},
): Promise<string> {
  const { world, credentials } = await createWorld(harness, actor, row.bookerItem, {
    mustChangePassword: true,
  });
  const parts = (await row.request?.(world)) ?? {};
  const broken = {
    payload: Buffer.from('{'),
    headers: { ...parts.headers, 'content-type': 'application/json' },
  };
  return describeAnswer(
    await send(harness, row, unreadableBody ? { ...parts, ...broken } : parts, credentials),
  );
}

/** The answer to an admin's or booker's request that no page of the site sent (CSRF). */
export async function answerWithoutOrigin(harness: Harness, row: MatrixRow): Promise<string> {
  const { world, credentials } = await createWorld(
    harness,
    row.access === 'BOOKER' ? 'bookerEmail' : 'admin',
    row.bookerItem,
  );
  const parts = (await row.request?.(world)) ?? {};
  return describeAnswer(await send(harness, row, parts, credentials, { origin: null }));
}

/** Paths whose access follows from where they are (plan A4). The first match counts. */
const ACCESS_BY_PREFIX: [prefix: string, access: RouteAccess][] = [
  ['/api/admin/', 'ADMIN'],
  ['/api/booker/', 'BOOKER'],
  ['/api/resident/', 'RESIDENT'],
  ['/api/my/', 'AUTH'],
  ['/api/me/', 'AUTH'],
  ['/api/files/', 'FILE'],
  ['/api/public/', 'PUBLIC'],
  ['/media/', 'PUBLIC'],
];

/** Everything wrong with how rows and routes go together, as instructions. Empty when all is well. */
export function findGaps(routes: readonly RegisteredRoute[], rows: readonly MatrixRow[]): string[] {
  const nameOf = ({ method, url }: RegisteredRoute) => `${method} ${url}`;
  const gaps: string[] = [];
  for (const route of routes) {
    const name = nameOf(route);
    const own = rows.filter((row) => row.route === name);
    if (own.length === 0) {
      gaps.push(
        `${name} (access ${route.access}) has no row in the authorization matrix. Add one to ` +
          `MATRIX in apps/api/test/authz-matrix.ts with the status of each actor; its header ` +
          `shows how.`,
      );
      continue;
    }
    for (const { access } of own) {
      if (access !== route.access) {
        gaps.push(`${name} declares access ${route.access}, but its matrix row says ${access}.`);
      }
    }
    if (!own.some(({ statuses }) => Object.values(statuses).some((s) => s >= 200 && s < 300))) {
      gaps.push(
        `${name}: no actor gets 2xx in any of its rows, so an error could hide a missing guard. ` +
          `Give the row a valid request.`,
      );
    }
    const byPrefix = ACCESS_BY_PREFIX.find(([prefix]) => route.url.startsWith(prefix));
    if (byPrefix && byPrefix[1] !== route.access) {
      gaps.push(
        `${name} declares access ${route.access}; under ${byPrefix[0]} it is ${byPrefix[1]}.`,
      );
    }
  }
  const names = new Set(routes.map(nameOf));
  for (const { route } of rows) {
    if (!names.has(route))
      gaps.push(`The matrix has a row for ${route}, which the app does not serve.`);
  }
  return gaps;
}

/** Ends every account's tenancy, as check-out does. */
export const checkOutEveryone = (db: Database) =>
  db.execute(sql`UPDATE tenancies SET status = 'ENDED', end_date = '2027-03-01'`);
