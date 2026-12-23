'use client';

import { MAX_HOLD_HOURS, settingsChangesSchema } from '@tew-resident/shared/schemas/settings';
import { z } from 'zod';

import { SwitchField, TextAreaField, TextField } from '@/components/ui/field';

import { switchedOn, typedWhole } from './setting-fields';
import { type FieldTexts, SettingsForm } from './SettingsForm';

const { holdHours, depositInstructions } = settingsChangesSchema.shape;
const schema = z.object({
  holdHours: typedWhole(holdHours),
  requireDepositSlip: switchedOn,
  depositInstructions,
});

const TEXTS: FieldTexts = {
  holdHours: { label: 'เวลาที่กันห้องไว้', show: (hours: number) => `${hours} ชั่วโมง` },
  requireDepositSlip: { label: 'บังคับแนบสลิปมัดจำ' },
  depositInstructions: { label: 'วิธีโอนมัดจำ' },
};

/** How long a booking holds its room, and whether it needs a slip (AC-52). */
export function BookingSettingsForm() {
  return (
    <SettingsForm name="การจอง" schema={schema} texts={TEXTS}>
      {({ errors, saved }) => (
        <>
          <TextField
            name="holdHours"
            label="เวลาที่กันห้องไว้ (ชั่วโมง)"
            inputMode="numeric"
            autoComplete="off"
            hint={`ถ้าแอดมินไม่อนุมัติภายในเวลานี้ การจองจะหมดอายุและห้องกลับมาว่าง ใส่ได้ 1–${MAX_HOLD_HOURS} ใช้กับการจองที่เข้ามาหลังจากนี้`}
            defaultValue={saved.holdHours}
            error={errors.holdHours}
          />
          <SwitchField
            name="requireDepositSlip"
            label="บังคับแนบสลิปมัดจำ"
            defaultChecked={saved.requireDepositSlip}
            hint={
              <>
                <p>เมื่อเปิด ลูกค้าต้องแนบสลิปก่อนจึงจะส่งคำขอจองได้ และเว็บจะไม่แสดงข้อความ “จองฟรี”</p>
                <p className="font-semibold">
                  ข้อควรรู้: ฟอร์มจองไม่แสดงเลขบัญชีของหอพัก ลูกค้าต้องโทรหรือทัก LINE มาถามยอดและเลขบัญชีก่อนโอน
                </p>
              </>
            }
          />
          <TextAreaField
            name="depositInstructions"
            label="วิธีโอนมัดจำ"
            hint="ตอนนี้ระบบเก็บข้อความนี้ไว้เท่านั้น ยังไม่แสดงให้ลูกค้าเห็นที่ใด เว้นว่างได้"
            defaultValue={saved.depositInstructions ?? ''}
            error={errors.depositInstructions}
          />
        </>
      )}
    </SettingsForm>
  );
}
