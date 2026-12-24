'use client';

import { type BookerBooking, bookerBookingSchema } from '@tew-resident/shared/schemas/booker';
import { useRef, useState } from 'react';

import { readBookerItems } from '@/components/booker/read-items';
import { FormError } from '@/components/forms/FormError';
import { Button } from '@/components/ui/button';
import { type ApiError, isUnauthenticated, toApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';
import { uploadRequest } from '@/lib/api/upload';
import { waitWhileBusy } from '@/lib/api/wait-while-busy';
import { useHoldRefresh } from '@/lib/use-refresh-on-return';

import { SlipPicker } from './SlipPicker';

export interface SlipUploaderProps {
  /** A PENDING one. */
  booking: BookerBooking;
  onDone: (booking: BookerBooking) => void;
  /** 401: a booker has no login, so show the lookup again. */
  onSessionEnded: () => void;
}

/** Adds the deposit slip to a booking, or replaces the one it has (AC-12). */
export function SlipUploader({ booking, onDone, onSessionEnded }: SlipUploaderProps) {
  const [file, setFile] = useState<File | null>(null);
  const [round, setRound] = useState(0);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const isRunning = useRef(false);
  // People go to their banking app and come back with the file chosen.
  useHoldRefresh(file !== null || progress !== null);

  async function send(slip: File) {
    if (isRunning.current) return;
    isRunning.current = true;
    setError(null);
    setProgress('กำลังส่งสลิป…');
    const body = new FormData();
    body.set('file', slip);
    try {
      const saved = await sendOnce(
        () =>
          waitWhileBusy(
            () =>
              uploadRequest('POST', `/api/booker/bookings/${booking.id}/deposit-slip`, {
                body,
                schema: bookerBookingSchema,
                onProgress: (sent) =>
                  setProgress(sent < 1 ? `กำลังส่งสลิป ${Math.floor(sent * 100)}%` : 'กำลังบันทึกสลิป…'),
              }),
            { onBusy: () => setProgress('ระบบกำลังยุ่ง จะส่งให้อีกครั้งเอง…') },
          ),
        async () => {
          const { bookings } = await readBookerItems();
          return bookings.find(
            ({ id, depositSlipUrl }) =>
              id === booking.id &&
              depositSlipUrl !== null &&
              depositSlipUrl !== booking.depositSlipUrl,
          );
        },
      );
      setFile(null);
      setRound((count) => count + 1);
      if (saved) onDone(saved);
    } catch (failure) {
      if (isUnauthenticated(failure)) onSessionEnded();
      else setError(toApiError(failure));
    } finally {
      isRunning.current = false;
      setProgress(null);
    }
  }

  return (
    <div className="space-y-2">
      {booking.depositSlipUrl ? (
        <p>
          <a
            href={booking.depositSlipUrl}
            target="_blank"
            rel="noopener"
            className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4"
          >
            ดูสลิปที่แนบไว้<span className="sr-only"> (เปิดในแท็บใหม่)</span>
          </a>
        </p>
      ) : null}
      <SlipPicker
        key={round}
        label={booking.depositSlipUrl ? 'เปลี่ยนสลิป' : 'แนบสลิปมัดจำ'}
        hint={booking.depositSlipUrl ? 'ไฟล์ใหม่จะแทนใบเดิม' : undefined}
        onChange={(chosen) => {
          setFile(chosen);
          setError(null);
        }}
      />
      <FormError error={error} />
      {file ? (
        <Button
          type="button"
          aria-disabled={progress !== null || undefined}
          className="w-full aria-disabled:opacity-60"
          onClick={() => void send(file)}
        >
          {progress ?? 'ส่งสลิป'}
        </Button>
      ) : null}
    </div>
  );
}
