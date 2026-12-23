import { DEFAULT_AMENITY_ICON, isAmenityIconName } from '@tew-resident/shared/amenity-icons';
import { computeMoveInCost, type MoveInFee } from '@tew-resident/shared/move-in-cost';
import { floorPlanAlt, logoAlt } from '@tew-resident/shared/photo-alt';
import type {
  PublicAmenity,
  PublicFloor,
  PublicRoomCard,
  PublicRoomDetail,
  PublicRoomSuggestions,
  PublicRoomSuggestionsQuery,
  PublicRooms,
  PublicRoomsQuery,
  PublicRoomType,
  PublicSite,
  PublicSitemap,
} from '@tew-resident/shared/schemas/public';
import { MAX_CARD_AMENITIES } from '@tew-resident/shared/schemas/public';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, type SQL, sql } from 'drizzle-orm';

import { type Queryable, queryAll } from '../../db/client';
import {
  amenities,
  bookings,
  dormImages,
  files,
  floors,
  moveInFees,
  nearbyPlaces,
  photos,
  roomAmenities,
  roomTagAssignments,
  roomTags,
  roomTypeAmenities,
  roomTypes,
  rooms,
  settings,
  tenancies,
} from '../../db/schema';
import { roomStatusView } from '../../db/views';
import { PUBLIC_FILE_KINDS } from '../../storage/uploads';
import { mediaSrc, ogImageOf, type PublicPhoto, roomPictures } from './gallery';

/**
 * Read model of the public site (plan A4, T5). Rules that keep personal data out (R2, R10):
 *   - every query names its columns; there is no `select()` of a whole row;
 *   - nothing joins users, bookings or tenancies: the room status comes from room_status_view, and
 *     the sitemap reads only when a room's bookings and tenancies last changed;
 *   - the room's note is internal and is never selected;
 *   - pictures (photos, logo, hero, floor plan) come only from files of a public kind, so a slip
 *     attached by mistake never shows;
 *   - archived floors, rooms, room types and tags are left out, and nothing is cached, so every
 *     request sees the database as it is (AC-5, AC-39).
 * The routes serialize the results through the strict schemas of shared/schemas/public.ts.
 */

const isPublicFile = inArray(files.kind, [...PUBLIC_FILE_KINDS]);

/** Live rooms on live floors. */
const liveRoom = and(isNull(rooms.archivedAt), isNull(floors.archivedAt));

/** Rooms by sort order, then by number ("99" after "910" only by sort order). */
const roomOrder = [asc(rooms.sortOrder), asc(sql`length(${rooms.number})`), asc(rooms.number)];

async function dormName(db: Queryable): Promise<string> {
  const [row] = await db
    .select({ name: settings.dormName })
    .from(settings)
    .where(eq(settings.id, 1));
  return row?.name ?? '';
}

async function rates(db: Queryable) {
  const [row] = await db
    .select({
      waterSatangPerUnit: settings.waterRateSatang,
      electricSatangPerUnit: settings.electricRateSatang,
    })
    .from(settings)
    .where(eq(settings.id, 1));
  if (!row) throw new Error('the settings row (id = 1) is missing');
  return row;
}

async function fees(db: Queryable): Promise<MoveInFee[]> {
  return db
    .select({
      label: moveInFees.labelTh,
      amountSatang: moveInFees.amountSatang,
      roomTypeId: moveInFees.roomTypeId,
    })
    .from(moveInFees)
    .orderBy(asc(moveInFees.sortOrder), asc(moveInFees.createdAt), asc(moveInFees.id));
}

interface RoomRow {
  id: string;
  number: string;
  floorNumber: number;
  roomTypeId: string;
  typeCode: string;
  typeName: string;
  sizeSqm: number;
  rentSatang: number;
  depositSatang: number;
  status: PublicRoomCard['status'];
}

const roomColumns = {
  id: rooms.id,
  number: rooms.number,
  floorNumber: floors.number,
  roomTypeId: rooms.roomTypeId,
  typeCode: roomTypes.code,
  typeName: roomTypes.nameTh,
  sizeSqm: rooms.sizeSqm,
  rentSatang: rooms.monthlyRentSatang,
  depositSatang: rooms.depositSatang,
  status: roomStatusView.status,
};

/** Room numbers are compared without case (AC-18); rooms_number_active_uq serves this. */
const lowerNumber = sql<string>`lower(${rooms.number})`;

function selectRooms(db: Queryable, where: SQL | undefined) {
  return db
    .select(roomColumns)
    .from(rooms)
    .innerJoin(floors, eq(floors.id, rooms.floorId))
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    .innerJoin(roomStatusView, eq(roomStatusView.roomId, rooms.id))
    .where(and(liveRoom, where));
}

function groupBy<Row, Key>(rows: readonly Row[], key: (row: Row) => Key): Map<Key, Row[]> {
  const groups = new Map<Key, Row[]>();
  for (const row of rows) {
    const list = groups.get(key(row));
    if (list) list.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** Tag labels of each room, live tags only, in tag order. */
async function tagsByRoom(db: Queryable, roomIds: string[]): Promise<Map<string, string[]>> {
  if (roomIds.length === 0) return new Map();
  const rows = await db
    .select({ roomId: roomTagAssignments.roomId, label: roomTags.labelTh })
    .from(roomTagAssignments)
    .innerJoin(roomTags, eq(roomTags.id, roomTagAssignments.tagId))
    .where(and(inArray(roomTagAssignments.roomId, roomIds), isNull(roomTags.archivedAt)))
    .orderBy(asc(roomTags.sortOrder), asc(roomTags.labelTh));
  const grouped = groupBy(rows, (row) => row.roomId);
  return new Map([...grouped].map(([roomId, list]) => [roomId, list.map((row) => row.label)]));
}

/** Amenities of each room: its type's and its own, once each, in catalog order. */
async function amenitiesByRoom(
  db: Queryable,
  roomList: readonly Pick<RoomRow, 'id' | 'roomTypeId'>[],
): Promise<Map<string, PublicAmenity[]>> {
  if (roomList.length === 0) return new Map();
  const columns = {
    id: amenities.id,
    code: amenities.code,
    label: amenities.labelTh,
    icon: amenities.icon,
    sortOrder: amenities.sortOrder,
  };
  const [ofTypes, ofRooms] = await queryAll(
    db,
    () =>
      db
        .select({ ...columns, ownerId: roomTypeAmenities.roomTypeId })
        .from(roomTypeAmenities)
        .innerJoin(amenities, eq(amenities.id, roomTypeAmenities.amenityId))
        .where(
          inArray(
            roomTypeAmenities.roomTypeId,
            roomList.map((room) => room.roomTypeId),
          ),
        ),
    () =>
      db
        .select({ ...columns, ownerId: roomAmenities.roomId })
        .from(roomAmenities)
        .innerJoin(amenities, eq(amenities.id, roomAmenities.amenityId))
        .where(
          inArray(
            roomAmenities.roomId,
            roomList.map((room) => room.id),
          ),
        ),
  );
  const typeGroups = groupBy(ofTypes, (row) => row.ownerId);
  const roomGroups = groupBy(ofRooms, (row) => row.ownerId);

  return new Map(
    roomList.map((room) => {
      const unique = new Map<string, (typeof ofTypes)[number]>();
      for (const row of [
        ...(typeGroups.get(room.roomTypeId) ?? []),
        ...(roomGroups.get(room.id) ?? []),
      ]) {
        unique.set(row.id, row);
      }
      const list = [...unique.values()]
        .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
        .map(({ code, label, icon }): PublicAmenity => ({
          code,
          label,
          icon: isAmenityIconName(icon) ? icon : DEFAULT_AMENITY_ICON,
        }));
      return [room.id, list];
    }),
  );
}

const photoColumns = {
  roomId: photos.roomId,
  roomTypeId: photos.roomTypeId,
  fileId: photos.fileId,
  variants: files.variants,
  isCover: photos.isCover,
  sortOrder: photos.sortOrder,
  category: photos.category,
  altText: photos.altText,
  caption: photos.caption,
};

/** Public photos of the given rooms and room types. */
async function photosOf(
  db: Queryable,
  roomIds: string[],
  typeIds: string[],
): Promise<{ byRoom: Map<string, PublicPhoto[]>; byType: Map<string, PublicPhoto[]> }> {
  if (roomIds.length === 0 && typeIds.length === 0) return { byRoom: new Map(), byType: new Map() };
  const owners = [
    ...(roomIds.length > 0 ? [inArray(photos.roomId, roomIds)] : []),
    ...(typeIds.length > 0 ? [inArray(photos.roomTypeId, typeIds)] : []),
  ];
  const rows = await db
    .select(photoColumns)
    .from(photos)
    .innerJoin(files, eq(files.id, photos.fileId))
    .where(and(isPublicFile, or(...owners)))
    .orderBy(asc(photos.sortOrder), asc(photos.fileId));
  const toPhoto = ({ roomId: _r, roomTypeId: _t, ...photo }: (typeof rows)[number]) => photo;
  return {
    byRoom: new Map(
      [
        ...groupBy(
          rows.filter((row) => row.roomId !== null),
          (row) => row.roomId,
        ),
      ].map(([id, list]) => [id ?? '', list.map(toPhoto)]),
    ),
    byType: new Map(
      [
        ...groupBy(
          rows.filter((row) => row.roomTypeId !== null),
          (row) => row.roomTypeId,
        ),
      ].map(([id, list]) => [id ?? '', list.map(toPhoto)]),
    ),
  };
}

/** Cards of `roomList`, in the same order. */
async function roomCards(db: Queryable, roomList: readonly RoomRow[]): Promise<PublicRoomCard[]> {
  const roomIds = roomList.map((room) => room.id);
  const typeIds = [...new Set(roomList.map((room) => room.roomTypeId))];
  const [name, feeList, tags, amenityLists, pictures] = await queryAll(
    db,
    () => dormName(db),
    () => fees(db),
    () => tagsByRoom(db, roomIds),
    () => amenitiesByRoom(db, roomList),
    () => photosOf(db, roomIds, typeIds),
  );

  return roomList.map((room) => ({
    number: room.number,
    typeCode: room.typeCode,
    typeName: room.typeName,
    sizeSqm: room.sizeSqm,
    rentSatang: room.rentSatang,
    status: room.status,
    cover: roomPictures(
      room,
      pictures.byRoom.get(room.id) ?? [],
      pictures.byType.get(room.roomTypeId) ?? [],
      name,
    ).cover,
    tags: tags.get(room.id) ?? [],
    amenities: (amenityLists.get(room.id) ?? []).slice(0, MAX_CARD_AMENITIES),
    moveInTotalSatang: computeMoveInCost({
      rentSatang: room.rentSatang,
      depositSatang: room.depositSatang,
      roomTypeId: room.roomTypeId,
      fees: feeList,
    }).totalSatang,
  }));
}

interface LoadedFloor extends Omit<PublicFloor, 'rooms'> {
  id: string;
  rooms: { id: string; card: PublicRoomCard }[];
}

/**
 * Floors from the top, each with its rooms and "ว่าง X/Y" (A5). The ids are for the back office
 * only (rooms/admin-read-model.ts): the public shape has none.
 */
export async function loadFloors(
  db: Queryable,
  query: PublicRoomsQuery,
): Promise<Omit<PublicRooms, 'floors'> & { floors: LoadedFloor[] }> {
  const floorList = await db
    .select({ id: floors.id, number: floors.number, label: floors.label })
    .from(floors)
    .where(isNull(floors.archivedAt))
    .orderBy(desc(floors.number));

  // The type, price and floor filters decide which rooms count; "available only" does not.
  const counted = await selectRooms(
    db,
    and(
      query.floor === undefined ? undefined : eq(floors.number, query.floor),
      query.type === undefined ? undefined : eq(roomTypes.code, query.type),
      query.min === undefined ? undefined : gte(rooms.monthlyRentSatang, query.min * 100),
      query.max === undefined ? undefined : lte(rooms.monthlyRentSatang, query.max * 100),
    ),
  ).orderBy(desc(floors.number), ...roomOrder);

  const shown = query.available ? counted.filter((room) => room.status === 'AVAILABLE') : counted;
  const cards = await roomCards(db, shown);
  const cardsByFloor = groupBy(
    shown.map(({ id, floorNumber }, index) => ({ id, floorNumber, card: cards[index] })),
    (entry) => entry.floorNumber,
  );
  const countedByFloor = groupBy(counted, (room) => room.floorNumber);

  const result = floorList
    .filter((floor) => query.floor === undefined || floor.number === query.floor)
    .map((floor): LoadedFloor => {
      const inFloor = countedByFloor.get(floor.number) ?? [];
      return {
        ...floor,
        availableCount: inFloor.filter((room) => room.status === 'AVAILABLE').length,
        totalCount: inFloor.length,
        rooms: (cardsByFloor.get(floor.number) ?? []).flatMap(({ id, card }) =>
          card ? [{ id, card }] : [],
        ),
      };
    });

  return {
    floors: result,
    summary: {
      availableCount: result.reduce((sum, floor) => sum + floor.availableCount, 0),
      totalCount: result.reduce((sum, floor) => sum + floor.totalCount, 0),
    },
    floorOptions: floorList.map(({ number, label }) => ({ number, label })),
  };
}

/** GET /api/public/rooms */
export async function listRooms(db: Queryable, query: PublicRoomsQuery): Promise<PublicRooms> {
  const { floors: loaded, ...rest } = await loadFloors(db, query);
  return {
    ...rest,
    floors: loaded.map(({ id: _id, rooms: inFloor, ...floor }) => ({
      ...floor,
      rooms: inFloor.map(({ card }) => card),
    })),
  };
}

/**
 * GET /api/public/room-suggestions: up to `limit` available rooms, those of `type` first, then from
 * the top floor in the order of /rooms. The database picks the rooms, so only they are loaded.
 */
export async function listRoomSuggestions(
  db: Queryable,
  { limit, exclude, type }: PublicRoomSuggestionsQuery,
): Promise<PublicRoomSuggestions> {
  const suggested = await selectRooms(
    db,
    and(
      eq(roomStatusView.status, 'AVAILABLE'),
      exclude === undefined ? undefined : ne(lowerNumber, exclude.toLowerCase()),
    ),
  )
    .orderBy(
      ...(type === undefined ? [] : [desc(eq(roomTypes.code, type))]),
      desc(floors.number),
      ...roomOrder,
    )
    .limit(limit);
  return roomCards(db, suggested);
}

/**
 * GET /api/public/rooms/:roomNumber, or null for a number that is not a live room. Any letter case
 * finds the room; the answer has the number as it is stored.
 */
export async function getRoomDetail(
  db: Queryable,
  roomNumber: string,
): Promise<PublicRoomDetail | null> {
  const [room] = await db
    .select({
      ...roomColumns,
      floorLabel: floors.label,
      typeDescription: roomTypes.description,
      roomTourUrl: rooms.tourUrl,
      typeTourUrl: roomTypes.tourUrl,
      floorPlanFileId: roomTypes.floorPlanFileId,
    })
    .from(rooms)
    .innerJoin(floors, eq(floors.id, rooms.floorId))
    .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
    .innerJoin(roomStatusView, eq(roomStatusView.roomId, rooms.id))
    .where(and(liveRoom, eq(lowerNumber, roomNumber.toLowerCase())));
  if (!room) return null;

  const [name, feeList, tags, amenityLists, pictures, rateRow, floorPlan] = await Promise.all([
    dormName(db),
    fees(db),
    tagsByRoom(db, [room.id]),
    amenitiesByRoom(db, [room]),
    photosOf(db, [room.id], [room.roomTypeId]),
    rates(db),
    room.floorPlanFileId === null
      ? Promise.resolve(undefined)
      : db
          .select({ id: files.id })
          .from(files)
          .where(and(eq(files.id, room.floorPlanFileId), isPublicFile))
          .then(([row]) => row),
  ]);

  const { cover, ogImage, gallery } = roomPictures(
    room,
    pictures.byRoom.get(room.id) ?? [],
    pictures.byType.get(room.roomTypeId) ?? [],
    name,
  );

  return {
    number: room.number,
    floor: { number: room.floorNumber, label: room.floorLabel },
    typeCode: room.typeCode,
    typeName: room.typeName,
    typeDescription: room.typeDescription,
    sizeSqm: room.sizeSqm,
    rentSatang: room.rentSatang,
    depositSatang: room.depositSatang,
    status: room.status,
    cover,
    ogImage,
    gallery,
    tags: tags.get(room.id) ?? [],
    amenities: amenityLists.get(room.id) ?? [],
    moveInCost: computeMoveInCost({
      rentSatang: room.rentSatang,
      depositSatang: room.depositSatang,
      roomTypeId: room.roomTypeId,
      fees: feeList,
    }),
    rates: rateRow,
    floorPlan: floorPlan ? { src: mediaSrc(floorPlan.id), alt: floorPlanAlt(room.typeName) } : null,
    tourUrl: room.roomTourUrl ?? room.typeTourUrl,
  };
}

/** GET /api/public/site. `indexable` comes from SITE_INDEXABLE. */
export async function getSite(db: Queryable, indexable: boolean): Promise<PublicSite> {
  const [profile] = await db
    .select({
      name: settings.dormName,
      tagline: settings.tagline,
      description: settings.description,
      logoFileId: settings.logoFileId,
      line: settings.addressLine,
      subdistrict: settings.subdistrict,
      district: settings.district,
      province: settings.province,
      postalCode: settings.postalCode,
      mapUrl: settings.mapUrl,
      lat: settings.geoLat,
      lng: settings.geoLng,
      phone: settings.contactPhone,
      lineId: settings.lineId,
      waterSatangPerUnit: settings.waterRateSatang,
      electricSatangPerUnit: settings.electricRateSatang,
      features: {
        requireDepositSlip: settings.requireDepositSlip,
        visitsEnabled: settings.visitsEnabled,
      },
    })
    .from(settings)
    .where(eq(settings.id, 1));
  if (!profile) throw new Error('the settings row (id = 1) is missing');

  const [logo, heroes, places, [totals]] = await Promise.all([
    profile.logoFileId === null
      ? Promise.resolve(undefined)
      : db
          .select({ id: files.id })
          .from(files)
          .where(and(eq(files.id, profile.logoFileId), isPublicFile))
          .then(([row]) => row),
    db
      .select({ fileId: dormImages.fileId, alt: dormImages.altText, variants: files.variants })
      .from(dormImages)
      .innerJoin(files, eq(files.id, dormImages.fileId))
      .where(isPublicFile)
      .orderBy(asc(dormImages.sortOrder), asc(dormImages.createdAt), asc(dormImages.id)),
    db
      .select({
        name: nearbyPlaces.nameTh,
        category: nearbyPlaces.category,
        distanceM: nearbyPlaces.distanceM,
        note: nearbyPlaces.note,
      })
      .from(nearbyPlaces)
      .orderBy(asc(nearbyPlaces.sortOrder), asc(nearbyPlaces.createdAt), asc(nearbyPlaces.id)),
    db
      .select({
        availableCount: sql<number>`count(*) FILTER (WHERE ${roomStatusView.status} = 'AVAILABLE')::int`,
        totalCount: sql<number>`count(*)::int`,
        minRentSatang: sql<number | null>`min(${rooms.monthlyRentSatang})`,
        maxRentSatang: sql<number | null>`max(${rooms.monthlyRentSatang})`,
      })
      .from(rooms)
      .innerJoin(floors, eq(floors.id, rooms.floorId))
      .innerJoin(roomStatusView, eq(roomStatusView.roomId, rooms.id))
      .where(liveRoom),
  ]);

  const [firstHero] = heroes;
  return {
    name: profile.name,
    tagline: profile.tagline,
    description: profile.description,
    logo: logo ? { src: mediaSrc(logo.id), alt: logoAlt(profile.name) } : null,
    heroImages: heroes.map((hero) => ({ src: mediaSrc(hero.fileId), alt: hero.alt })),
    address: {
      line: profile.line,
      subdistrict: profile.subdistrict,
      district: profile.district,
      province: profile.province,
      postalCode: profile.postalCode,
    },
    mapUrl: profile.mapUrl,
    geo:
      profile.lat === null || profile.lng === null ? null : { lat: profile.lat, lng: profile.lng },
    phone: profile.phone,
    lineId: profile.lineId,
    nearbyPlaces: places,
    rates: {
      waterSatangPerUnit: profile.waterSatangPerUnit,
      electricSatangPerUnit: profile.electricSatangPerUnit,
    },
    rooms: {
      availableCount: totals?.availableCount ?? 0,
      totalCount: totals?.totalCount ?? 0,
    },
    priceRange:
      totals?.minRentSatang == null || totals.maxRentSatang == null
        ? null
        : { minRentSatang: totals.minRentSatang, maxRentSatang: totals.maxRentSatang },
    indexable,
    features: profile.features,
    ogImage: ogImageOf(firstHero ?? null),
  };
}

/** GET /api/public/room-types: live types, in their order, for the type filter. */
export async function listRoomTypes(db: Queryable): Promise<PublicRoomType[]> {
  return db
    .select({ code: roomTypes.code, name: roomTypes.nameTh })
    .from(roomTypes)
    .where(isNull(roomTypes.archivedAt))
    .orderBy(asc(roomTypes.sortOrder), asc(roomTypes.code));
}

const toIso = (value: Date | string) => new Date(value).toISOString();

/**
 * GET /api/public/sitemap: every live room with the time its page last changed. The page shows the
 * room status, so a change of the room's bookings or tenancies counts too.
 */
export async function getSitemap(db: Queryable): Promise<PublicSitemap> {
  const photoChanged = sql`(SELECT max(${photos.updatedAt}) FROM ${photos}
    WHERE ${photos.roomId} = ${rooms.id} OR ${photos.roomTypeId} = ${rooms.roomTypeId})`;
  const statusChanged = sql`greatest(
    (SELECT max(${bookings.updatedAt}) FROM ${bookings} WHERE ${bookings.roomId} = ${rooms.id}),
    (SELECT max(${tenancies.updatedAt}) FROM ${tenancies} WHERE ${tenancies.roomId} = ${rooms.id}))`;
  const [roomRows, [site]] = await Promise.all([
    db
      .select({
        number: rooms.number,
        lastModified: sql<string>`greatest(${rooms.updatedAt}, ${roomTypes.updatedAt}, ${floors.updatedAt}, ${photoChanged}, ${statusChanged})`,
      })
      .from(rooms)
      .innerJoin(floors, eq(floors.id, rooms.floorId))
      .innerJoin(roomTypes, eq(roomTypes.id, rooms.roomTypeId))
      .where(liveRoom)
      .orderBy(desc(floors.number), ...roomOrder),
    db
      .select({
        lastModified: sql<string>`greatest(${settings.updatedAt},
          (SELECT max(${dormImages.updatedAt}) FROM ${dormImages}),
          (SELECT max(${nearbyPlaces.updatedAt}) FROM ${nearbyPlaces}))`,
      })
      .from(settings)
      .where(eq(settings.id, 1)),
  ]);
  return {
    rooms: roomRows.map((room) => ({
      number: room.number,
      lastModified: toIso(room.lastModified),
    })),
    siteLastModified: toIso(site?.lastModified ?? new Date(0)),
  };
}
