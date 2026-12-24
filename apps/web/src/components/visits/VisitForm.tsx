'use client';

import {
  TURNSTILE_ACTIONS,
  verificationRequestedSchema,
} from '@tew-resident/shared/schemas/verification';
import { visitRequestSchema } from '@tew-resident/shared/schemas/visits';
import { z } from 'zod';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { EmailField } from '@/components/ui/field';
import { TurnstileWidget, useTurnstile } from '@/components/verification/TurnstileWidget';
import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { isUnclear } from '@/lib/api/send-once';
import type { DormContact } from '@/lib/contact';
import type { PendingRequest } from '@/lib/pending-request';
import type { VisitOptions } from '@/lib/visit-options';

import { NoLockNotice } from './NoLockNotice';
import { useVisitChoice, useVisitTexts } from './use-visit-choice';
import { VISIT_LISTS, VisitFields, visitFormShape } from './VisitFields';

export interface VisitFormProps {
  options: VisitOptions;
  /** Reads the options again (useVisitOptions). */
  reload: () => Promise<void>;
  /** ?room= of the link, if it can be a room number. */
  room?: string | undefined;
  siteKey: string;
  contact: DormContact;
  /** The email is on its way: go on with VerifyEmailStep. */
  onRequested: (request: PendingRequest) => void;
}

const schema = z.object({
  ...visitFormShape,
  contactEmail: visitRequestSchema.shape.contactEmail,
});

/** Nobody knows whether the request arrived. Sending twice does no harm. */
const UNKNOWN_RESULT =
  'ระบบไม่ตอบกลับ จึงไม่แน่ใจว่าส่งคำขอแล้วหรือยัง ถ้าได้รับอีเมลยืนยัน ให้กดลิงก์ในอีเมลได้เลย ถ้าไม่ได้รับใน 2–3 นาที กรุณาส่งอีกครั้ง';

/** Step 1 of a viewing without an account (AC-50, AC-55): the dorm hears of it once the email is proven. */
export function VisitForm({
  options,
  reload,
  room,
  siteKey,
  contact,
  onRequested,
}: VisitFormProps) {
  const choice = useVisitChoice(options, room);
  const captcha = useTurnstile(siteKey, TURNSTILE_ACTIONS.VISIT);
  const form = useApiForm({
    schema,
    lists: VISIT_LISTS,
    send: async (values) => {
      try {
        const { verificationId, maskedEmail } = await apiRequest(
          'POST',
          '/api/public/visit-requests',
          {
            body: { ...values, turnstileToken: captcha.token ?? '' },
            schema: verificationRequestedSchema,
          },
        );
        onRequested({ verificationId, maskedEmail, codeSentAt: Date.now(), subject: '' });
      } catch (error) {
        if (!(error instanceof ApiError)) throw error;
        if (error.code === 'SLOT_FULL') choice.setSlot(null);
        if (['SLOT_FULL', 'ROOM_NOT_AVAILABLE'].includes(error.code)) await reload();
        if (isUnclear(error)) throw new ApiError(0, 'UNKNOWN_RESULT', UNKNOWN_RESULT);
        throw error;
      } finally {
        // The token is used up, whatever the answer was.
        captcha.reset();
      }
    },
  });
  const keepTexts = useVisitTexts(form.props.ref, choice);

  return (
    <form {...form.props} onChange={keepTexts} className="space-y-5">
      <NoLockNotice
        roomNumbers={room && choice.roomNumbers.length === 1 ? choice.roomNumbers : []}
      />
      <FormError error={form.error} isLogin contact={contact} />
      {form.error?.code === 'CAPTCHA_UNAVAILABLE' ? <ContactButtons {...contact} /> : null}
      <VisitFields options={options} choice={choice} errors={form.errors} contact={contact}>
        <EmailField
          name="contactEmail"
          label="อีเมล"
          autoComplete="email"
          hint="เราจะส่งรหัสยืนยันและผลการนัดไปที่อีเมลนี้"
          error={form.errors.contactEmail}
        />
      </VisitFields>
      <TurnstileWidget captcha={captcha} contact={contact} />
      <SubmitButton
        form={form}
        variant="cta"
        disabled={!form.isReady || captcha.token === null}
        sendingLabel="กำลังส่งคำขอ…"
      >
        ส่งคำขอนัดดูห้อง
      </SubmitButton>
      <p className="text-sm text-ink-muted">
        ขั้นต่อไปคือยืนยันอีเมลด้วยรหัส 6 หลัก หอพักยังไม่ได้รับนัดจนกว่าจะยืนยัน
      </p>
    </form>
  );
}
