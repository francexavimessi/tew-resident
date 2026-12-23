import { randomUUID } from 'node:crypto';

import { eq, sql } from 'drizzle-orm';

import { FAKE_CAPTCHA_TOKEN } from '../src/captcha/fake';
import {
  bookings,
  dormImages,
  emailVerifications,
  manageTokens,
  moveInFees,
  nearbyPlaces,
  notifications,
  passwordTokens,
  settings,
  visits,
} from '../src/db/schema';
import { blockContact } from '../src/modules/contacts/blocklist.service';
import { createToken, hashVerificationCode } from '../src/security/tokens';
import { multipartForm } from './admin-client';
import { TEST_PASSWORD, testPasswordHash } from './auth-client';
import type { MatrixRow, RequestParts, World } from './authz-harness';
import { directForm, requestForm } from './booking-client';
import { day } from './domain';
import {
  type Booking,
  createAmenity,
  createBooking,
  createFloor,
  createOutboxEvent,
  createPhoto,
  createRoom,
  createRoomTag,
  createRoomType,
  createTenancy,
  createUser,
  createVisit,
  type FileRow,
} from './factories';
import { png } from './fixtures/files';
import { TEST_HMAC_KEY } from './mail-capture';
import { directVisit, moveSlot, openSchedule, slotOn, visitForm, withRoom } from './visit-client';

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

/** Stores a slip and attaches it. */
async function slipOf(world: World, booking: Booking): Promise<string> {
  const { id } = await world.file('DEPOSIT_SLIP');
  await world.db.update(bookings).set({ depositSlipFileId: id }).where(eq(bookings.id, booking.id));
  return id;
}

const ownBooking = ({ booking }: World) => ({ params: { id: booking.id } });
const approvedBooking = async ({ db }: World) => ({
  params: { id: (await createBooking(db, { status: 'APPROVED' })).id },
});

const ownVisit = ({ visit }: World) => ({ params: { id: visit.id } });
const startedVisit = async (world: World) => {
  await moveSlot(world.db, world.visit, -5, 25);
  return ownVisit(world);
};
/** Room for the visits of all actors in one slot. */
const wideOpen = (db: World['db']) => openSchedule(db, { visitCapacityPerSlot: 20 });

const ownRoom = ({ room }: World) => ({ params: { id: room.id } });
const unusedRoom = async ({ db }: World) => ({ params: { id: (await createRoom(db)).id } });
const emptyFloor = async ({ db }: World) => ({ params: { id: (await createFloor(db)).id } });
const photoOf = async ({ db, room }: World) => ({
  params: { photoId: (await createPhoto(db, { roomId: room.id })).id },
});
const roomOf = ({ room }: World) => ({
  ...{ roomTypeId: room.roomTypeId, sizeSqm: 24, rentSatang: 450_000, depositSatang: 0 },
});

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
  {
    route: 'POST /api/public/booking-requests',
    ...forEveryone(202),
    request: async ({ db }) => {
      const contactEmail = `${randomUUID()}@example.test`;
      const { number } = await createRoom(db);
      return multipartForm({ fields: await requestForm(db, number, { contactEmail }) });
    },
  },
  {
    route: 'GET /api/public/visit-slots',
    ...forEveryone(200),
    request: async ({ db }) => {
      await wideOpen(db);
      return {};
    },
  },
  {
    route: 'POST /api/public/visit-requests',
    ...forEveryone(202),
    request: async ({ db }) => {
      await wideOpen(db);
      const contactEmail = `${randomUUID()}@example.test`;
      const { number } = await createRoom(db);
      return { payload: visitForm(await slotOn(db), [number], { contactEmail }) };
    },
  },
  { route: 'GET /api/booker/session', ...forBookers(200) },
  { route: 'POST /api/booker/logout', ...forBookers(200) },
  { route: 'GET /api/booker/items', ...forBookers(200) },
  { route: 'GET /api/booker/payment-info', ...forBookers(200) },
  {
    route: 'POST /api/booker/bookings',
    ...forEmailBookers(201),
    request: async ({ db, booking }) => {
      await db.update(bookings).set({ status: 'EXPIRED' }).where(eq(bookings.id, booking.id));
      return multipartForm({ fields: await directForm(db, (await createRoom(db)).number) });
    },
  },
  ...(['cancel', 'deposit-slip'] as const).flatMap((action): MatrixRow[] => {
    const of = async (id: string) => ({
      params: { id },
      ...(action === 'cancel' ? {} : await picture()),
    });
    return [
      {
        route: `POST /api/booker/bookings/:id/${action}`,
        ...forBookers(200),
        request: ({ booking }) => of(booking.id),
      },
      {
        route: `POST /api/booker/bookings/:id/${action}`,
        note: "someone else's",
        ...forBookers(404),
        request: async ({ db }) => of((await createBooking(db)).id),
      },
    ];
  }),
  {
    route: 'POST /api/booker/visits',
    ...forEmailBookers(201),
    request: async ({ db, visit }) => {
      await wideOpen(db);
      await db.update(visits).set({ status: 'ATTENDED' }).where(eq(visits.id, visit.id));
      return { payload: directVisit(await slotOn(db), [(await createRoom(db)).number]) };
    },
  },
  {
    route: 'POST /api/booker/visits/:id/cancel',
    ...forBookers(200),
    bookerItem: 'visit',
    request: ownVisit,
  },
  {
    route: 'POST /api/booker/visits/:id/cancel',
    note: "someone else's",
    ...forBookers(404),
    bookerItem: 'visit',
    request: async ({ db }) => ({ params: { id: (await createVisit(db)).id } }),
  },
  {
    route: 'POST /api/booker/visits/:id/cancel',
    note: 'the own visit with the link of a booking',
    access: 'BOOKER',
    statuses: statuses(401, 404, 200, 401, 401, 401),
    request: ownVisit,
  },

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
    note: 'DEPOSIT_SLIP of the own booking',
    access: 'FILE',
    statuses: statuses(401, 200, 200, 404, 404, 200),
    request: async (world) => ({ params: { fileId: await slipOf(world, world.booking) } }),
  },
  {
    route: 'GET /api/files/:fileId',
    note: "DEPOSIT_SLIP of someone else's booking",
    access: 'FILE',
    statuses: statuses(401, 404, 404, 404, 404, 200),
    request: async (world) => ({
      params: { fileId: await slipOf(world, await createBooking(world.db)) },
    }),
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

  // Back office: floors and rooms
  { route: 'GET /api/admin/dashboard', ...forAdmins(200) },
  { route: 'GET /api/admin/floor-plan', ...forAdmins(200) },
  {
    route: 'POST /api/admin/floors',
    ...forAdmins(201),
    request: () => ({ payload: { number: 900 } }),
  },
  {
    route: 'PATCH /api/admin/floors/:id',
    ...forAdmins(200),
    request: async (world) => ({ ...(await emptyFloor(world)), payload: { label: 'ชั้นใหม่' } }),
  },
  { route: 'DELETE /api/admin/floors/:id', ...forAdmins(200), request: emptyFloor },
  {
    route: 'POST /api/admin/floors/remove',
    ...forAdmins(200),
    request: async (world) => ({ payload: { floorIds: [(await emptyFloor(world)).params.id] } }),
  },
  {
    route: 'POST /api/admin/floors/:id/restore',
    ...forAdmins(200),
    request: async ({ db }) => ({
      params: { id: (await createFloor(db, { archivedAt: new Date() })).id },
    }),
  },
  {
    route: 'POST /api/admin/floors/:id/rooms/generate',
    ...forAdmins(201),
    request: async (world) => ({
      ...(await emptyFloor(world)),
      payload: { from: 1, to: 2, template: 'NEW-{n}', ...roomOf(world) },
    }),
  },
  {
    route: 'POST /api/admin/rooms',
    ...forAdmins(201),
    request: (world) => ({
      payload: { floorId: world.room.floorId, number: 'NEW-9', ...roomOf(world) },
    }),
  },
  { route: 'GET /api/admin/rooms/archived', ...forAdmins(200) },
  { route: 'GET /api/admin/rooms/:id', ...forAdmins(200), request: ownRoom },
  {
    route: 'PATCH /api/admin/rooms/:id',
    ...forAdmins(200),
    request: (world) => ({ ...ownRoom(world), payload: { sizeSqm: 30 } }),
  },
  { route: 'DELETE /api/admin/rooms/:id', ...forAdmins(200), request: unusedRoom },
  {
    route: 'POST /api/admin/rooms/remove',
    ...forAdmins(200),
    request: async (world) => ({ payload: { roomIds: [(await unusedRoom(world)).params.id] } }),
  },
  { route: 'POST /api/admin/rooms/:id/restore', ...forAdmins(200), request: ownRoom },
  {
    route: 'PUT /api/admin/rooms/:id/maintenance',
    ...forAdmins(200),
    request: async (world) => ({ ...(await unusedRoom(world)), payload: { on: true } }),
  },
  ...(['rooms', 'room-types'] as const).flatMap((owner): MatrixRow[] => {
    const own = ({ room }: World) => ({
      params: { id: owner === 'rooms' ? room.id : room.roomTypeId },
    });
    return [
      {
        route: `POST /api/admin/${owner}/:id/photos`,
        ...forAdmins(201),
        request: async (world) => ({ ...own(world), ...(await picture()) }),
      },
      {
        route: `PUT /api/admin/${owner}/:id/photos/order`,
        ...forAdmins(200),
        request: (world) => ({ ...own(world), payload: { photoIds: [] } }),
      },
    ];
  }),
  {
    route: 'PATCH /api/admin/photos/:photoId',
    ...forAdmins(200),
    request: async (world) => ({ ...(await photoOf(world)), payload: { caption: 'ก' } }),
  },
  { route: 'DELETE /api/admin/photos/:photoId', ...forAdmins(200), request: photoOf },
  {
    route: 'PUT /api/admin/room-types/:id/floor-plan',
    ...forAdmins(200),
    request: async ({ room }) => ({ params: { id: room.roomTypeId }, ...(await picture()) }),
  },
  {
    route: 'DELETE /api/admin/room-types/:id/floor-plan',
    ...forAdmins(200),
    request: ({ room }) => ({ params: { id: room.roomTypeId } }),
  },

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

  // Back office: bookings, tenancies and blocked contacts
  { route: 'GET /api/admin/bookings', ...forAdmins(200) },
  {
    route: 'POST /api/admin/bookings',
    ...forAdmins(201),
    request: async ({ db }) => ({
      payload: {
        roomNumber: (await createRoom(db)).number,
        moveInDate: await day(db, 1),
        contactName: 'ลูกค้า',
        contactEmail: 'customer@example.test',
        contactPhone: '0812345678',
      },
    }),
  },
  { route: 'GET /api/admin/bookings/:id', ...forAdmins(200), request: ownBooking },
  { route: 'POST /api/admin/bookings/:id/approve', ...forAdmins(200), request: ownBooking },
  {
    route: 'POST /api/admin/bookings/:id/reject',
    ...forAdmins(200),
    request: (world) => ({ ...ownBooking(world), payload: { reason: 'ก' } }),
  },
  {
    route: 'POST /api/admin/bookings/:id/cancel',
    ...forAdmins(200),
    request: async (world) => ({ ...(await approvedBooking(world)), payload: { reason: 'ก' } }),
  },
  {
    route: 'POST /api/admin/bookings/:id/check-in',
    ...forAdmins(200),
    request: async (world) => ({
      ...(await approvedBooking(world)),
      payload: {
        startDate: await day(world.db),
        startWaterReading: 0,
        startElectricReading: 0,
      },
    }),
  },
  // Back office: viewings
  { route: 'GET /api/admin/settings/visit-schedule', ...forAdmins(200) },
  {
    route: 'PUT /api/admin/settings/visit-schedule',
    ...forAdmins(200),
    request: () => ({ payload: { visitsEnabled: true } }),
  },
  { route: 'GET /api/admin/visits', ...forAdmins(200) },
  { route: 'GET /api/admin/visits/:id', ...forAdmins(200), request: ownVisit },
  { route: 'POST /api/admin/visits/:id/confirm', ...forAdmins(200), request: ownVisit },
  {
    route: 'POST /api/admin/visits/:id/reschedule',
    ...forAdmins(200),
    request: async (world) => {
      await wideOpen(world.db);
      return { ...ownVisit(world), payload: { slotStartsAt: await slotOn(world.db) } };
    },
  },
  {
    route: 'POST /api/admin/visits/:id/cancel',
    ...forAdmins(200),
    request: (world) => ({ ...ownVisit(world), payload: { reason: 'ก' } }),
  },
  { route: 'POST /api/admin/visits/:id/attended', ...forAdmins(200), request: startedVisit },
  { route: 'POST /api/admin/visits/:id/no-show', ...forAdmins(200), request: startedVisit },
  {
    route: 'POST /api/admin/visits/:id/book',
    ...forAdmins(201),
    request: async (world) => {
      const { db, booking, visit } = world;
      await db.update(bookings).set({ status: 'EXPIRED' }).where(eq(bookings.id, booking.id));
      await db.update(visits).set({ status: 'ATTENDED' }).where(eq(visits.id, visit.id));
      const payload = { roomId: (await withRoom(db, visit)).id, moveInDate: await day(db, 1) };
      return { ...ownVisit(world), payload };
    },
  },
  { route: 'GET /api/admin/tenancies', ...forAdmins(200) },
  {
    route: 'GET /api/admin/tenancies/:id',
    ...forAdmins(200),
    request: async ({ db }) => ({ params: { id: (await createTenancy(db)).id } }),
  },
  {
    route: 'POST /api/admin/tenancies/:id/check-out',
    ...forAdmins(200),
    request: async ({ db }) => {
      const today = await day(db);
      return {
        params: { id: (await createTenancy(db, { startDate: today })).id },
        payload: { endDate: today, roomStatus: 'AVAILABLE' },
      };
    },
  },
  { route: 'GET /api/admin/blocklist', ...forAdmins(200) },
  {
    route: 'POST /api/admin/blocklist',
    ...forAdmins(201),
    request: () => ({ payload: { kind: 'PHONE', value: '0899999999', reason: 'ก' } }),
  },
  {
    route: 'POST /api/admin/blocklist/:id/unblock',
    ...forAdmins(200),
    request: async ({ db }) => {
      const { id: adminId } = await createUser(db, { role: 'ADMIN' });
      const contact = { kind: 'EMAIL', value: `${adminId}@example.test`, reason: 'ก' } as const;
      const { entry } = await blockContact(db, adminId, contact);
      return { params: { id: entry.id }, payload: { reason: 'ก' } };
    },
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
