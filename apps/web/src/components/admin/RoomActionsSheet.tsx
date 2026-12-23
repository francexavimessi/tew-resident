'use client';

import { formatBaht } from '@tew-resident/shared/money';
import {
  type AdminRoom,
  type AdminRoomCard,
  adminRoomSchema,
  ROOM_BLOCKER_TH,
} from '@tew-resident/shared/schemas/rooms';
import { ExternalLink, Pencil, Trash2, Wrench } from 'lucide-react';
import { useRef, useState } from 'react';

import { roomHref } from '@/components/floor-plan/PublicRoomLink';
import { FormError } from '@/components/forms/FormError';
import { RoomStatusBadge } from '@/components/room/RoomStatusBadge';
import { LoadingState } from '@/components/states/LoadingState';
import { Button, buttonVariants } from '@/components/ui/button';
import { apiRequest } from '@/lib/api/client';
import { ApiError, isNotFound, toApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';
import { cn } from '@/lib/utils';

import { AdminDialogTitle } from './AdminDialog';
import type { FloorItem, RoomCatalog } from './room-catalog';
import { RoomForm } from './RoomForm';

export interface RoomActionsSheetProps {
  /** As the plan has it. */
  room: AdminRoomCard;
  floorLabel: string;
  floors: readonly FloorItem[];
  catalog: RoomCatalog;
  /** Something was changed; says what. */
  onDone: (message: string) => void;
  onRemove: () => void;
  /** The server knows better than the plan: read it again. */
  onStale: () => void;
}

const actionClass = 'w-full justify-start';

/** Who has the room now, if anybody. */
function holder({ tenantName, activeBookingStatus }: AdminRoomCard): string | null {
  if (tenantName !== null) return `ผู้อาศัย: ${tenantName}`;
  if (activeBookingStatus === null) return null;
  return ROOM_BLOCKER_TH[
    activeBookingStatus === 'APPROVED' ? 'APPROVED_BOOKING' : 'PENDING_BOOKING'
  ];
}

/** Everything an admin can do with one room (AC-17). Goes inside an AdminDialog. */
export function RoomActionsSheet(props: RoomActionsSheetProps) {
  const { room, floorLabel, floors, catalog, onDone, onRemove, onStale } = props;
  const [editing, setEditing] = useState<'loading' | AdminRoom | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [isBusy, setBusy] = useState(false);
  const isRunning = useRef(false);
  const path = `/api/admin/rooms/${room.id}` as const;
  const isClosed = room.status === 'MAINTENANCE';

  async function edit() {
    setError(null);
    setEditing('loading');
    try {
      const now = await apiRequest('GET', path, { schema: adminRoomSchema });
      if (now.archivedAt !== null) {
        throw new ApiError(409, 'INVALID_TRANSITION', 'ห้องนี้ถูกย้ายไปที่เก็บแล้ว กรุณากู้คืนก่อนแก้ไข');
      }
      setEditing(now);
    } catch (failure) {
      setEditing(null);
      setError(
        isNotFound(failure) ? new ApiError(404, 'NOT_FOUND', 'ห้องนี้ถูกลบไปแล้ว') : toApiError(failure),
      );
      onStale();
    }
  }

  async function setMaintenance(on: boolean) {
    if (isRunning.current) return;
    isRunning.current = true;
    setBusy(true);
    setError(null);
    try {
      await sendOnce(
        () => apiRequest('PUT', `${path}/maintenance`, { body: { on }, schema: adminRoomSchema }),
        async () => {
          const now = await apiRequest('GET', path, { schema: adminRoomSchema });
          return (now.status === 'MAINTENANCE') === on ? now : undefined;
        },
      );
      onDone(on ? `ปิดปรับปรุงห้อง ${room.number} แล้ว` : `เปิดให้จองห้อง ${room.number} แล้ว`);
    } catch (failure) {
      setError(toApiError(failure));
      onStale();
    } finally {
      isRunning.current = false;
      setBusy(false);
    }
  }

  if (editing === 'loading') {
    return (
      <div className="space-y-4">
        <AdminDialogTitle>{`แก้ไขห้อง ${room.number}`}</AdminDialogTitle>
        <LoadingState />
      </div>
    );
  }
  if (editing !== null) {
    return <RoomForm floors={floors} catalog={catalog} room={editing} onSaved={onDone} />;
  }

  const who = holder(room);
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <AdminDialogTitle>{`ห้อง ${room.number}`}</AdminDialogTitle>
        <RoomStatusBadge status={room.status} />
        <p className="text-sm text-ink-muted">
          {room.typeName} · {room.sizeSqm} ตร.ม. · {floorLabel} · {formatBaht(room.rentSatang)}/เดือน
        </p>
        {who ? <p className="text-sm font-semibold break-words text-ink">{who}</p> : null}
      </div>
      <FormError error={error} />
      <div className="space-y-2">
        <Button type="button" className={actionClass} onClick={() => void edit()}>
          <Pencil aria-hidden="true" />
          แก้ไขข้อมูลห้อง
        </Button>
        {isClosed || room.status === 'AVAILABLE' ? (
          <Button
            type="button"
            variant="secondary"
            aria-disabled={isBusy || undefined}
            className={cn(actionClass, 'aria-disabled:opacity-60')}
            onClick={() => void setMaintenance(!isClosed)}
          >
            <Wrench aria-hidden="true" />
            {isBusy ? 'กำลังบันทึก…' : isClosed ? 'เปิดให้จองอีกครั้ง' : 'ปิดปรับปรุง'}
          </Button>
        ) : null}
        <a
          href={roomHref(room.number)}
          target="_blank"
          rel="noreferrer"
          className={cn(buttonVariants({ variant: 'secondary' }), actionClass)}
        >
          <ExternalLink aria-hidden="true" />
          ดูหน้าห้องบนเว็บ<span className="sr-only"> (เปิดแท็บใหม่)</span>
        </a>
        <Button type="button" variant="ghost" className={actionClass} onClick={onRemove}>
          <Trash2 aria-hidden="true" />
          ลบห้องนี้
        </Button>
      </div>
    </div>
  );
}
