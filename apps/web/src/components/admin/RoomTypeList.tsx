'use client';

import { roomTypePhotoAlt } from '@tew-resident/shared/photo-alt';
import type { Amenity } from '@tew-resident/shared/schemas/catalog';
import { removalSchema } from '@tew-resident/shared/schemas/fields';
import { type RoomType, roomTypeSchema } from '@tew-resident/shared/schemas/room-types';
import { Archive, ArchiveRestore, ImageOff, Images, Map, Pencil, Plus, Trash2 } from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { EmptyState } from '@/components/states/EmptyState';
import { Button } from '@/components/ui/button';
import { TipBox } from '@/components/ui/TipBox';
import { apiRequest } from '@/lib/api/client';
import { type ApiError, toApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';

import { AdminDialog, AdminDialogTitle } from './AdminDialog';
import { ConfirmStep } from './ConfirmDialog';
import { FloorPlanEditor } from './FloorPlanEditor';
import { PhotoManager } from './PhotoManager';
import { NO_NOTICE, type Notice, ResultBar } from './ResultBar';
import { RoomTypeForm } from './RoomTypeForm';
import { SortableList } from './SortableList';
import { useSavedOrder } from './use-saved-order';

const roomTypesSchema = z.array(roomTypeSchema);
const readTypes = () => apiRequest('GET', '/api/admin/room-types', { schema: roomTypesSchema });

/** The one dialog of the page. The steps of a type lead to another without closing it. */
type Open =
  { step: 'new' } | { step: 'type' | 'edit' | 'photos' | 'floorPlan' | 'remove'; id: string };

export interface RoomTypeListProps {
  /** GET /api/admin/room-types: all of them, in the order of the site. */
  roomTypes: readonly RoomType[];
  /** GET /api/admin/amenities */
  amenities: readonly Amenity[];
}

/** /admin/rooms/types: the room types with their photos and floor plan (AC-30, AC-40). */
export function RoomTypeList({ roomTypes, amenities }: RoomTypeListProps) {
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [notice, setNotice] = useState<Notice>(NO_NOTICE);
  // What a change answers shows at once; the page read again after it replaces it.
  const [fromPage, setFromPage] = useState(roomTypes);
  const [types, setTypes] = useState(roomTypes);
  if (fromPage !== roomTypes) {
    setFromPage(roomTypes);
    setTypes(roomTypes);
  }
  /** A change was made: what had the focus may be gone from the new list. */
  const hasChanged = useRef(false);
  useEffect(() => {
    if (!hasChanged.current) return;
    hasChanged.current = false;
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [roomTypes]);

  function refresh() {
    hasChanged.current = true;
    router.refresh();
  }
  /** To be read again when the dialog closes. */
  const isOld = useRef(false);
  function close() {
    setOpen(null);
    if (isOld.current) refresh();
    isOld.current = false;
  }
  function done(step: Open, message: string) {
    // Not another dialog that was opened while the answer was on its way.
    setOpen((current) => (current === step ? null : current));
    setNotice({ message });
    refresh();
  }

  const order = useSavedOrder({
    items: types,
    save: (ids) =>
      sendOnce(
        () =>
          apiRequest('PUT', '/api/admin/room-types/order', {
            body: { ids },
            schema: roomTypesSchema,
          }),
        async () => {
          const now = await readTypes();
          return now.map(({ id }) => id).join() === ids.join() ? now : undefined;
        },
      ),
    onSaved: (saved) => {
      setTypes(saved);
      router.refresh();
    },
    onChangedElsewhere: async () => setTypes(await readTypes()),
  });

  const add = (
    <Button type="button" onClick={() => setOpen({ step: 'new' })}>
      <Plus aria-hidden="true" />
      เพิ่มประเภทห้อง
    </Button>
  );

  return (
    <div className="max-w-3xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold text-ink outline-none">
            ประเภทห้อง
          </h1>
          <p className="text-sm text-ink-muted">
            ห้องประเภทเดียวกันใช้รูป แปลน และสิ่งอำนวยความสะดวกชุดเดียวกัน ใส่ที่นี่ครั้งเดียว
          </p>
        </div>
        {types.length > 0 ? add : null}
      </div>

      {types.length === 0 ? (
        <EmptyState
          title="ยังไม่มีประเภทห้อง"
          description="เริ่มจากแบ่งห้องของหอพักเป็นประเภท เช่น แอร์ และพัดลม แล้วค่อยเพิ่มชั้นและห้อง"
          action={add}
        />
      ) : (
        <>
          {types.every(({ roomCount }) => roomCount === 0) ? (
            <TipBox title="ขั้นต่อไป" className="mb-4">
              <p>
                ใส่รูปของแต่ละประเภท แล้วไป{' '}
                <Link href="/admin/rooms" prefetch={false} className="font-semibold underline">
                  เพิ่มชั้นและห้องที่หน้าห้อง
                </Link>
              </p>
            </TipBox>
          ) : null}
          <SortableList
            label="ประเภทห้อง เรียงตามที่แสดงบนเว็บ"
            items={order.ordered}
            nameOf={({ name }) => `ประเภท ${name}`}
            onReorder={(ids) => {
              setNotice(NO_NOTICE);
              void order.reorder(ids);
            }}
          >
            {(type, _, { handle, moveButtons }) => (
              <div className="flex flex-wrap items-center gap-2 p-2 sm:flex-nowrap">
                {handle}
                <TypeSummary type={type} />
                <div className="ml-auto flex items-center max-sm:flex-wrap">
                  {moveButtons}
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="ml-1 h-11"
                    aria-label={`จัดการ ${type.name}`}
                    aria-haspopup="dialog"
                    onClick={() => setOpen({ step: 'type', id: type.id })}
                  >
                    จัดการ
                  </Button>
                </div>
              </div>
            )}
          </SortableList>
        </>
      )}

      <div className="sticky bottom-0 z-30 space-y-2 py-3">
        <FormError error={order.error} />
        <ResultBar {...notice} onDismiss={() => setNotice(NO_NOTICE)} />
      </div>

      <AdminDialog isOpen={open !== null} onClose={close}>
        {open ? (
          <Step
            open={open}
            types={types}
            amenities={amenities}
            goTo={setOpen}
            onDone={(message) => done(open, message)}
            onTypes={setTypes}
            onChanged={refresh}
            onNotice={(message, isProblem) => setNotice({ message, isProblem })}
            onGone={() => {
              isOld.current = true;
            }}
            onClose={close}
          />
        ) : null}
      </AdminDialog>
    </div>
  );
}

function TypeSummary({ type }: { type: RoomType }) {
  const { name, photos, floorPlan, roomCount, archived } = type;
  const cover = photos.find(({ isCover }) => isCover);
  return (
    <>
      <div className="relative flex h-15 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-primary-tint text-ink-muted">
        {cover ? (
          // Decorative: the name is right beside it.
          <Image src={cover.src} alt="" fill sizes="80px" className="object-cover" />
        ) : (
          <ImageOff aria-hidden="true" className="size-5" />
        )}
      </div>
      <div className="min-w-0 flex-1 basis-32">
        <h2 className="font-semibold break-words text-ink">{name}</h2>
        <p className="text-sm text-ink-muted">
          {roomCount} ห้อง · {photos.length > 0 ? `${photos.length} รูป` : 'ยังไม่มีรูป'}
          {floorPlan ? ' · มีแปลน' : ''}
        </p>
        {archived ? (
          <p className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-status-occupied-bg px-2 text-xs font-semibold text-status-occupied-ink">
            <Archive aria-hidden="true" className="size-3" />
            เลิกใช้แล้ว
          </p>
        ) : null}
      </div>
    </>
  );
}

function Step({
  open,
  types,
  amenities,
  goTo,
  onDone,
  onTypes,
  onChanged,
  onNotice,
  onGone,
  onClose,
}: {
  open: Open;
  types: readonly RoomType[];
  amenities: readonly Amenity[];
  goTo: (next: Open) => void;
  onDone: (message: string) => void;
  onTypes: (types: readonly RoomType[]) => void;
  onChanged: () => void;
  onNotice: (message: string, isProblem: boolean) => void;
  onGone: () => void;
  onClose: () => void;
}) {
  if (open.step === 'new') return <RoomTypeForm amenities={amenities} onSaved={onDone} />;
  const type = types.find(({ id }) => id === open.id);
  if (!type) {
    return (
      <div className="space-y-4">
        <AdminDialogTitle>ประเภทนี้ถูกลบไปแล้ว</AdminDialogTitle>
        <Button type="button" variant="secondary" onClick={onClose}>
          ปิด
        </Button>
      </div>
    );
  }
  const { id, name } = type;
  switch (open.step) {
    case 'edit':
      return (
        <RoomTypeForm roomType={type} amenities={amenities} onSaved={onDone} onGone={onGone} />
      );
    case 'photos':
      return (
        <PhotoManager
          title={`รูปของประเภท ${name}`}
          owner={{ kind: 'roomType', id }}
          photos={type.photos}
          defaultAlt={(category) => roomTypePhotoAlt({ typeName: name, category })}
          note={() => (
            <p>รูปเหล่านี้แสดงในทุกห้องประเภทนี้ ห้องที่มีรูปของตัวเองจะแสดงรูปของห้องก่อน แล้วต่อด้วยรูปเหล่านี้</p>
          )}
          onChanged={onChanged}
          onNotice={onNotice}
        />
      );
    case 'floorPlan':
      return (
        <FloorPlanEditor
          roomType={type}
          onChanged={(saved) => {
            onTypes(types.map((item) => (item.id === id ? saved : item)));
            onChanged();
          }}
          onNotice={onNotice}
        />
      );
    case 'remove':
      return <RemoveRoomType type={type} onTypes={onTypes} onDone={onDone} onClose={onClose} />;
    case 'type':
      return <TypeActions type={type} goTo={goTo} onDone={onDone} />;
  }
}

const actionClass = 'w-full justify-start';

function TypeActions({
  type,
  goTo,
  onDone,
}: {
  type: RoomType;
  goTo: (next: Open) => void;
  onDone: (message: string) => void;
}) {
  const { id, name, archived, roomCount, photos, floorPlan } = type;
  const [error, setError] = useState<ApiError | null>(null);
  const isRunning = useRef(false);

  async function restore() {
    if (isRunning.current) return;
    isRunning.current = true;
    setError(null);
    try {
      await sendOnce(
        () =>
          apiRequest('PATCH', `/api/admin/room-types/${id}`, {
            body: { archived: false },
            schema: roomTypeSchema,
          }),
        async () => (await readTypes()).find((now) => now.id === id && !now.archived),
      );
      onDone(`นำประเภท ${name} กลับมาใช้แล้ว`);
    } catch (failure) {
      setError(toApiError(failure));
    } finally {
      isRunning.current = false;
    }
  }

  return (
    <div className="space-y-4">
      <AdminDialogTitle>{name}</AdminDialogTitle>
      <div className="-mt-3 space-y-1">
        <p className="text-sm text-ink-muted">
          {archived ? 'เลิกใช้แล้ว · ' : ''}
          {roomCount} ห้องใช้ประเภทนี้
        </p>
      </div>
      <FormError error={error} />
      <div className="space-y-2">
        <Button type="button" className={actionClass} onClick={() => goTo({ step: 'photos', id })}>
          <Images aria-hidden="true" />
          รูปของประเภทนี้ ({photos.length})
        </Button>
        <Button
          type="button"
          variant="secondary"
          className={actionClass}
          onClick={() => goTo({ step: 'edit', id })}
        >
          <Pencil aria-hidden="true" />
          แก้ไขข้อมูล
        </Button>
        <Button
          type="button"
          variant="secondary"
          className={actionClass}
          onClick={() => goTo({ step: 'floorPlan', id })}
        >
          <Map aria-hidden="true" />
          แปลนห้อง ({floorPlan ? 'มีแล้ว' : 'ยังไม่มี'})
        </Button>
        {archived ? (
          <Button
            type="button"
            variant="secondary"
            className={actionClass}
            onClick={() => void restore()}
          >
            <ArchiveRestore aria-hidden="true" />
            นำกลับมาใช้
          </Button>
        ) : null}
        {roomCount === 0 ? (
          <Button
            type="button"
            variant="ghost"
            className={actionClass}
            onClick={() => goTo({ step: 'remove', id })}
          >
            <Trash2 aria-hidden="true" />
            ลบประเภทนี้
          </Button>
        ) : archived ? null : (
          <Button
            type="button"
            variant="ghost"
            className={actionClass}
            onClick={() => goTo({ step: 'remove', id })}
          >
            <Archive aria-hidden="true" />
            เลิกใช้ประเภทนี้
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * DELETE archives a type that rooms use and deletes any other for good. Which of the two is asked
 * here is checked once more before it is sent, so that nothing is deleted that was said to be kept.
 */
function RemoveRoomType({
  type,
  onTypes,
  onDone,
  onClose,
}: {
  type: RoomType;
  onTypes: (types: readonly RoomType[]) => void;
  onDone: (message: string) => void;
  onClose: () => void;
}) {
  const { id, name, roomCount } = type;
  const isUsed = roomCount > 0;
  const [hasTurned, setTurned] = useState(false);

  async function remove() {
    const before = await readTypes();
    const now = before.find((item) => item.id === id);
    if (now && now.roomCount > 0 !== isUsed) {
      onTypes(before);
      setTurned(true);
      return;
    }
    const result = now
      ? await sendOnce(
          async () =>
            (await apiRequest('DELETE', `/api/admin/room-types/${id}`, { schema: removalSchema }))
              .result,
          async () => {
            const after = (await readTypes()).find((item) => item.id === id);
            if (!after) return 'DELETED';
            return after.archived ? 'ARCHIVED' : undefined;
          },
        )
      : 'DELETED';
    onDone(result === 'DELETED' ? `ลบประเภท ${name} แล้ว` : `เลิกใช้ประเภท ${name} แล้ว`);
  }

  return (
    <ConfirmStep
      title={isUsed ? `เลิกใช้ประเภท ${name}` : `ลบประเภท ${name}`}
      confirmLabel={isUsed ? 'เลิกใช้' : 'ลบถาวร'}
      onConfirm={remove}
      onClose={onClose}
    >
      {hasTurned ? <TipBox>จำนวนห้องที่ใช้ประเภทนี้เพิ่งเปลี่ยน กรุณาอ่านอีกครั้งก่อนยืนยัน</TipBox> : null}
      {isUsed ? (
        <>
          <p>
            มี {roomCount} ห้องใช้ประเภทนี้ (นับห้องในที่เก็บด้วย) ห้องเดิมจะไม่เปลี่ยน
            ยังแสดงบนเว็บพร้อมชื่อประเภทและรูปเหมือนเดิม
          </p>
          <p>แต่จะเลือกประเภทนี้ให้ห้องใหม่ไม่ได้ และผู้ชมเว็บจะเลือกดูเฉพาะประเภทนี้ไม่ได้ นำกลับมาใช้ใหม่ได้ทุกเมื่อ</p>
        </>
      ) : (
        <p>ไม่มีห้องใช้ประเภทนี้ รูป แปลนห้อง และค่าแรกเข้าที่ตั้งไว้เฉพาะประเภทนี้จะถูกลบไปด้วย และกู้คืนไม่ได้</p>
      )}
    </ConfirmStep>
  );
}
