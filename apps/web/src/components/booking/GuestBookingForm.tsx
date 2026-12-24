'use client';

import { bookingRequestSchema } from '@tew-resident/shared/schemas/booking';
import { publicRoomSuggestionsSchema } from '@tew-resident/shared/schemas/public';
import {
  TURNSTILE_ACTIONS,
  verificationRequestedSchema,
} from '@tew-resident/shared/schemas/verification';
import { useState } from 'react';
import { z } from 'zod';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { EmailField } from '@/components/ui/field';
import { TurnstileWidget, useTurnstile } from '@/components/verification/TurnstileWidget';
import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import type { PublicRoomCard } from '@/lib/api/public-types';
import { isUnclear } from '@/lib/api/send-once';
import { uploadRequest } from '@/lib/api/upload';
import type { DormContact } from '@/lib/contact';
import type { MoveInRange } from '@/lib/move-in';
import type { PendingRequest } from '@/lib/pending-request';

import {
  atSlip,
  bookingFormShape,
  type RoomToBook,
  toFormData,
  useFormDraft,
} from './booking-form';
import { BookingFields } from './BookingFields';

export interface GuestBookingFormProps {
  room: RoomToBook;
  /** `features.requireDepositSlip`. The API may want one later all the same: then this follows. */
  requiresSlip: boolean;
  siteKey: string;
  moveIn: MoveInRange;
  contact: DormContact;
  /** The email is on its way: go on with VerifyEmailStep. */
  onRequested: (request: PendingRequest) => void;
  /** Somebody else has the room now. `free` is empty when none is left, or it is not known. */
  onRoomTaken: (free: PublicRoomCard[]) => void;
}

/** Messages for people when nobody knows whether the request arrived. Sending twice does no harm. */
const UNKNOWN_RESULT =
  'ระบบไม่ตอบกลับ จึงไม่แน่ใจว่าส่งคำขอแล้วหรือยัง ถ้าได้รับอีเมลยืนยัน ให้กดลิงก์ในอีเมลได้เลย ถ้าไม่ได้รับใน 2–3 นาที กรุณาส่งอีกครั้ง';

/** Step 1 of a booking without an account (AC-9, AC-50): nothing is booked until the email is proven. */
export function GuestBookingForm({
  room,
  requiresSlip,
  siteKey,
  moveIn,
  contact,
  onRequested,
  onRoomTaken,
}: GuestBookingFormProps) {
  const [needsSlip, setNeedsSlip] = useState(requiresSlip);
  const [sent, setSent] = useState<number | null>(null);
  const captcha = useTurnstile(siteKey, TURNSTILE_ACTIONS.BOOKING);

  async function freeRooms(): Promise<PublicRoomCard[]> {
    const query = new URLSearchParams({ exclude: room.number, type: room.typeCode });
    return apiRequest('GET', `/api/public/room-suggestions?${query}`, {
      schema: publicRoomSuggestionsSchema,
    }).catch(() => []);
  }

  const form = useApiForm({
    schema: z.object({
      ...bookingFormShape(moveIn, needsSlip),
      contactEmail: bookingRequestSchema.shape.contactEmail,
    }),
    send: async (values) => {
      try {
        const requested = await uploadRequest('POST', '/api/public/booking-requests', {
          body: toFormData({
            ...values,
            roomNumber: room.number,
            turnstileToken: captcha.token ?? '',
          }),
          schema: verificationRequestedSchema,
          onProgress: values.file.size > 0 ? setSent : undefined,
        });
        onRequested({
          verificationId: requested.verificationId,
          maskedEmail: requested.maskedEmail,
          codeSentAt: Date.now(),
          subject: room.number,
        });
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        if (error.code === 'ROOM_NOT_AVAILABLE') {
          onRoomTaken(await freeRooms());
          return;
        }
        if (error.code === 'DEPOSIT_SLIP_REQUIRED') setNeedsSlip(true);
        if (isUnclear(error)) throw new ApiError(0, 'UNKNOWN_RESULT', UNKNOWN_RESULT);
        throw atSlip(error);
      } finally {
        // The token is used up, whatever the answer was.
        captcha.reset();
        setSent(null);
      }
    },
  });
  const { hadSlip, keep } = useFormDraft(form.props.ref);
  const isUnavailable = form.error?.code === 'CAPTCHA_UNAVAILABLE';

  return (
    <form {...form.props} onChange={keep} className="space-y-4">
      <FormError error={form.error} isLogin contact={contact} />
      {isUnavailable ? <ContactButtons {...contact} /> : null}
      <BookingFields
        errors={form.errors}
        moveIn={moveIn}
        needsSlip={needsSlip}
        hadSlip={hadSlip}
        contact={contact}
      >
        <EmailField
          name="contactEmail"
          label="อีเมล"
          autoComplete="email"
          hint="เราจะส่งรหัสยืนยันและผลการจองไปที่อีเมลนี้"
          error={form.errors.contactEmail}
        />
      </BookingFields>
      <TurnstileWidget captcha={captcha} contact={contact} />
      <SubmitButton
        form={form}
        variant="cta"
        disabled={!form.isReady || captcha.token === null}
        sendingLabel={
          sent !== null && sent < 1 ? `กำลังส่งสลิป ${Math.floor(sent * 100)}%` : 'กำลังส่งคำขอ…'
        }
      >
        ส่งคำขอจอง
      </SubmitButton>
      <p className="text-sm text-ink-muted">
        ขั้นต่อไปคือยืนยันอีเมลด้วยรหัส 6 หลัก ห้องยังไม่ถูกกันไว้จนกว่าจะยืนยัน
      </p>
    </form>
  );
}
