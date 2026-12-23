'use client';

import {
  NEARBY_CATEGORIES,
  type NearbyPlace,
  nearbyPlaceSchema,
  newNearbyPlaceSchema,
} from '@tew-resident/shared/schemas/catalog';
import { clearable, lineSchema } from '@tew-resident/shared/schemas/fields';
import { z } from 'zod';

import { PlaceIcon } from '@/components/home/NearbyPlaces';
import { SelectField, TextField } from '@/components/ui/field';
import { formatDistance } from '@/lib/contact';

import { type Catalog, CatalogEditor } from './CatalogEditor';

const CATEGORY_TH: Readonly<Record<string, string>> = {
  transit: 'รถไฟฟ้าและขนส่ง',
  food: 'ร้านอาหาร',
  education: 'สถานศึกษา',
  hospital: 'โรงพยาบาล',
  shopping: 'ร้านค้าและตลาด',
  other: 'อื่น ๆ',
};
const CATEGORIES = [...NEARBY_CATEGORIES, 'other'];
const categoryName = (category: string) => CATEGORY_TH[category] ?? category;

const DISTANCE = 'ต้องเป็นจำนวนเต็ม 0–100,000 เมตร เช่น 1.2 กม. ให้ใส่ 1200';
const formSchema = z.object({
  name: newNearbyPlaceSchema.shape.name,
  category: newNearbyPlaceSchema.shape.category,
  distanceM: z.string().transform((typed, context) => {
    const digits = typed.replace(/[\s,]/g, '');
    if (digits === '') return null;
    if (/^\d{1,6}$/.test(digits) && Number(digits) <= 100_000) return Number(digits);
    context.addIssue({ code: 'custom', message: DISTANCE });
    return z.NEVER;
  }),
  note: clearable(lineSchema(200)),
});

const catalog: Catalog<NearbyPlace, z.output<typeof formSchema>> = {
  path: '/api/admin/nearby-places',
  noun: 'สถานที่ใกล้เคียง',
  addWhat: 'สถานที่',
  itemSchema: nearbyPlaceSchema,
  formSchema,
  nameOf: ({ name }) => name,
  fields: ({ item, errors }) => (
    <>
      <TextField
        name="name"
        label="ชื่อสถานที่"
        autoComplete="off"
        defaultValue={item?.name}
        error={errors.name}
      />
      <SelectField
        name="category"
        label="ประเภท"
        hint="ใช้เลือกไอคอนบนเว็บ"
        defaultValue={item?.category ?? CATEGORIES[0]}
        error={errors.category}
      >
        {[...new Set([...CATEGORIES, ...(item ? [item.category] : [])])].map((category) => (
          <option key={category} value={category}>
            {categoryName(category)}
          </option>
        ))}
      </SelectField>
      <TextField
        name="distanceM"
        label="ระยะทาง (เมตร)"
        inputMode="numeric"
        autoComplete="off"
        hint="เช่น 350 หรือ 1200 เว้นว่างได้"
        defaultValue={item?.distanceM ?? ''}
        error={errors.distanceM}
      />
      <TextField
        name="note"
        label="หมายเหตุ"
        autoComplete="off"
        hint="เช่น เดิน 5 นาที เว้นว่างได้"
        defaultValue={item?.note ?? ''}
        error={errors.note}
      />
    </>
  ),
  summary: ({ name, category, distanceM, note }) => (
    <div className="flex items-start gap-2">
      <PlaceIcon category={category} className="mt-0.5 size-5 shrink-0 text-primary" />
      <div className="min-w-0">
        <p className="font-semibold">{name}</p>
        <p className="text-sm text-ink-muted">
          {[categoryName(category), distanceM === null ? null : formatDistance(distanceM), note]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
    </div>
  ),
  removal: () => <p>จะหายจากหน้าแรกและหน้าห้องทันที ลบแล้วกู้คืนไม่ได้ แต่เพิ่มใหม่ได้</p>,
};

/** Places near the dorm (AC-31). */
export const NearbyPlacesEditor = ({ places }: { places: readonly NearbyPlace[] }) => (
  <CatalogEditor
    catalog={catalog}
    items={places}
    emptyText="เพิ่มสถานที่ที่คนหาห้องสนใจ เช่น สถานีรถไฟฟ้า มหาวิทยาลัย หรือตลาด"
  />
);
