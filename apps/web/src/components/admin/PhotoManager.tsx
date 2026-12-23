'use client';

import { PHOTO_CATEGORY_LABEL_TH, type PhotoCategory } from '@tew-resident/shared/photo-alt';
import { type AdminPhoto, adminPhotosSchema } from '@tew-resident/shared/schemas/photos';
import { roomTypeSchema } from '@tew-resident/shared/schemas/room-types';
import { adminRoomSchema } from '@tew-resident/shared/schemas/rooms';
import { Pencil, Star, Trash2 } from 'lucide-react';
import Image from 'next/image';
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { Button } from '@/components/ui/button';
import { DialogClose } from '@/components/ui/dialog';
import { apiRequest } from '@/lib/api/client';
import { ApiError, isNotFound, toApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';
import { uploadRequest } from '@/lib/api/upload';
import { useLeaveWarning } from '@/lib/use-leave-warning';

import { AdminDialogTitle, useCloseGuard } from './AdminDialog';
import { ConfirmStep } from './ConfirmDialog';
import { createPhotoUploads, type UploadsResult } from './photo-uploads';
import { PhotoEditDialog } from './PhotoEditDialog';
import { PhotoTips } from './PhotoTips';
import { PhotoUploadPanel } from './PhotoUploadPanel';
import { NO_NOTICE, type Notice, ResultBar } from './ResultBar';
import { SortableList } from './SortableList';
import { useSavedOrder } from './use-saved-order';

/** One room, or one room type whose photos all its rooms share. */
export interface PhotoOwner {
  kind: 'room' | 'roomType';
  id: string;
}

export interface PhotoManagerProps {
  /** Names the dialog, e.g. "รูปของห้อง 301". */
  title: string;
  owner: PhotoOwner;
  /** As the server has them now. From then on this component keeps them. */
  photos: readonly AdminPhoto[];
  /** The text the site makes itself for a photo of this category (shared/photo-alt.ts). */
  defaultAlt: (category: PhotoCategory) => string;
  /** What the site shows, given how many photos there are. */
  note: (count: number) => ReactNode;
  /** The photos have changed on the server. */
  onChanged: () => void;
  /** How an upload ended after the dialog was closed on it. */
  onNotice: (message: string, isProblem: boolean) => void;
}

const pathOf = ({ kind, id }: PhotoOwner) =>
  `/api/admin/${kind === 'room' ? 'rooms' : 'room-types'}/${id}` as const;

async function readPhotos(owner: PhotoOwner): Promise<AdminPhoto[]> {
  if (owner.kind === 'room') {
    return (await apiRequest('GET', pathOf(owner), { schema: adminRoomSchema })).photos;
  }
  const types = await apiRequest('GET', '/api/admin/room-types', {
    schema: z.array(roomTypeSchema),
  });
  const type = types.find(({ id }) => id === owner.id);
  if (!type) throw new ApiError(404, 'NOT_FOUND', 'ประเภทห้องนี้ถูกลบไปแล้ว');
  return type.photos;
}

const nameOf = ({ category }: AdminPhoto, index: number) =>
  `รูปที่ ${index + 1} (${PHOTO_CATEGORY_LABEL_TH[category]})`;

function resultText({ added, failed, skipped }: UploadsResult): Notice {
  const parts = [
    added > 0 ? `เพิ่มรูปแล้ว ${added} รูป` : '',
    failed > 0 ? `${added > 0 ? '' : 'เพิ่มรูป'}ไม่สำเร็จ ${failed} รูป` : '',
    skipped > 0 ? `ไม่ได้ส่ง ${skipped} รูป` : '',
  ];
  return { message: parts.filter(Boolean).join(' '), isProblem: failed + skipped > 0 };
}

/** On a phone without the icon, so that the actions of a photo fit on one line. */
const rowButton = 'h-11 min-w-11 px-2 [&_svg]:hidden sm:px-3 sm:[&_svg]:block';

type Step = { kind: 'edit' | 'remove'; id: string } | null;

/**
 * The photos of a room or a room type (AC-40): add, put in order, choose the cover, edit and
 * delete. The content of an AdminDialog.
 */
export function PhotoManager({
  title,
  owner,
  photos: initialPhotos,
  defaultAlt,
  note,
  onChanged,
  onNotice,
}: PhotoManagerProps) {
  const [photos, setPhotos] = useState(initialPhotos);
  const [step, setStep] = useState<Step>(null);
  const [notice, setNotice] = useState(NO_NOTICE);
  const [error, setError] = useState<ApiError | null>(null);
  const read = () => readPhotos(owner);

  const [uploads] = useState(() =>
    createPhotoUploads({
      photos: initialPhotos,
      send: (file, category, onProgress) => {
        const body = new FormData();
        // The fields first: the server reads the file last.
        body.set('category', category);
        body.set('file', file);
        return uploadRequest('POST', `${pathOf(owner)}/photos`, {
          body,
          schema: adminPhotosSchema,
          onProgress,
        });
      },
      read,
    }),
  );
  useEffect(() => {
    uploads.open();
    return () => uploads.close();
  }, [uploads]);
  // They go on after this component is gone, and then tell the page.
  useEffect(() => {
    uploads.handle({
      onPhotos: (list) => {
        setPhotos(list);
        onChanged();
      },
      onEnd: (result, isClosed) => {
        const { message, isProblem = false } = resultText(result);
        if (!isClosed) setNotice({ message, isProblem });
        else if (message !== '') onNotice(message, isProblem);
      },
    });
  }, [uploads, onChanged, onNotice]);
  const uploading = useSyncExternalStore(uploads.subscribe, uploads.getState, uploads.getState);
  const { isRunning } = uploading;
  useLeaveWarning(isRunning);
  useCloseGuard(
    isRunning ? 'ยังส่งรูปไม่ครบ ถ้าปิดตอนนี้ รูปที่ยังรออยู่จะไม่ถูกส่ง ส่วนรูปที่กำลังส่งจะส่งต่อจนเสร็จ' : null,
  );

  /** One change after the other, so that the last answer is also the latest list. */
  const turn = useRef<Promise<unknown>>(Promise.resolve());
  function inTurn<Result>(run: () => Promise<Result>): Promise<Result> {
    const result = turn.current.then(run);
    turn.current = result.catch(() => undefined);
    return result;
  }

  function show(list: readonly AdminPhoto[], message = '') {
    uploads.setPhotos(list);
    setPhotos(list);
    setError(null);
    setNotice({ message });
    onChanged();
  }

  const order = useSavedOrder({
    items: photos,
    save: (ids) =>
      inTurn(() =>
        sendOnce(
          () =>
            apiRequest('PUT', `${pathOf(owner)}/photos/order`, {
              body: { photoIds: ids },
              schema: adminPhotosSchema,
            }),
          async () => {
            const now = await read();
            return now.map(({ id }) => id).join() === ids.join() ? now : undefined;
          },
        ),
      ),
    onSaved: (list) => show(list),
    onChangedElsewhere: async () => show(await read()),
  });

  async function setCover(photo: AdminPhoto) {
    order.clearError();
    setError(null);
    try {
      const list = await inTurn(() =>
        sendOnce(
          () =>
            apiRequest('PATCH', `/api/admin/photos/${photo.id}`, {
              body: { isCover: true },
              schema: adminPhotosSchema,
            }),
          async () => {
            const now = await read();
            return now.find(({ id }) => id === photo.id)?.isCover ? now : undefined;
          },
        ),
      );
      show(list, 'เปลี่ยนรูปปกแล้ว');
    } catch (failure) {
      await showFailure(failure);
    }
  }

  async function showFailure(failure: unknown) {
    if (isNotFound(failure)) {
      // Deleted by somebody else: the list shows it.
      try {
        show(await read());
        setError(new ApiError(404, 'NOT_FOUND', 'รูปนี้ถูกลบไปแล้ว แสดงรายการล่าสุดให้แล้ว'));
        return;
      } catch {
        // The room itself is gone, or nothing can be read.
      }
    }
    setError(toApiError(failure));
  }

  async function remove(photo: AdminPhoto) {
    const isGone = async () => {
      const now = await read();
      return now.some(({ id }) => id === photo.id) ? undefined : now;
    };
    let list: AdminPhoto[] | undefined;
    try {
      list = await inTurn(() =>
        sendOnce(
          () =>
            apiRequest('DELETE', `/api/admin/photos/${photo.id}`, { schema: adminPhotosSchema }),
          isGone,
        ),
      );
    } catch (failure) {
      list = isNotFound(failure) ? await isGone() : undefined;
      if (list === undefined) throw failure;
    }
    show(list, 'ลบรูปแล้ว');
    setStep(null);
  }

  // Back from a step, the focus goes to the button that led to it, or to the list if that is gone.
  const listRef = useRef<HTMLUListElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const lastStep = useRef<Step>(null);
  useEffect(() => {
    const from = lastStep.current;
    lastStep.current = step;
    if (step !== null || from === null) return;
    const button = content.current?.querySelector<HTMLElement>(
      `[data-action="${from.kind}-${from.id}"]`,
    );
    (button ?? listRef.current)?.focus({ preventScroll: !button });
  }, [step]);
  function goTo(kind: 'edit' | 'remove', id: string) {
    order.clearError();
    setError(null);
    setNotice(NO_NOTICE);
    setStep({ kind, id });
  }

  const index = photos.findIndex(({ id }) => id === step?.id);
  const photo = photos[index];
  if (step?.kind === 'edit' && photo) {
    return (
      <PhotoEditDialog
        photo={photo}
        name={nameOf(photo, index)}
        defaultAlt={defaultAlt}
        read={read}
        onSaved={(list) => {
          show(list, 'บันทึกรูปแล้ว');
          setStep(null);
        }}
        onBack={() => setStep(null)}
      />
    );
  }
  if (step?.kind === 'remove' && photo) {
    return (
      <ConfirmStep
        title="ลบรูปนี้"
        confirmLabel="ลบถาวร"
        onClose={() => setStep(null)}
        onConfirm={() => remove(photo)}
      >
        <div className="relative aspect-4/3 w-full max-w-60 overflow-hidden rounded-xl bg-primary-tint">
          <Image
            src={photo.src}
            alt={photo.altText ?? photo.defaultAlt}
            fill
            sizes="240px"
            className="object-cover"
          />
        </div>
        <p>รูปจะหายจากเว็บทันทีและกู้คืนไม่ได้ ถ้าต้องการใช้อีกต้องอัปโหลดใหม่</p>
        {photo.isCover && photos.length > 1 ? (
          <p>รูปนี้เป็นรูปปก เมื่อลบแล้ว รูปแรกที่เหลือจะเป็นรูปปกแทน</p>
        ) : null}
      </ConfirmStep>
    );
  }

  return (
    <div ref={content} className="space-y-4">
      <AdminDialogTitle>{title}</AdminDialogTitle>
      <div className="space-y-2 text-sm text-ink">{note(photos.length)}</div>
      <PhotoUploadPanel
        uploads={uploads}
        state={uploading}
        count={photos.length}
        onAdd={(files, category) => {
          setNotice(NO_NOTICE);
          void inTurn(() => uploads.add(files, category));
        }}
      />
      <PhotoTips />
      <p className="text-xs text-ink-muted">ระบบลบข้อมูลที่กล้องฝังมากับรูปให้เอง เช่น ตำแหน่งที่ถ่ายและรุ่นกล้อง</p>
      {photos.length > 0 ? (
        <SortableList
          ref={listRef}
          label="รูปทั้งหมด เรียงตามที่แสดงบนเว็บ"
          items={order.ordered}
          nameOf={nameOf}
          isDisabled={isRunning}
          onReorder={(ids) => {
            setError(null);
            setNotice(NO_NOTICE);
            void order.reorder(ids);
          }}
        >
          {(item, position, { handle, moveButtons }) => {
            const name = nameOf(item, position);
            return (
              <div className="p-2">
                <div className="flex items-center gap-2">
                  {handle}
                  <div className="relative h-18 w-24 shrink-0 overflow-hidden rounded-lg bg-primary-tint">
                    <Image
                      src={item.src}
                      alt={item.altText ?? item.defaultAlt}
                      fill
                      sizes="96px"
                      className="object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1 text-sm">
                    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-ink">
                      <span aria-hidden="true">{position + 1}.</span>
                      <span>{PHOTO_CATEGORY_LABEL_TH[item.category]}</span>
                      {item.isCover ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 text-xs text-white">
                          <Star aria-hidden="true" className="size-3 fill-current" />
                          <span>รูปปก</span>
                        </span>
                      ) : null}
                    </p>
                    {item.caption ? (
                      <p className="line-clamp-2 break-words text-ink-muted">{item.caption}</p>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-end">
                  {moveButtons}
                  {item.isCover ? null : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className={rowButton}
                      disabled={isRunning}
                      aria-label={`ตั้งเป็นรูปปก ${name}`}
                      onClick={() => void setCover(item)}
                    >
                      <Star aria-hidden="true" />
                      ตั้งเป็นรูปปก
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={rowButton}
                    disabled={isRunning}
                    data-action={`edit-${item.id}`}
                    aria-label={`แก้ไข ${name}`}
                    onClick={() => goTo('edit', item.id)}
                  >
                    <Pencil aria-hidden="true" />
                    แก้ไข
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className={rowButton}
                    disabled={isRunning}
                    data-action={`remove-${item.id}`}
                    aria-label={`ลบ ${name}`}
                    onClick={() => goTo('remove', item.id)}
                  >
                    <Trash2 aria-hidden="true" />
                    ลบ
                  </Button>
                </div>
              </div>
            );
          }}
        </SortableList>
      ) : null}
      {/* Over the bottom padding of the dialog as well, or the list shows below it. */}
      <div className="sticky -bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-10 -mb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-2 bg-surface pt-2 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <FormError error={error ?? order.error} />
        <ResultBar {...notice} onDismiss={() => setNotice(NO_NOTICE)} />
        <DialogClose asChild>
          <Button type="button" variant="secondary" className="w-full">
            เสร็จแล้ว
          </Button>
        </DialogClose>
      </div>
    </div>
  );
}
