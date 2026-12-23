'use client';

import type { ReactNode } from 'react';

import { ContactButtons } from '@/components/contact/ContactButtons';
import type { FieldErrors } from '@/components/forms/use-api-form';
import { ReassuranceStrip } from '@/components/room/ReassuranceStrip';
import { TextField } from '@/components/ui/field';
import { TipBox } from '@/components/ui/TipBox';
import { ConsentCheckbox } from '@/components/verification/ConsentCheckbox';
import type { DormContact } from '@/lib/contact';
import type { MoveInRange } from '@/lib/move-in';

import { SlipPicker } from './SlipPicker';

export interface BookingFieldsProps {
  errors: FieldErrors;
  moveIn: MoveInRange;
  /** The dorm wants a slip with the booking (AC-52). */
  needsSlip: boolean;
  /** A slip was chosen before a reload, or for another room: it is not kept. */
  hadSlip: boolean;
  contact: DormContact;
  /** After the phone number. */
  children?: ReactNode;
}

/** The fields that both booking forms have: with an email to prove, and with a booker session. */
export function BookingFields({
  errors,
  moveIn,
  needsSlip,
  hadSlip,
  contact,
  children,
}: BookingFieldsProps) {
  return (
    <>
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
      <TextField
        name="moveInDate"
        label="วันที่จะเข้าพัก"
        type="date"
        min={moveIn.first}
        max={moveIn.last}
        hint="เลือกได้ตั้งแต่วันนี้ ถ้ายังไม่แน่ใจ ใส่วันที่คาดไว้ก่อนได้"
        error={errors.moveInDate}
      />
      <div className="space-y-2">
        {needsSlip ? (
          <TipBox title="ต้องแนบสลิปมัดจำพร้อมคำขอจอง">
            <p>สอบถามยอดมัดจำและเลขบัญชีจากหอพักก่อน โอนแล้วแนบสลิปที่นี่</p>
            <ContactButtons {...contact} className="mt-2" />
          </TipBox>
        ) : (
          <ReassuranceStrip lineUrl={contact.lineUrl} />
        )}
        <SlipPicker
          label={needsSlip ? 'แนบสลิปมัดจำ' : 'แนบสลิปมัดจำ (ถ้ามี)'}
          hint={needsSlip ? undefined : 'ยังไม่ต้องแนบก็ได้ แนบทีหลังได้ที่หน้า “การจองของฉัน”'}
          error={errors.file}
          wasLost={hadSlip}
        />
      </div>
      <ConsentCheckbox purpose="เพื่อดำเนินการจองและติดต่อกลับ" error={errors.consent} />
    </>
  );
}
