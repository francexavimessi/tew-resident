'use client';

import { formatBaht, parseBahtToSatang } from '@tew-resident/shared/money';
import { MAX_ROOM_PRICE_SATANG, newRoomSchema } from '@tew-resident/shared/schemas/rooms';
import { z } from 'zod';

import type { FieldErrors } from '@/components/forms/use-api-form';
import { CheckboxGroup, SelectField, TextField } from '@/components/ui/field';

import { amenityOptions, type RoomCatalog, tagOptions, typeOptions } from './room-catalog';

/** The fields that one new room and many new rooms have in common, typed by a person. */

/** Baht as people write them ("4,500"), as satang. The messages speak of baht, never of satang. */
export function bahtSchema(minSatang: number, maxSatang: number) {
  const digits = (satang: number) => formatBaht(satang).replace(' บาท', '');
  const message = `ต้องเป็นจำนวนบาทเต็ม ${digits(minSatang)}–${formatBaht(maxSatang)}`;
  return z.string({ error: message }).transform((typed, context) => {
    let satang = Number.NaN;
    try {
      satang = parseBahtToSatang(typed);
    } catch {
      // Not an amount: refused below, like one out of range.
    }
    if (satang >= minSatang && satang <= maxSatang && satang % 100 === 0) return satang;
    context.addIssue({ code: 'custom', message });
    return z.NEVER;
  });
}

/** Satang of a whole-baht price, as the person would type it. */
export const bahtText = (satang: number): string =>
  formatBaht(satang).replace(' บาท', '').replaceAll(',', '');

export const chosenSchema = (message: string) => z.string({ error: message }).min(1, message);

const { sizeSqm, tagIds, amenityIds } = newRoomSchema.shape;

export const sharedRoomShape = {
  roomTypeId: chosenSchema('กรุณาเลือกประเภทห้อง'),
  sizeSqm: z
    .string()
    .trim()
    .transform((typed) => (typed === '' ? Number.NaN : Number(typed)))
    .pipe(sizeSqm),
  rentSatang: bahtSchema(100, MAX_ROOM_PRICE_SATANG),
  depositSatang: bahtSchema(0, MAX_ROOM_PRICE_SATANG),
  tagIds,
  amenityIds,
};
/** For `lists` of useApiForm. */
export const SHARED_LISTS = ['tagIds', 'amenityIds'] as const;

export interface SharedRoomValues {
  roomTypeId: string;
  sizeSqm: number;
  rentSatang: number;
  depositSatang: number;
  tagIds: readonly string[];
  amenityIds: readonly string[];
}

export function SharedRoomFields({
  catalog,
  errors,
  values,
}: {
  catalog: RoomCatalog;
  errors: FieldErrors;
  /** Of the room that is edited. */
  values?: SharedRoomValues | undefined;
}) {
  const tags = tagOptions(catalog, values?.tagIds ?? []);
  const amenities = amenityOptions(catalog);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="roomTypeId"
          label="ประเภทห้อง"
          defaultValue={values?.roomTypeId ?? ''}
          error={errors.roomTypeId}
        >
          {values ? null : <option value="">เลือกประเภทห้อง</option>}
          {typeOptions(catalog, values ? [values.roomTypeId] : []).map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectField>
        <TextField
          name="sizeSqm"
          label="ขนาดห้อง (ตร.ม.)"
          inputMode="decimal"
          autoComplete="off"
          defaultValue={values?.sizeSqm}
          error={errors.sizeSqm}
        />
        <TextField
          name="rentSatang"
          label="ค่าเช่าต่อเดือน (บาท)"
          inputMode="numeric"
          autoComplete="off"
          defaultValue={values && bahtText(values.rentSatang)}
          error={errors.rentSatang}
        />
        <TextField
          name="depositSatang"
          label="เงินประกัน (บาท)"
          inputMode="numeric"
          autoComplete="off"
          hint="ไม่เก็บเงินประกันให้ใส่ 0"
          defaultValue={values && bahtText(values.depositSatang)}
          error={errors.depositSatang}
        />
      </div>
      {tags.length > 0 ? (
        <CheckboxGroup
          name="tagIds"
          legend="จุดเด่นของห้อง"
          options={tags}
          defaultValues={values?.tagIds}
          error={errors.tagIds}
        />
      ) : null}
      {amenities.length > 0 ? (
        <CheckboxGroup
          name="amenityIds"
          legend="สิ่งอำนวยความสะดวกเพิ่มเติม"
          hint="เลือกเฉพาะที่ห้องนี้มีเพิ่มจากประเภทห้อง"
          options={amenities}
          defaultValues={values?.amenityIds}
          error={errors.amenityIds}
        />
      ) : null}
    </>
  );
}
