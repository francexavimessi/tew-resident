'use client';

import {
  type AdminFloorPlan as Plan,
  type AdminRoomCard,
  MAX_ROOMS_PER_REMOVAL,
} from '@tew-resident/shared/schemas/rooms';
import { Archive, ListChecks, Pencil, Plus, Shapes, Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { FloorPlan } from '@/components/floor-plan/FloorPlan';
import { RoomCardBody, roomTileClassName } from '@/components/floor-plan/RoomCardBody';
import { EmptyState } from '@/components/states/EmptyState';
import { Button, buttonVariants } from '@/components/ui/button';
import { TipBox } from '@/components/ui/TipBox';
import { ROOM_TYPES_PAGE } from '@/lib/admin-pages';
import { useRefreshOnReturn } from '@/lib/use-refresh-on-return';
import { cn } from '@/lib/utils';

import { AdminDialog, AdminDialogTitle } from './AdminDialog';
import { BulkRoomGenerator } from './BulkRoomGenerator';
import { FloorForm } from './FloorForm';
import { type RemovalTarget, RemoveRoomsDialog } from './RemoveRoomsDialog';
import { NO_NOTICE, type Notice, ResultBar } from './ResultBar';
import { hasRoomTypes, type RoomCatalog } from './room-catalog';
import { RoomActionsSheet } from './RoomActionsSheet';
import { RoomForm } from './RoomForm';

/** The one dialog of the page. Some steps lead to another without closing it. */
type Open =
  | { step: 'room'; roomId: string }
  | { step: 'floor'; floorId: string }
  | { step: 'editFloor'; floorId: string }
  | { step: 'newFloor' }
  | { step: 'newRoom'; floorId: string }
  | { step: 'manyRooms'; floorId?: string }
  | { step: 'remove'; target: RemovalTarget };

const tileId = (roomId: string) => `room-${roomId}`;

export interface AdminFloorPlanProps {
  /** GET /api/admin/floor-plan. New data keeps what is chosen, open and in focus. */
  plan: Plan;
  catalog: RoomCatalog;
}

/**
 * /admin/rooms: the floor plan of the public site, with a button for each room and floor instead of
 * a link, and a mode to choose many rooms (AC-17, AC-30, AC-39).
 */
export function AdminFloorPlan({ plan, catalog }: AdminFloorPlanProps) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [isChoosing, setChoosing] = useState(false);
  const [chosenIds, setChosenIds] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<Notice>(NO_NOTICE);
  /** A change was made: what had the focus may be gone from the new plan. */
  const hasChanged = useRef(false);

  // A refresh that fails would lose the choice.
  useRefreshOnReturn(chosenIds.size === 0);

  /** To be read again when the dialog closes. */
  const isOld = useRef(false);

  const { floors } = plan;
  const rooms = floors.flatMap((floor) => floor.rooms);
  // Rooms that are gone are not chosen any more, whoever removed them.
  const chosen = rooms.filter(({ id }) => chosenIds.has(id));
  const canAddRooms = floors.length > 0 && hasRoomTypes(catalog);

  useEffect(() => {
    if (!hasChanged.current) return;
    hasChanged.current = false;
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [plan]);

  function done(step: Open, result: string) {
    // Not another dialog that was opened while the answer was on its way.
    setOpen((current) => (current === step ? null : current));
    setNotice({ message: result });
    hasChanged.current = true;
    router.refresh();
  }

  function choose(ids: readonly string[], isChosen: boolean) {
    setChosenIds((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (isChosen) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function stopChoosing() {
    setChoosing(false);
    setChosenIds(new Set());
    // The bar with this button goes away.
    heading.current?.focus({ preventScroll: true });
  }

  function close() {
    setOpen(null);
    // The removal may have found that rooms are gone.
    if (open?.step === 'remove' || isOld.current) router.refresh();
    isOld.current = false;
  }

  const addFloor = (
    <Button type="button" variant="secondary" onClick={() => setOpen({ step: 'newFloor' })}>
      <Plus aria-hidden="true" />
      เพิ่มชั้น
    </Button>
  );

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold text-ink outline-none">
            ห้อง
          </h1>
          <p className="text-sm text-ink-muted">
            {floors.length} ชั้น · ว่าง {plan.summary.availableCount}/{plan.summary.totalCount} ห้อง
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canAddRooms ? (
            <Button type="button" onClick={() => setOpen({ step: 'manyRooms' })}>
              <Plus aria-hidden="true" />
              เพิ่มห้องหลายห้อง
            </Button>
          ) : null}
          {addFloor}
          {rooms.length > 0 && !isChoosing ? (
            <Button type="button" variant="secondary" onClick={() => setChoosing(true)}>
              <ListChecks aria-hidden="true" />
              เลือกหลายห้อง
            </Button>
          ) : null}
          <Link
            href={ROOM_TYPES_PAGE.href}
            prefetch={false}
            className={buttonVariants({ variant: 'ghost' })}
          >
            <Shapes aria-hidden="true" />
            {ROOM_TYPES_PAGE.label}
          </Link>
          <Link
            href="/admin/rooms/archived"
            prefetch={false}
            className={buttonVariants({ variant: 'ghost' })}
          >
            <Archive aria-hidden="true" />
            ที่เก็บห้อง
          </Link>
        </div>
      </div>

      {hasRoomTypes(catalog) ? null : (
        <TipBox title="ยังไม่มีประเภทห้อง จึงยังเพิ่มห้องไม่ได้" className="mb-5">
          <p>
            ห้องทุกห้องต้องมีประเภท เช่น แอร์ หรือพัดลม{' '}
            <Link href={ROOM_TYPES_PAGE.href} prefetch={false} className="font-semibold underline">
              เพิ่มประเภทห้องก่อน
            </Link>
          </p>
        </TipBox>
      )}

      {floors.length === 0 ? (
        <EmptyState
          title="ยังไม่มีชั้น"
          description="เพิ่มชั้นแรกของหอพักก่อน แล้วค่อยเพิ่มห้องในชั้นนั้น"
          action={addFloor}
        />
      ) : (
        <FloorPlan
          floors={floors}
          emptyFloorText="ยังไม่มีห้องในชั้นนี้"
          columnsClassName="grid-cols-3 sm:grid-cols-5 xl:grid-cols-10"
          renderFloorActions={({ id, label, rooms: ofFloor }) => {
            if (!isChoosing) {
              return (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`จัดการ ${label}`}
                  onClick={() => setOpen({ step: 'floor', floorId: id })}
                >
                  จัดการ
                </Button>
              );
            }
            if (ofFloor.length === 0) return null;
            const isAll = ofFloor.every((room) => chosenIds.has(room.id));
            return (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  choose(
                    ofFloor.map((room) => room.id),
                    !isAll,
                  )
                }
              >
                {isAll ? 'ไม่เลือกห้องใน' : 'เลือกทุกห้องใน'} {label}
              </Button>
            );
          }}
          renderRoom={(room) =>
            isChoosing ? (
              <label
                className={cn(
                  roomTileClassName(room.status),
                  'relative scroll-mb-32 cursor-pointer pt-7 has-checked:ring-3 has-checked:ring-primary has-focus-visible:outline-2 has-focus-visible:outline-offset-4 has-focus-visible:outline-primary',
                )}
              >
                <input
                  type="checkbox"
                  checked={chosenIds.has(room.id)}
                  onChange={(event) => choose([room.id], event.target.checked)}
                  className="absolute top-1.5 left-1.5 size-5 accent-primary outline-none"
                />
                <AdminTile room={room} />
              </label>
            ) : (
              <button
                type="button"
                id={tileId(room.id)}
                aria-haspopup="dialog"
                onClick={() => setOpen({ step: 'room', roomId: room.id })}
                className={cn(roomTileClassName(room.status), 'scroll-mb-20')}
              >
                <AdminTile room={room} />
              </button>
            )
          }
        />
      )}

      <div className="sticky bottom-0 z-30 space-y-2 py-3">
        <ResultBar {...notice} onDismiss={() => setNotice(NO_NOTICE)} />
        {isChoosing ? (
          <section
            aria-label="ห้องที่เลือก"
            className="flex flex-wrap items-center gap-2 rounded-xl bg-sidebar px-3 py-2.5 text-sm text-white shadow-[0_6px_24px_rgb(23_37_61/0.14)]"
          >
            <p className="line-clamp-2 min-w-0 flex-1 basis-40 font-semibold">
              {chosen.length === 0
                ? 'แตะห้องที่ต้องการเลือก'
                : `เลือก ${chosen.length} ห้อง: ${chosen.map(({ number }) => number).join(', ')}`}
            </p>
            {chosen.length > MAX_ROOMS_PER_REMOVAL ? (
              <p>ลบได้ครั้งละไม่เกิน {MAX_ROOMS_PER_REMOVAL} ห้อง</p>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              disabled={chosen.length === 0 || chosen.length > MAX_ROOMS_PER_REMOVAL}
              onClick={() =>
                setOpen({
                  step: 'remove',
                  target: { kind: 'rooms', ids: chosen.map(({ id }) => id) },
                })
              }
            >
              <Trash2 aria-hidden="true" />
              ลบที่เลือก
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="text-white hover:bg-white/10 focus-visible:outline-white"
              onClick={stopChoosing}
            >
              เลิกเลือก
            </Button>
          </section>
        ) : null}
      </div>

      <AdminDialog isOpen={open !== null} onClose={close}>
        {open ? (
          <Step
            open={open}
            plan={plan}
            catalog={catalog}
            goTo={setOpen}
            onDone={(result) => done(open, result)}
            onStale={() => router.refresh()}
            onGone={() => {
              isOld.current = true;
            }}
            onNotice={(message, isProblem) => setNotice({ message, isProblem })}
            onClose={close}
          />
        ) : null}
      </AdminDialog>
    </div>
  );
}

const NEW_BOOKING = { PENDING: 'รออนุมัติ', APPROVED: 'อนุมัติแล้ว' } as const;

/** The public tile, and what only admins may see. */
function AdminTile({ room }: { room: AdminRoomCard }) {
  return (
    <>
      <RoomCardBody room={room} />{' '}
      {room.tenantName ? (
        <span className="w-full truncate text-xs text-ink">{room.tenantName}</span>
      ) : null}{' '}
      {room.activeBookingStatus ? (
        <span className="rounded-full border border-status-reserved-border bg-status-reserved-bg px-1.5 text-xs font-semibold text-status-reserved-ink">
          {NEW_BOOKING[room.activeBookingStatus]}
        </span>
      ) : null}{' '}
      {room.unpaidBillCount > 0 ? (
        <span className="rounded-full bg-cta px-1.5 text-xs font-semibold text-white">
          ค้างบิล {room.unpaidBillCount}
        </span>
      ) : null}
    </>
  );
}

function Step({
  open,
  plan,
  catalog,
  goTo,
  onDone,
  onStale,
  onGone,
  onNotice,
  onClose,
}: {
  open: Open;
  plan: Plan;
  catalog: RoomCatalog;
  goTo: (next: Open) => void;
  onDone: (message: string) => void;
  onStale: () => void;
  onGone: () => void;
  onNotice: (message: string, isProblem: boolean) => void;
  onClose: () => void;
}) {
  const { floors } = plan;
  const items = floors.map(({ id, number, label }) => ({ id, number, label }));
  const gone = <Gone onClose={onClose} />;

  if (open.step === 'newFloor') return <FloorForm onSaved={onDone} />;
  if (open.step === 'remove') {
    return <RemoveRoomsDialog target={open.target} onClose={onClose} onRemoved={onDone} />;
  }
  if (open.step === 'newRoom') {
    return <RoomForm floors={items} floorId={open.floorId} catalog={catalog} onSaved={onDone} />;
  }
  if (open.step === 'manyRooms') {
    return (
      <BulkRoomGenerator
        floors={items}
        floorId={open.floorId}
        catalog={catalog}
        onCreated={onDone}
      />
    );
  }
  if (open.step === 'room') {
    const floor = floors.find(({ rooms }) => rooms.some(({ id }) => id === open.roomId));
    const room = floor?.rooms.find(({ id }) => id === open.roomId);
    if (!floor || !room) return gone;
    return (
      <RoomActionsSheet
        room={room}
        floorLabel={floor.label}
        floors={items}
        catalog={catalog}
        onDone={onDone}
        onStale={onStale}
        onGone={onGone}
        onNotice={onNotice}
        onRemove={() => goTo({ step: 'remove', target: { kind: 'rooms', ids: [room.id] } })}
      />
    );
  }

  const floor = items.find(({ id }) => id === open.floorId);
  if (!floor) return gone;
  if (open.step === 'editFloor')
    return <FloorForm floor={floor} onSaved={onDone} onGone={onGone} />;
  const { id: floorId, label } = floor;
  return (
    <div className="space-y-4">
      <AdminDialogTitle>{label}</AdminDialogTitle>
      <div className="space-y-2">
        {hasRoomTypes(catalog) ? (
          <>
            <Button
              type="button"
              className="w-full justify-start"
              onClick={() => goTo({ step: 'manyRooms', floorId })}
            >
              <Plus aria-hidden="true" />
              เพิ่มหลายห้อง
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="w-full justify-start"
              onClick={() => goTo({ step: 'newRoom', floorId })}
            >
              <Plus aria-hidden="true" />
              เพิ่มห้องเดียว
            </Button>
          </>
        ) : null}
        <Button
          type="button"
          variant="secondary"
          className="w-full justify-start"
          onClick={() => goTo({ step: 'editFloor', floorId })}
        >
          <Pencil aria-hidden="true" />
          แก้ไขชั้น
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="w-full justify-start"
          onClick={() => goTo({ step: 'remove', target: { kind: 'floors', ids: [floorId] } })}
        >
          <Trash2 aria-hidden="true" />
          ลบชั้นและห้องในชั้นนี้
        </Button>
      </div>
    </div>
  );
}

/** Somebody else removed what the dialog is about while it was open. */
function Gone({ onClose }: { onClose: () => void }) {
  return (
    <div className="space-y-4">
      <AdminDialogTitle>รายการนี้ถูกลบไปแล้ว</AdminDialogTitle>
      <Button type="button" variant="secondary" onClick={onClose}>
        ปิด
      </Button>
    </div>
  );
}
