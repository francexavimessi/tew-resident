'use client';

import { formatBaht } from '@tew-resident/shared/money';
import {
  MAX_BILL_DAY,
  MAX_RATE_SATANG,
  settingsChangesSchema,
} from '@tew-resident/shared/schemas/settings';
import { z } from 'zod';

import { TextField } from '@/components/ui/field';

import { bahtSchema, bahtText } from './room-fields';
import { typedWhole } from './setting-fields';
import { type FieldTexts, SettingsForm } from './SettingsForm';

const { billIssueDay, billDueDay } = settingsChangesSchema.shape;
const rate = bahtSchema(0, MAX_RATE_SATANG, { hasSatang: true });
const schema = z.object({
  waterRateSatang: rate,
  electricRateSatang: rate,
  billIssueDay: typedWhole(billIssueDay),
  billDueDay: typedWhole(billDueDay),
});

const perUnit = (satang: number) => `${formatBaht(satang)}/หน่วย`;
const day = (value: number) => `วันที่ ${value}`;
const TEXTS: FieldTexts = {
  waterRateSatang: { label: 'ค่าน้ำ', show: perUnit },
  electricRateSatang: { label: 'ค่าไฟ', show: perUnit },
  billIssueDay: { label: 'วันออกบิล', show: day },
  billDueDay: { label: 'วันครบกำหนด', show: day },
};

/** Rates per unit, which the public pages show too, and the days of the monthly bill. */
export function BillingSettingsForm() {
  return (
    <SettingsForm name="ค่าน้ำ ค่าไฟ และบิล" schema={schema} texts={TEXTS}>
      {({ errors, saved }) => (
        <>
          <p className="text-sm text-ink-muted">ค่าน้ำและค่าไฟแสดงบนหน้าเว็บทันทีที่บันทึก</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              name="waterRateSatang"
              label="ค่าน้ำต่อหน่วย (บาท)"
              inputMode="decimal"
              autoComplete="off"
              hint="เช่น 18 หรือ 18.50"
              defaultValue={bahtText(saved.waterRateSatang)}
              error={errors.waterRateSatang}
            />
            <TextField
              name="electricRateSatang"
              label="ค่าไฟต่อหน่วย (บาท)"
              inputMode="decimal"
              autoComplete="off"
              hint="เช่น 8 หรือ 7.50"
              defaultValue={bahtText(saved.electricRateSatang)}
              error={errors.electricRateSatang}
            />
            <TextField
              name="billIssueDay"
              label="วันออกบิล (วันที่ของเดือน)"
              inputMode="numeric"
              autoComplete="off"
              hint={`ใส่ได้ 1–${MAX_BILL_DAY} เพราะทุกเดือนมีวันเหล่านี้`}
              defaultValue={saved.billIssueDay}
              error={errors.billIssueDay}
            />
            <TextField
              name="billDueDay"
              label="วันครบกำหนด (วันที่ของเดือน)"
              inputMode="numeric"
              autoComplete="off"
              hint="เช่น ออกบิลวันที่ 25 ครบกำหนดวันที่ 5"
              defaultValue={saved.billDueDay}
              error={errors.billDueDay}
            />
          </div>
          <p className="text-sm text-ink-muted">
            วันออกบิลและวันครบกำหนดจะเริ่มใช้เมื่อเปิดระบบบิล ตั้งไว้ก่อนได้
          </p>
        </>
      )}
    </SettingsForm>
  );
}
