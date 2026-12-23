'use client';

import { type RoomType, roomTypeSchema } from '@tew-resident/shared/schemas/room-types';
import { Trash2 } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/api/client';
import { ApiError, toApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';
import { uploadRequest } from '@/lib/api/upload';
import { waitWhileBusy } from '@/lib/api/wait-while-busy';
import { pictureProblem } from '@/lib/pictures';
import { useLeaveWarning } from '@/lib/use-leave-warning';

import { AdminDialogTitle, useCloseGuard } from './AdminDialog';
import { ConfirmStep } from './ConfirmDialog';
import { PictureInput } from './PictureInput';
import { NO_NOTICE, ResultBar } from './ResultBar';

export interface FloorPlanEditorProps {
  roomType: RoomType;
  /** The plan was replaced or removed. */
  onChanged: (roomType: RoomType) => void;
  /** How an upload ended after the dialog was closed on it. */
  onNotice: (message: string, isProblem: boolean) => void;
}

/** The floor plan picture of a room type (AC-42). The content of an AdminDialog. */
export function FloorPlanEditor({ roomType, onChanged, onNotice }: FloorPlanEditorProps) {
  const { id, name, floorPlan } = roomType;
  const path = `/api/admin/room-types/${id}/floor-plan` as const;
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  /** Said in the dialog: the page behind it is hidden from screen readers. */
  const [notice, setNotice] = useState(NO_NOTICE);
  const [isAsking, setAsking] = useState(false);
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);
  const isSending = progress !== null;
  useLeaveWarning(isSending);
  useCloseGuard(isSending ? 'กำลังส่งรูปแปลนอยู่ ถ้าปิดตอนนี้ ระบบจะส่งต่อจนเสร็จแล้วบอกผลที่หน้านี้' : null);

  /** The type once its plan is another than it was, else undefined. */
  async function changed(): Promise<RoomType | undefined> {
    const types = await apiRequest('GET', '/api/admin/room-types', {
      schema: z.array(roomTypeSchema),
    });
    const now = types.find((type) => type.id === id);
    return now && now.floorPlan?.src !== floorPlan?.src ? now : undefined;
  }

  async function upload(file: File) {
    setError(null);
    setNotice(NO_NOTICE);
    setProgress('กำลังตรวจรูป');
    try {
      const problem = await pictureProblem(file);
      if (problem !== null) throw new ApiError(400, 'VALIDATION', problem);
      const body = new FormData();
      body.set('file', file);
      const saved = await sendOnce(
        () =>
          waitWhileBusy(
            () => {
              setProgress('กำลังส่งรูป');
              return uploadRequest('PUT', path, {
                body,
                schema: roomTypeSchema,
                onProgress: (sent) =>
                  setProgress(
                    sent < 1 ? `ส่งแล้ว ${Math.floor(sent * 100)}%` : 'ส่งครบแล้ว กำลังย่อและบันทึกรูป',
                  ),
              });
            },
            { onBusy: () => setProgress('ระบบกำลังทำรูปอื่นอยู่ จะส่งให้อีกครั้งเอง') },
          ),
        changed,
      );
      if (!saved) return;
      onChanged(saved);
      const message = `บันทึกแปลนห้องของประเภท ${name} แล้ว`;
      if (isOpen.current) setNotice({ message });
      else onNotice(message, false);
    } catch (failure) {
      const problem = toApiError(failure);
      if (isOpen.current) setError(problem);
      else onNotice(`บันทึกแปลนห้องของประเภท ${name} ไม่สำเร็จ: ${problem.message}`, true);
    } finally {
      setProgress(null);
    }
  }

  if (isAsking) {
    return (
      <ConfirmStep
        title="ลบแปลนห้อง"
        confirmLabel="ลบถาวร"
        onClose={() => setAsking(false)}
        onConfirm={async () => {
          const saved = await sendOnce(
            () => apiRequest('DELETE', path, { schema: roomTypeSchema }),
            changed,
          );
          onChanged(saved);
          setNotice({ message: `ลบแปลนห้องของประเภท ${name} แล้ว` });
          setAsking(false);
        }}
      >
        <p>แปลนจะหายจากหน้าห้องทุกห้องของประเภท {name} และกู้คืนไม่ได้ ถ้าต้องการใช้อีกต้องอัปโหลดใหม่</p>
      </ConfirmStep>
    );
  }
  return (
    <div className="space-y-4">
      <AdminDialogTitle>{`แปลนห้องของประเภท ${name}`}</AdminDialogTitle>
      <p className="text-sm text-ink">
        {floorPlan ? 'แสดงในหน้าห้องทุกห้องของประเภทนี้' : 'ยังไม่มีแปลน หน้าห้องจึงไม่แสดงส่วนนี้'}
      </p>
      {floorPlan ? (
        <div className="relative aspect-4/3 w-full overflow-hidden rounded-xl border border-line bg-surface">
          <Image
            src={floorPlan.src}
            alt={floorPlan.alt}
            fill
            sizes="(min-width: 640px) 544px, 92vw"
            className="object-contain"
          />
        </div>
      ) : null}
      <FormError error={error} />
      <PictureInput
        label={floorPlan ? 'เปลี่ยนรูปแปลน' : 'เลือกรูปแปลน'}
        disabled={isSending}
        hint={floorPlan ? 'รูปใหม่จะใช้แทนรูปเดิมทันที' : ''}
        onFiles={([file]) => {
          if (file) void upload(file);
        }}
      />
      <p role="status" className="text-sm font-semibold text-ink">
        {progress}
      </p>
      <ResultBar {...notice} onDismiss={() => setNotice(NO_NOTICE)} />
      {floorPlan ? (
        <Button
          type="button"
          variant="ghost"
          disabled={isSending}
          onClick={() => {
            setError(null);
            setNotice(NO_NOTICE);
            setAsking(true);
          }}
        >
          <Trash2 aria-hidden="true" />
          ลบแปลน
        </Button>
      ) : null}
    </div>
  );
}
