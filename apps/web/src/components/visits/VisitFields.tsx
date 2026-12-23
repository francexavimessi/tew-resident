'use client';

import { MAX_VISIT_NOTE_LENGTH, visitRequestSchema } from '@tew-resident/shared/schemas/visits';
import type { ReactNode } from 'react';
import { z } from 'zod';

import { ContactButtons } from '@/components/contact/ContactButtons';
import type { FieldErrors } from '@/components/forms/use-api-form';
import { FieldError, TextAreaField, TextField } from '@/components/ui/field';
import { ConsentCheckbox } from '@/components/verification/ConsentCheckbox';
import type { DormContact } from '@/lib/contact';
import type { VisitOptions } from '@/lib/visit-options';

import { DateChips } from './DateChips';
import { RoomMultiSelect } from './RoomMultiSelect';
import { SlotPicker } from './SlotPicker';
import type { VisitChoice } from './use-visit-choice';

const { slotStartsAt, roomNumbers, contactName, contactPhone, note, consent } =
  visitRequestSchema.shape;

/** What both forms of a viewing ask, checked with the schemas of the API. */
export const visitFormShape = {
  slotStartsAt,
  roomNumbers,
  contactName,
  contactPhone,
  note,
  // JSON wants `true`; a ticked box is the text "true".
  consent: z
    .unknown()
    .transform((value) => value === 'true')
    .pipe(consent),
};
/** For `lists` of useApiForm. */
export const VISIT_LISTS = ['roomNumbers'];

const SLOT_ERROR = 'visit-slot-error';

export interface VisitFieldsProps {
  options: VisitOptions;
  choice: VisitChoice;
  errors: FieldErrors;
  contact: DormContact;
  /** After the phone number. */
  children?: ReactNode;
}

/** The fields that both forms have: with an email to prove, and with a booker session. */
export function VisitFields({ options, choice, errors, contact, children }: VisitFieldsProps) {
  const { days, day, slot } = choice;
  // Once another slot is chosen, the message would be about the wrong one.
  const slotError = slot ? undefined : errors.slotStartsAt;
  return (
    <>
      <RoomMultiSelect
        rooms={options.rooms}
        selected={choice.roomNumbers}
        gone={choice.goneRooms}
        onChange={choice.setRooms}
        error={errors.roomNumbers}
      />
      {day ? (
        <>
          <DateChips days={days} today={options.today} value={day.day} onChange={choice.setDay} />
          <SlotPicker
            day={day.day}
            slots={day.slots}
            value={slot}
            onChange={choice.setSlot}
            error={slotError}
          />
        </>
      ) : (
        <div className="space-y-2">
          {slotError ? <FieldError id={SLOT_ERROR}>{slotError}</FieldError> : null}
          <p className="text-sm text-ink">ตอนนี้ไม่มีรอบนัดให้เลือก ติดต่อหอพักเพื่อนัดเวลาได้</p>
          <ContactButtons {...contact} />
        </div>
      )}
      <TextField
        name="contactName"
        label="ชื่อ-นามสกุล"
        autoComplete="name"
        error={errors.contactName}
      />
      <TextField
        name="contactPhone"
        label="เบอร์โทรศัพท์"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        error={errors.contactPhone}
      />
      {children}
      <TextAreaField
        name="note"
        label="ฝากถึงหอพัก (ถ้ามี)"
        hint="เช่น มากี่คน หรืออยากถามเรื่องอะไร"
        maxLength={MAX_VISIT_NOTE_LENGTH}
        error={errors.note}
      />
      <ConsentCheckbox purpose="เพื่อนัดดูห้องและติดต่อกลับ" error={errors.consent} />
    </>
  );
}
