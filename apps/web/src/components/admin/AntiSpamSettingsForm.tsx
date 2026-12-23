'use client';

import {
  MAX_BOOKING_REQUESTS_PER_DAY,
  settingsChangesSchema,
} from '@tew-resident/shared/schemas/settings';
import { z } from 'zod';

import { TextField } from '@/components/ui/field';

import { typedWhole } from './setting-fields';
import { type FieldTexts, SettingsForm } from './SettingsForm';

const schema = z.object({
  bookingRequestsPerDay: typedWhole(settingsChangesSchema.shape.bookingRequestsPerDay),
});
const TEXTS: FieldTexts = {
  bookingRequestsPerDay: { label: 'คำขอจองต่อวัน', show: (count: number) => `${count} ครั้ง` },
};

/** How often one person may ask for a room (AC-51). */
export function AntiSpamSettingsForm() {
  return (
    <SettingsForm name="การกันจองเล่น" schema={schema} texts={TEXTS}>
      {({ errors, saved }) => (
        <TextField
          name="bookingRequestsPerDay"
          label="คำขอจองต่อวัน (ครั้ง)"
          inputMode="numeric"
          autoComplete="off"
          hint={`อีเมลเดียวกันหรืออินเทอร์เน็ตเดียวกันส่งคำขอจองได้ไม่เกินเท่านี้ใน 1 วัน ใส่ได้ 1–${MAX_BOOKING_REQUESTS_PER_DAY} ถ้าตั้งไว้ 1 คนที่ใช้ Wi-Fi เดียวกันอาจจองไม่ได้`}
          defaultValue={saved.bookingRequestsPerDay}
          error={errors.bookingRequestsPerDay}
        />
      )}
    </SettingsForm>
  );
}
