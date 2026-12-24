'use client';

import { type Confirmation, confirmationSchema } from '@tew-resident/shared/schemas/verification';
import type { VisitSlot } from '@tew-resident/shared/schemas/visit-slots';
import { useState } from 'react';
import { z } from 'zod';

import { readBookerItems } from '@/components/booker/read-items';
import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { Button } from '@/components/ui/button';
import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';
import type { DormContact } from '@/lib/contact';
import { isFree, slotWhen, type VisitOptions } from '@/lib/visit-options';

import { useVisitChoice, useVisitTexts } from './use-visit-choice';
import { useVisitOptions } from './use-visit-options';
import { VISIT_LISTS, VisitFields, visitFormShape } from './VisitFields';

export interface DirectVisitFormProps {
  /** Free slots near the one that was wanted, from the API. */
  nextSlots?: readonly VisitSlot[];
  contact: DormContact;
  /** Made, or refused for good. What another choice can solve is shown here. */
  onResult: (confirmation: Confirmation) => void;
}

const SESSION_ENDED = 'SESSION_ENDED';
const schema = z.object(visitFormShape);

/** The field where another choice solves the refusal. */
const FIELD_OF: Partial<Record<Confirmation['outcome'], string>> = {
  SLOT_FULL: 'slotStartsAt',
  ROOM_NOT_AVAILABLE: 'roomNumbers',
};

/** Reads what is on offer now, then shows the form. */
export function DirectVisitForm(props: DirectVisitFormProps) {
  const { options, error, reload } = useVisitOptions(null);
  if (options) return <Form {...props} options={options} reload={reload} />;
  if (error) {
    return (
      <div className="space-y-2">
        <FormError error={error} isLogin contact={props.contact} />
        <Button type="button" variant="secondary" onClick={() => void reload()}>
          ลองใหม่
        </Button>
      </div>
    );
  }
  return (
    <p role="status" className="text-sm text-ink-muted">
      กำลังโหลดรอบที่ว่าง…
    </p>
  );
}

/** Asks for a viewing with the session of an email that has just been proven: no code, no captcha. */
function Form({
  nextSlots = [],
  contact,
  onResult,
  options,
  reload,
}: DirectVisitFormProps & { options: VisitOptions; reload: () => Promise<void> }) {
  const [near, setNear] = useState(nextSlots);
  const choice = useVisitChoice(options);
  const form = useApiForm({
    schema,
    lists: VISIT_LISTS,
    send: async (values) => {
      let result: Confirmation;
      try {
        result = await sendOnce(
          () =>
            apiRequest('POST', '/api/booker/visits', { body: values, schema: confirmationSchema }),
          // An email has one upcoming viewing, so one in this slot is the one that was just sent.
          async (): Promise<Confirmation | undefined> => {
            const visit = (await readBookerItems()).visits.find(
              ({ status, startsAt }) =>
                status === 'REQUESTED' && Date.parse(startsAt) === Date.parse(values.slotStartsAt),
            );
            return visit && { outcome: 'VISIT_CREATED', visitId: visit.id };
          },
        );
      } catch (error) {
        // 403: the session has become the one of a manage link in another tab.
        if (error instanceof ApiError && [401, 403].includes(error.status)) {
          throw new ApiError(
            error.status,
            SESSION_ENDED,
            'หมดเวลาหลังยืนยันอีเมล ยังไม่ได้นัด กรุณาส่งคำขอและยืนยันอีเมลอีกครั้ง',
          );
        }
        throw error;
      }
      const { outcome, message = 'กรุณาตรวจสอบข้อมูลอีกครั้ง' } = result;
      const field = FIELD_OF[outcome];
      if (field) {
        if (outcome === 'SLOT_FULL') choice.setSlot(null);
        setNear(result.nextSlots ?? []);
        await reload();
        throw new ApiError(409, outcome, message, { [field]: message });
      }
      if (outcome === 'VALIDATION') throw new ApiError(400, outcome, message);
      onResult(result);
    },
  });
  const keepTexts = useVisitTexts(form.props.ref, choice);
  const offered = near.filter(({ startsAt }) =>
    options.slots.some((slot) => slot.startsAt === startsAt && isFree(slot)),
  );

  return (
    <form {...form.props} onChange={keepTexts} className="space-y-5">
      <FormError error={form.error} isLogin contact={contact} />
      {form.error?.code === SESSION_ENDED ? (
        <a
          href="/visit"
          className="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4"
        >
          กรอกแบบฟอร์มนัดดูห้องอีกครั้ง
        </a>
      ) : null}
      {offered.length > 0 ? (
        <div>
          <p className="mb-1 text-sm font-semibold text-ink">รอบใกล้เคียงที่ยังว่าง</p>
          <ul role="list" className="flex flex-wrap gap-2">
            {offered.map(({ startsAt }) => (
              <li key={startsAt}>
                <Button
                  type="button"
                  variant={choice.slot === startsAt ? 'primary' : 'secondary'}
                  aria-pressed={choice.slot === startsAt}
                  onClick={() => choice.setSlot(startsAt)}
                >
                  {slotWhen(startsAt)}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <VisitFields options={options} choice={choice} errors={form.errors} contact={contact} />
      <SubmitButton form={form} variant="cta" sendingLabel="กำลังนัด…">
        นัดดูห้อง
      </SubmitButton>
    </form>
  );
}
