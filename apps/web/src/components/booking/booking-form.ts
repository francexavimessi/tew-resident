import { bookingRequestSchema } from '@tew-resident/shared/schemas/booking';
import { type RefObject, useEffect } from 'react';
import { z } from 'zod';

import { ApiError } from '@/lib/api/error';
import type { PublicRoomCard } from '@/lib/api/public-types';
import { readDraft, saveDraft, useSavedDraft } from '@/lib/booking-draft';
import { moveInProblem, type MoveInRange } from '@/lib/move-in';

/** The room a form is about. */
export type RoomToBook = Pick<PublicRoomCard, 'number' | 'typeCode'>;

const SLIP_REQUIRED = 'กรุณาแนบสลิปมัดจำก่อนส่งคำขอจอง';

/** What both booking forms ask, checked with the schemas of the API. */
export function bookingFormShape(moveIn: MoveInRange, needsSlip: boolean) {
  const { contactName, contactPhone, moveInDate, consent } = bookingRequestSchema.shape;
  return {
    contactName,
    contactPhone,
    moveInDate: moveInDate.superRefine((day, context) => {
      const problem = moveInProblem(day, moveIn);
      if (problem) context.addIssue({ code: 'custom', message: problem });
    }),
    consent,
    // A form without a file has an empty one.
    file: z
      .instanceof(File, { error: SLIP_REQUIRED })
      .refine((file) => !needsSlip || file.size > 0, SLIP_REQUIRED),
  };
}

/** The multipart body: the slip last, and only if there is one. */
export function toFormData({ file, ...fields }: { file: File } & Record<string, string | File>) {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  if (file.size > 0) body.set('file', file);
  return body;
}

/** The error of a slip that is missing or cannot be used, at the field of the slip. */
export function atSlip(error: ApiError): ApiError {
  const isOfSlip = ['DEPOSIT_SLIP_REQUIRED', 'FILE_TOO_LARGE', 'UNSUPPORTED_FILE_TYPE'].includes(
    error.code,
  );
  return isOfSlip
    ? new ApiError(error.status, error.code, error.message, { file: error.message })
    : error;
}

const DRAFT_FIELDS = ['contactName', 'contactPhone', 'contactEmail', 'moveInDate'] as const;

const inputOf = (form: HTMLFormElement, name: string) => {
  const input = form.elements.namedItem(name);
  return input instanceof HTMLInputElement ? input : null;
};

/**
 * Puts what was typed before into the empty fields of the form, and keeps what is typed from now
 * on. A field that already has text keeps it: the browser or the visitor was first.
 */
export function useFormDraft(ref: RefObject<HTMLFormElement | null>) {
  const draft = useSavedDraft();
  useEffect(() => {
    const form = ref.current;
    if (!form || !draft) return;
    for (const name of DRAFT_FIELDS) {
      const input = inputOf(form, name);
      if (input?.value === '') input.value = draft[name];
    }
  }, [draft, ref]);

  function keep() {
    const form = ref.current;
    if (!form) return;
    const before = readDraft();
    const valueOf = (name: string) => inputOf(form, name)?.value;
    saveDraft({
      contactName: valueOf('contactName') ?? '',
      contactPhone: valueOf('contactPhone') ?? '',
      // The form of a proven email does not ask for it.
      contactEmail: valueOf('contactEmail') ?? before?.contactEmail ?? '',
      moveInDate: valueOf('moveInDate') ?? '',
      hadSlip: (inputOf(form, 'file')?.files?.length ?? 0) > 0 || (before?.hadSlip ?? false),
    });
  }
  return { hadSlip: draft?.hadSlip ?? false, keep };
}
