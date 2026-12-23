import type { Metadata } from 'next';
import Link from 'next/link';

import { FloorChips } from '@/components/floor-plan/FloorChips';
import { FloorPlan } from '@/components/floor-plan/FloorPlan';
import { RoomQuickView } from '@/components/floor-plan/RoomQuickView';
import { RoomFilters } from '@/components/room/RoomFilters';
import { RoomPhotoGrid } from '@/components/room/RoomPhotoGrid';
import { ViewToggle } from '@/components/room/ViewToggle';
import { EmptyState } from '@/components/states/EmptyState';
import { buttonVariants } from '@/components/ui/button';
import type { PublicRooms } from '@/lib/api/public-types';
import { ApiError, getRooms, getRoomTypes, getSite } from '@/lib/api/server';
import {
  emptyFloorText,
  isFiltered,
  readRoomsSearch,
  type RoomsFilters,
  roomsHref,
  type SearchParams,
  selectedFloor,
} from '@/lib/rooms-search';
import { roomsMetadata } from '@/lib/seo/metadata';

/** The same title, description and canonical (/rooms) for every filter and view (AC-34). */
export async function generateMetadata(): Promise<Metadata> {
  return roomsMetadata(await getSite().catch(() => null));
}

type RoomsResult =
  { ok: true; rooms: PublicRooms } | { ok: false; fields: Readonly<Record<string, string>> };

/** The rooms for the filters, or the API's Thai messages when a filter is not valid (400). */
async function loadRooms(filters: RoomsFilters): Promise<RoomsResult> {
  try {
    return { ok: true, rooms: await getRooms(filters) };
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) {
      return { ok: false, fields: error.fields ?? {} };
    }
    throw error;
  }
}

/**
 * /rooms (AC-1, AC-2, AC-41): rooms by floor, top floor first, as photo cards (the default) or as
 * a floor plan. Rendered on the server for every request (AC-5, AC-34); the filters, the floor
 * chips and the view are all in the URL, and all of them work without JavaScript.
 */
export default async function RoomsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { view, requestedView, filters } = readRoomsSearch(await searchParams);
  const [types, result] = await Promise.all([getRoomTypes(), loadRooms(filters)]);

  const summary = result.ok ? result.rooms.summary : null;

  return (
    <>
      <div className="bg-primary-tint">
        <div className="mx-auto w-full max-w-6xl px-4 pt-5 pb-4">
          <h1 className="text-2xl font-semibold text-ink md:text-[28px]">
            {summary ? `ห้องว่าง ${summary.availableCount} ห้อง` : 'ห้องว่าง'}
          </h1>
          {summary ? (
            <p className="mt-0.5 text-sm text-ink-muted">จากทั้งหมด {summary.totalCount} ห้อง</p>
          ) : null}
          <div className="mt-4 max-w-md">
            <ViewToggle current={view} filters={filters} />
          </div>
          <div className="mt-4">
            <RoomFilters
              types={types}
              filters={filters}
              view={requestedView}
              errors={result.ok ? undefined : result.fields}
            />
          </div>
        </div>
      </div>

      <div className="mx-auto w-full max-w-6xl px-4 pt-3">
        {result.ok ? (
          <RoomsList
            rooms={result.rooms}
            view={view}
            requestedView={requestedView}
            filters={filters}
          />
        ) : (
          <EmptyState
            className="mt-4"
            title="ตัวกรองไม่ถูกต้อง"
            description="แก้ค่าที่มีข้อความแจ้งด้านบน หรือล้างตัวกรองเพื่อดูห้องทั้งหมด"
            action={
              <Link
                href={roomsHref({}, requestedView)}
                className={buttonVariants({ variant: 'primary' })}
              >
                ล้างตัวกรอง
              </Link>
            }
          />
        )}
      </div>
    </>
  );
}

function RoomsList({
  rooms,
  view,
  requestedView,
  filters,
}: {
  rooms: PublicRooms;
  view: 'photos' | 'plan';
  requestedView: 'photos' | 'plan' | null;
  filters: RoomsFilters;
}) {
  const chips =
    rooms.floorOptions.length > 1 ? (
      <FloorChips
        floors={rooms.floorOptions}
        selected={selectedFloor(filters)}
        hrefFor={(floor) =>
          roomsHref(
            { ...filters, floor: floor === null ? undefined : String(floor) },
            requestedView,
          )
        }
      />
    ) : null;

  if (rooms.floors.length === 0) {
    const filtered = isFiltered(filters) || filters.floor !== undefined;
    return (
      <>
        {chips}
        <EmptyState
          className="mt-4"
          title={filtered ? 'ไม่มีห้องที่ตรงกับตัวกรอง' : 'ยังไม่มีห้องในระบบ'}
          action={
            filtered ? (
              <Link
                href={roomsHref({}, requestedView)}
                className={buttonVariants({ variant: 'primary' })}
              >
                ดูห้องทั้งหมด
              </Link>
            ) : undefined
          }
        />
      </>
    );
  }

  const emptyText = emptyFloorText(filters);
  return (
    <>
      {chips}
      <div className="mt-4">
        {view === 'plan' ? (
          <>
            <p className="mb-3 text-sm text-ink-muted">แตะที่ห้องเพื่อดูรูปและราคา</p>
            <RoomQuickView floors={rooms.floors}>
              <FloorPlan floors={rooms.floors} emptyFloorText={emptyText} />
            </RoomQuickView>
          </>
        ) : (
          <RoomPhotoGrid floors={rooms.floors} emptyFloorText={emptyText} />
        )}
      </div>
    </>
  );
}
