'use client';

import { type Confirmation, confirmationSchema } from '@tew-resident/shared/schemas/verification';
import { useState } from 'react';
import { z } from 'zod';

import { readBookerItems } from '@/components/booker/read-items';
import { bookHref } from '@/components/floor-plan/PublicRoomLink';
import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { ApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';
import { uploadRequest } from '@/lib/api/upload';
import { waitWhileBusy } from '@/lib/api/wait-while-busy';
import type { DormContact } from '@/lib/contact';
import type { MoveInRange } from '@/lib/move-in';

import {
  atSlip,
  bookingFormShape,
  type RoomToBook,
  toFormData,
  useFormDraft,
} from './booking-form';
import { BookingFields } from './BookingFields';

export interface DirectBookingFormProps {
  room: RoomToBook;
  requiresSlip: boolean;
  moveIn: MoveInRange;
  contact: DormContact;
  /** What became of it, made or refused. Not DEPOSIT_SLIP_REQUIRED or VALIDATION: shown here. */
  onResult: (confirmation: Confirmation) => void;
}

const SESSION_ENDED = 'SESSION_ENDED';

/** Books with the session of an email that has just been proven: no code, no captcha (AC-10). */
export function DirectBookingForm({
  room,
  requiresSlip,
  moveIn,
  contact,
  onResult,
}: DirectBookingFormProps) {
  const [needsSlip, setNeedsSlip] = useState(requiresSlip);
  const [isBusy, setBusy] = useState(false);

  /** Only one booking can be PENDING, so one of this room is the one that was just sent. */
  async function findBooking(): Promise<Confirmation | undefined> {
    const { bookings } = await readBookerItems();
    const booking = bookings.find(
      ({ roomNumber, status }) => roomNumber === room.number && status === 'PENDING',
    );
    return booking && { outcome: 'BOOKING_CREATED', bookingId: booking.id };
  }

  const form = useApiForm({
    schema: z.object(bookingFormShape(moveIn, needsSlip)),
    send: async (values) => {
      let result: Confirmation | undefined;
      try {
        result = await sendOnce(
          () =>
            waitWhileBusy(
              () =>
                uploadRequest('POST', '/api/booker/bookings', {
                  body: toFormData({ ...values, roomNumber: room.number }),
                  schema: confirmationSchema,
                }),
              { onBusy: () => setBusy(true) },
            ),
          findBooking,
        );
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        // 403: the session has become the one of a manage link in another tab.
        if (error.status === 401 || error.status === 403) {
          throw new ApiError(
            error.status,
            SESSION_ENDED,
            'หมดเวลาหลังยืนยันอีเมล ยังไม่ได้จอง กรุณาส่งคำขอและยืนยันอีเมลอีกครั้ง',
          );
        }
        throw atSlip(error);
      } finally {
        setBusy(false);
      }
      if (!result) return;
      if (result.outcome === 'DEPOSIT_SLIP_REQUIRED') {
        setNeedsSlip(true);
        throw atSlip(new ApiError(400, result.outcome, result.message ?? 'กรุณาแนบสลิปมัดจำ'));
      }
      if (result.outcome === 'VALIDATION') {
        throw new ApiError(400, result.outcome, result.message ?? 'กรุณาตรวจสอบข้อมูลอีกครั้ง');
      }
      onResult(result);
    },
  });
  const { hadSlip, keep } = useFormDraft(form.props.ref);

  return (
    <form {...form.props} onChange={keep} className="space-y-4">
      <FormError error={form.error} isLogin contact={contact} />
      {form.error?.code === SESSION_ENDED ? (
        <a
          href={bookHref(room.number)}
          className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4"
        >
          กรอกแบบฟอร์มจองห้อง {room.number} อีกครั้ง
        </a>
      ) : null}
      <BookingFields
        errors={form.errors}
        moveIn={moveIn}
        needsSlip={needsSlip}
        hadSlip={hadSlip}
        contact={contact}
      />
      <SubmitButton
        form={form}
        variant="cta"
        sendingLabel={isBusy ? 'ระบบกำลังยุ่ง จะส่งให้อีกครั้งเอง…' : 'กำลังจอง…'}
      >
        จองห้อง {room.number}
      </SubmitButton>
    </form>
  );
}
