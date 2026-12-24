'use client';

import { formatBaht } from '@tew-resident/shared/money';
import { roomPhotoAlt } from '@tew-resident/shared/photo-alt';
import {
  type AdminRoom,
  type AdminRoomCard,
  adminRoomSchema,
  ROOM_BLOCKER_TH,
} from '@tew-resident/shared/schemas/rooms';
import { ExternalLink, Images, Pencil, Trash2, Wrench } from 'lucide-react';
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
import { PhotoManager } from './PhotoManager';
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
  /** The same, but what the dialog says about it has to be read first. */
  onGone: () => void;
  /** How an upload ended after the dialog was closed on it. */
  onNotice: (message: string, isProblem: boolean) => void;
}

const actionClass = 'w-full justify-start';

type StepName = 'edit' | 'photos';
const STEP_TITLE: Record<StepName, (number: string) => string> = {
  edit: (number) => `แก้ไขห้อง ${number}`,
  photos: (number) => `รูปของห้อง ${number}`,
};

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
  const { room, floorLabel, floors, catalog, onDone, onRemove, onStale, onGone, onNotice } = props;
  /** `record`: the room as it is now; null while it is being read. */
  const [step, setStep] = useState<{ name: StepName; record: AdminRoom | null } | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [isBusy, setBusy] = useState(false);
  const isRunning = useRef(false);
  const path = `/api/admin/rooms/${room.id}` as const;
  const isClosed = room.status === 'MAINTENANCE';

  async function goTo(name: StepName) {
    setError(null);
    setStep({ name, record: null });
    try {
      const now = await apiRequest('GET', path, { schema: adminRoomSchema });
      if (now.archivedAt !== null) {
        throw new ApiError(409, 'INVALID_TRANSITION', 'ห้องนี้ถูกย้ายไปที่เก็บแล้ว กรุณากู้คืนก่อนแก้ไข');
      }
      setStep({ name, record: now });
    } catch (failure) {
      setStep(null);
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

  if (step?.record === null) {
    return (
      <div className="space-y-4">
        <AdminDialogTitle>{STEP_TITLE[step.name](room.number)}</AdminDialogTitle>
        <LoadingState />
      </div>
    );
  }
  if (step?.name === 'edit') {
    return (
      <RoomForm
        floors={floors}
        catalog={catalog}
        room={step.record}
        onSaved={onDone}
        onGone={onGone}
      />
    );
  }
  if (step?.name === 'photos') {
    const { id, number, sizeSqm, roomType, photos } = step.record;
    const ofType = catalog.roomTypes.find((type) => type.id === roomType.id)?.photos.length ?? 0;
    return (
      <PhotoManager
        title={STEP_TITLE.photos(number)}
        owner={{ kind: 'room', id }}
        photos={photos}
        defaultAlt={(category) =>
          roomPhotoAlt({ roomNumber: number, typeName: roomType.name, sizeSqm, category })
        }
        note={(count) => <PhotosNote own={count} ofType={ofType} typeName={roomType.name} />}
        onChanged={() => undefined}
        onNotice={onNotice}
      />
    );
  }

  const who = holder(room);
  return (
    <div className="space-y-4">
      <AdminDialogTitle>{`ห้อง ${room.number}`}</AdminDialogTitle>
      <div className="-mt-3 space-y-1">
        <RoomStatusBadge status={room.status} />
        <p className="text-sm text-ink-muted">
          {room.typeName} · {room.sizeSqm} ตร.ม. · {floorLabel} · {formatBaht(room.rentSatang)}/เดือน
        </p>
        {who ? <p className="text-sm font-semibold break-words text-ink">{who}</p> : null}
      </div>
      <FormError error={error} />
      <div className="space-y-2">
        <Button type="button" className={actionClass} onClick={() => void goTo('edit')}>
          <Pencil aria-hidden="true" />
          แก้ไขข้อมูลห้อง
        </Button>
        <Button
          type="button"
          variant="secondary"
          className={actionClass}
          onClick={() => void goTo('photos')}
        >
          <Images aria-hidden="true" />
          รูปของห้อง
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

/**
 * What the site shows for this room. The rule is that of apps/api, public/gallery.ts: the photos of
 * the room, then those of its type; the cover is the room's own as soon as it has one.
 */
function PhotosNote({ own, ofType, typeName }: { own: number; ofType: number; typeName: string }) {
  const typePhotos = `รูปของประเภท ${typeName} ${ofType} รูป`;
  if (own > 0) {
    return ofType > 0 ? (
      <p>เว็บแสดงรูปของห้องนี้ก่อน แล้วต่อด้วย{typePhotos} ส่วนรูปปกเป็นรูปของห้องนี้</p>
    ) : (
      <p>เว็บแสดงรูปของห้องนี้</p>
    );
  }
  if (ofType === 0) {
    return <p>ห้องนี้และประเภท {typeName} ยังไม่มีรูป เว็บจึงแสดงภาพสำรองของหอพักแทน</p>;
  }
  return (
    <>
      <p className="inline-flex items-center gap-1 rounded-full bg-primary-tint px-2.5 py-0.5 font-semibold text-ink">
        <Images aria-hidden="true" className="size-4 text-primary" />
        ใช้รูปของประเภทห้อง
      </p>
      <p>
        ตอนนี้เว็บแสดง{typePhotos} ถ้าเพิ่มรูปที่นี่ รูปของห้องนี้จะขึ้นก่อนและใช้เป็นรูปปก ส่วนรูปของประเภทยังแสดงต่อท้าย
      </p>
    </>
  );
}
