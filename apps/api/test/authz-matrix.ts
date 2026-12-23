import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';

import { FAKE_CAPTCHA_TOKEN } from '../src/captcha/fake';
import {
  dormImages,
  emailVerifications,
  manageTokens,
  moveInFees,
  nearbyPlaces,
  notifications,
  passwordTokens,
  settings,
} from '../src/db/schema';
import { createToken, hashVerificationCode } from '../src/security/tokens';
import { multipartForm } from './admin-client';
import { TEST_PASSWORD, testPasswordHash } from './auth-client';
import type { MatrixRow, RequestParts, World } from './authz-harness';
import {
  createAmenity,
  createOutboxEvent,
  createRoomTag,
  createRoomType,
  createUser,
  type FileRow,
} from './factories';
import { png } from './fixtures/files';
import { TEST_HMAC_KEY } from './mail-capture';

/**
 * The authorization matrix (AC-8): who gets what from every route of the API. A route without a
 * row fails authz-matrix.test.ts.
 *
 * To add a route, add a row to MATRIX:
 *
 *   {
 *     route: 'PATCH /api/admin/rooms/:id',          // as registered
 *     ...forAdmins(200),                            // the class and the status of each actor
 *     request: ({ room }) => ({ params: { id: room.id }, payload: { sizeSqm: 30 } }),
 *   },
 *
 *  - The request must be valid: whoever is allowed gets 2xx. Everyone else sends the same one, so
 *    a 400 or 404 cannot hide a missing guard.
 *  - `request` runs once per actor, on data made for that actor (World in authz-harness.ts). Create
 *    there what else the route needs, with factories.ts and `world.db`.
 *  - `world.booking` and `world.visit` are the booker's own; `world.owner` is the signed-in person.
 *    When the :id is a visit, add `bookerItem: 'visit'`.
 *  - Someone else's item is a second row for the same route, with a `note` and 404 for them.
 *  - An upload: `payload` a Buffer and `headers` with its content-type.
 *  - HEAD, a signed-in person on PUBLIC and BOOKER routes, a pending password change and a missing
 *    Origin are checked for every row by themselves.
 */

type Expectation = Pick<MatrixRow, 'access' | 'statuses'>;

const statuses = (
  guest: number,
  bookerItem: number,
  bookerEmail: number,
  resident: number,
  formerResident: number,
  admin: number,
) => ({ guest, bookerItem, bookerEmail, resident, formerResident, admin });

export const forEveryone = (ok: number): Expectation => ({
  access: 'PUBLIC',
  statuses: statuses(ok, ok, ok, ok, ok, ok),
});
export const forBookers = (ok: number): Expectation => ({
  access: 'BOOKER',
  statuses: statuses(401, ok, ok, 401, 401, 401),
});
/** `bookerScope: 'EMAIL'`: a session from a manage link is not enough. */
export const forEmailBookers = (ok: number): Expectation => ({
  access: 'BOOKER',
  statuses: statuses(401, 403, ok, 401, 401, 401),
});
export const forAccounts = (ok: number): Expectation => ({
  access: 'AUTH',
  statuses: statuses(401, 401, 401, ok, ok, ok),
});
export const forCurrentResidents = (ok: number): Expectation => ({
  access: 'RESIDENT',
  statuses: statuses(401, 401, 401, ok, 403, 403),
});
export const forAdmins = (ok: number): Expectation => ({
  access: 'ADMIN',
  statuses: statuses(401, 401, 401, 403, 403, ok),
});

async function passwordLink({ db, owner }: World): Promise<string> {
  const { token, hash } = createToken();
  await db.insert(passwordTokens).values({
    userId: owner.id,
    purpose: 'RESET',
    tokenHash: hash,
    expiresAt: new Date(Date.now() + 30 * 60_000),
  });
  return token;
}

/** A lookup by the booker of `world.booking`, whose email with code and link has arrived. */
async function pendingLookup({ db, booking }: World) {
  const id = randomUUID();
  const code = '123456';
  const link = createToken();
  await db.insert(emailVerifications).values({
    id,
    purpose: 'LOOKUP',
    email: booking.contactEmail,
    ipHmac: 'a'.repeat(64),
    codeHmac: hashVerificationCode(TEST_HMAC_KEY, id, code),
    codeExpiresAt: sql`now() + interval '15 minutes'`,
    linkTokenHash: link.hash,
    linkExpiresAt: sql`now() + interval '24 hours'`,
  });
  return { id, code, token: link.token };
}

async function manageLink({ db, booking }: World): Promise<string> {
  const { token, hash } = createToken();
  await db.insert(manageTokens).values({ bookingId: booking.id, tokenHash: hash });
  return token;
}

const NEW_PASSWORD = 'test-only-new-password-5678';

const picture = async (fields: Record<string, string> = {}): Promise<RequestParts> =>
  multipartForm({ file: await png({ width: 16, height: 12 }), fields });

async function heroImage(world: World) {
  const file: FileRow = await world.file('DORM_IMAGE');
  return inserted(
    await world.db.insert(dormImages).values({ fileId: file.id, altText: 'หอพัก' }).returning(),
  );
}

function inserted<T>([row]: T[]): T {
  if (row === undefined) throw new Error('insert returned no row');
  return row;
}

async function notificationOf({ db }: World, recipientUserId: string): Promise<string> {
  const { id: eventId } = await createOutboxEvent(db);
  const row = { recipientUserId, eventId, title: 'ก', linkPath: '/admin' };
  return inserted(
    await db
      .insert(notifications)
      .values({ ...row, type: 'BOOKING_CREATED' })
      .returning(),
  ).id;
}

/** The rows of a list an admin keeps: read, add, reorder, change and remove. */
function listRows(
  path: `/api/admin/${string}`,
  create: (world: World) => Promise<{ id: string }>,
  { added, change }: { added: object; change: object },
): MatrixRow[] {
  const one = async (world: World) => ({ params: { id: (await create(world)).id } });
  return [
    { route: `GET ${path}`, ...forAdmins(200) },
    { route: `POST ${path}`, ...forAdmins(201), request: () => ({ payload: added }) },
    { route: `PUT ${path}/order`, ...forAdmins(200), request: wholeList(path) },
    {
      route: `PATCH ${path}/:id`,
      ...forAdmins(200),
      request: async (world) => ({ ...(await one(world)), payload: change }),
    },
    { route: `DELETE ${path}/:id`, ...forAdmins(200), request: one },
  ];
}

const LIST_TABLES: Record<string, string> = {
  '/api/admin/room-types': 'room_types',
  '/api/admin/room-tags': 'room_tags',
  '/api/admin/amenities': 'amenities',
  '/api/admin/move-in-fees': 'move_in_fees',
  '/api/admin/nearby-places': 'nearby_places',
  '/api/admin/settings/hero-images': 'dorm_images',
};

/** A new order needs every id of the list, which other actors' data is in as well. */
const wholeList =
  (path: string) =>
  async ({ db }: World): Promise<RequestParts> => {
    const table = LIST_TABLES[path];
    if (table === undefined) throw new Error(`no table for ${path}`);
    const { rows } = await db.execute<{ id: string }>(
      sql`SELECT id FROM ${sql.identifier(table)} ORDER BY id`,
    );
    return { payload: { ids: rows.map(({ id }) => id) } };
  };

export const MATRIX: MatrixRow[] = [
  // Health and public pages
  { route: 'GET /api/health/live', ...forEveryone(200) },
  { route: 'GET /api/health', ...forEveryone(200) },
  { route: 'GET /api/public/site', ...forEveryone(200) },
  { route: 'GET /api/public/room-types', ...forEveryone(200) },
  { route: 'GET /api/public/rooms', ...forEveryone(200) },
  {
    route: 'GET /api/public/rooms/:roomNumber',
    ...forEveryone(200),
    request: ({ room }) => ({ params: { roomNumber: room.number } }),
  },
  { route: 'GET /api/public/room-suggestions', ...forEveryone(200) },
  { route: 'GET /api/public/sitemap', ...forEveryone(200) },

  // Bookers without an account
  {
    route: 'POST /api/public/booker-lookup',
    ...forEveryone(202),
    request: ({ booking }) => ({
      payload: { email: booking.contactEmail, turnstileToken: FAKE_CAPTCHA_TOKEN },
    }),
  },
  {
    route: 'POST /api/public/verifications/:id/resend',
    ...forEveryone(202),
    request: async (world) => ({ params: { id: (await pendingLookup(world)).id } }),
  },
  {
    route: 'POST /api/public/verifications/:id/confirm',
    ...forEveryone(200),
    request: async (world) => {
      const { id, code } = await pendingLookup(world);
      return { params: { id }, payload: { code } };
    },
  },
  {
    route: 'POST /api/public/verifications/confirm-link',
    ...forEveryone(200),
    request: async (world) => ({ payload: { token: (await pendingLookup(world)).token } }),
  },
  {
    route: 'GET /api/public/verifications/:id/status',
    ...forEveryone(200),
    request: async (world) => ({ params: { id: (await pendingLookup(world)).id } }),
  },
  {
    route: 'POST /api/public/manage-links/exchange',
    ...forEveryone(200),
    request: async (world) => ({ payload: { token: await manageLink(world) } }),
  },
  { route: 'GET /api/booker/session', ...forBookers(200) },
  { route: 'POST /api/booker/logout', ...forBookers(200) },

  // Files. Who may open a private one depends on its kind (modules/files/access.ts).
  {
    route: 'GET /media/:fileId/:size',
    ...forEveryone(200),
    request: async (world) => ({
      params: { fileId: (await world.file('ROOM_PHOTO')).id, size: 'w480' },
    }),
  },
  {
    route: 'GET /media/placeholder/:size',
    ...forEveryone(200),
    request: () => ({ params: { size: 'w480' } }),
  },
  {
    route: 'GET /api/files/:fileId',
    note: 'DEPOSIT_SLIP (T22 opens it to the booker of the booking)',
    access: 'FILE',
    statuses: statuses(401, 401, 401, 404, 404, 200),
    request: async (world) => ({ params: { fileId: (await world.file('DEPOSIT_SLIP')).id } }),
  },
  {
    route: 'GET /api/files/:fileId',
    note: 'PAYMENT_QR',
    access: 'FILE',
    statuses: statuses(401, 200, 200, 200, 200, 200),
    request: async (world) => ({ params: { fileId: (await world.file('PAYMENT_QR')).id } }),
  },
  ...(['PAYMENT_SLIP', 'MAINTENANCE_PHOTO'] as const).flatMap((kind): MatrixRow[] => [
    {
      route: 'GET /api/files/:fileId',
      note: `${kind}, own`,
      access: 'FILE',
      statuses: statuses(401, 401, 401, 200, 200, 200),
      request: async (world) => ({
        params: { fileId: (await world.file(kind, world.owner.id)).id },
      }),
    },
    {
      route: 'GET /api/files/:fileId',
      note: `${kind}, someone else's`,
      access: 'FILE',
      statuses: statuses(401, 401, 401, 404, 404, 200),
      request: async (world) => ({
        params: { fileId: (await world.file(kind, (await createUser(world.db)).id)).id },
      }),
    },
  ]),

  // Accounts
  {
    route: 'POST /api/auth/login',
    ...forEveryone(200),
    request: async ({ db }) => {
      const user = await createUser(db, {
        fullName: 'ผู้เข้าสู่ระบบ',
        passwordHash: await testPasswordHash(),
      });
      return { payload: { email: user.email, password: TEST_PASSWORD } };
    },
  },
  {
    route: 'POST /api/auth/password-reset/request',
    ...forEveryone(202),
    request: ({ owner }) => ({ payload: { email: owner.email } }),
  },
  {
    route: 'POST /api/auth/password-token',
    ...forEveryone(200),
    request: async (world) => ({
      payload: { token: await passwordLink(world), password: NEW_PASSWORD },
    }),
  },
  { route: 'POST /api/auth/logout', ...forAccounts(200) },
  { route: 'GET /api/auth/me', ...forAccounts(200) },
  {
    route: 'PATCH /api/me/profile',
    ...forAccounts(200),
    request: () => ({ payload: { fullName: 'ชื่อใหม่' } }),
  },
  {
    route: 'POST /api/me/password',
    ...forAccounts(200),
    request: () => ({ payload: { currentPassword: TEST_PASSWORD, newPassword: NEW_PASSWORD } }),
  },

  // Payment details
  { route: 'GET /api/my/payment-info', ...forAccounts(200) },

  // Back office: settings
  { route: 'GET /api/admin/settings', ...forAdmins(200) },
  {
    route: 'PUT /api/admin/settings',
    ...forAdmins(200),
    request: () => ({ payload: { holdHours: 24 } }),
  },
  { route: 'POST /api/admin/settings/logo', ...forAdmins(200), request: () => picture() },
  { route: 'DELETE /api/admin/settings/logo', ...forAdmins(200) },
  { route: 'PUT /api/admin/settings/payment-qr', ...forAdmins(200), request: () => picture() },
  { route: 'DELETE /api/admin/settings/payment-qr', ...forAdmins(200) },
  {
    route: 'POST /api/admin/settings/hero-images',
    ...forAdmins(200),
    request: () => picture({ altText: 'หอพัก' }),
  },
  {
    route: 'PUT /api/admin/settings/hero-images/order',
    ...forAdmins(200),
    request: wholeList('/api/admin/settings/hero-images'),
  },
  {
    route: 'PATCH /api/admin/settings/hero-images/:id',
    ...forAdmins(200),
    request: async (world) => ({
      params: { id: (await heroImage(world)).id },
      payload: { altText: 'ใหม่' },
    }),
  },
  {
    route: 'DELETE /api/admin/settings/hero-images/:id',
    ...forAdmins(200),
    request: async (world) => ({ params: { id: (await heroImage(world)).id } }),
  },
  {
    route: 'POST /api/admin/settings/test-email',
    ...forAdmins(200),
    request: async ({ db }) => {
      await db.update(settings).set({ adminNotifyEmail: 'owner@example.test' });
      return {};
    },
  },

  // Back office: room types and catalog
  ...listRows('/api/admin/room-types', ({ db }) => createRoomType(db), {
    added: { code: 'new-type', name: 'ห้องใหม่' },
    change: { name: 'ห้องใหม่' },
  }),
  ...listRows('/api/admin/room-tags', ({ db }) => createRoomTag(db), {
    added: { label: 'วิวดี' },
    change: { label: 'วิวดี' },
  }),
  ...listRows('/api/admin/amenities', ({ db }) => createAmenity(db), {
    added: { code: 'new-amenity', label: 'ไวไฟ', icon: 'Wifi' },
    change: { label: 'ไวไฟ' },
  }),
  ...listRows(
    '/api/admin/move-in-fees',
    async ({ db }) =>
      inserted(
        await db.insert(moveInFees).values({ labelTh: 'ค่ากุญแจ', amountSatang: 100 }).returning(),
      ),
    { added: { label: 'ค่ากุญแจ', amountSatang: 100 }, change: { amountSatang: 200 } },
  ),
  ...listRows(
    '/api/admin/nearby-places',
    async ({ db }) =>
      inserted(
        await db.insert(nearbyPlaces).values({ nameTh: 'ตลาด', category: 'food' }).returning(),
      ),
    { added: { name: 'ตลาด', category: 'food' }, change: { distanceM: 100 } },
  ),

  // Back office: accounts
  { route: 'GET /api/admin/users', ...forAdmins(200) },
  {
    route: 'POST /api/admin/users',
    ...forAdmins(201),
    request: () => ({
      payload: { email: 'new-admin@example.test', fullName: 'ผู้ดูแล', password: NEW_PASSWORD },
    }),
  },
  {
    route: 'PATCH /api/admin/users/:id',
    ...forAdmins(200),
    request: async ({ db }) => ({
      params: { id: (await createUser(db)).id },
      payload: { isActive: false },
    }),
  },
  {
    route: 'POST /api/admin/users/:id/reset-password',
    ...forAdmins(200),
    request: async ({ db }) => ({ params: { id: (await createUser(db)).id } }),
  },

  // Back office: the bell
  { route: 'GET /api/admin/notifications', ...forAdmins(200) },
  { route: 'GET /api/admin/notifications/unread-count', ...forAdmins(200) },
  { route: 'POST /api/admin/notifications/read-all', ...forAdmins(200) },
  {
    route: 'POST /api/admin/notifications/:id/read',
    ...forAdmins(200),
    request: async (world) => ({ params: { id: await notificationOf(world, world.owner.id) } }),
  },
  {
    route: 'POST /api/admin/notifications/:id/read',
    note: "another admin's",
    access: 'ADMIN',
    statuses: statuses(401, 401, 401, 403, 403, 404),
    request: async (world) => ({
      params: { id: await notificationOf(world, (await createUser(world.db)).id) },
    }),
  },
];
