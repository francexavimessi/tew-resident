'use client';

import { AMENITY_ICON_NAMES } from '@tew-resident/shared/amenity-icons';
import {
  type Amenity,
  amenitySchema,
  newAmenitySchema,
} from '@tew-resident/shared/schemas/catalog';
import type { RoomType } from '@tew-resident/shared/schemas/room-types';
import { useId, useMemo } from 'react';
import { z } from 'zod';

import { AmenityIcon } from '@/components/room/AmenityIcon';
import { FieldError, TextField } from '@/components/ui/field';

import { AMENITY_ICON_TH, newAmenityCode } from './amenity-icon-names';
import { type Catalog, CatalogEditor } from './CatalogEditor';

const { label, icon } = newAmenitySchema.shape;
const formSchema = z.object({ label, icon });

const catalogOf = (
  roomTypes: readonly RoomType[],
): Catalog<Amenity, z.output<typeof formSchema>> => ({
  path: '/api/admin/amenities',
  noun: 'สิ่งอำนวยความสะดวก',
  itemSchema: amenitySchema,
  formSchema,
  nameOf: (item) => item.label,
  // Nobody sees the code, so nobody is asked for one.
  extra: (values) => ({ code: newAmenityCode(values.icon) }),
  fields: ({ item, errors }) => (
    <>
      <TextField
        name="label"
        label="ชื่อ"
        autoComplete="off"
        hint="ชื่อที่ผู้ชมเว็บเห็น เช่น Wi-Fi ฟรี หรือ เครื่องทำน้ำอุ่น"
        defaultValue={item?.label}
        error={errors.label}
      />
      <IconField defaultValue={item?.icon} error={errors.icon} />
    </>
  ),
  summary: (item) => (
    <p className="flex items-center gap-2 font-semibold">
      <AmenityIcon name={item.icon} className="size-5 shrink-0 text-primary" />
      <span className="min-w-0">{item.label}</span>
    </p>
  ),
  removal: ({ id }) => {
    const types = roomTypes.filter(({ amenityIds }) => amenityIds.includes(id));
    return (
      <>
        <p>จะหายจากทุกห้องและทุกประเภทห้องที่มีรายการนี้ ถ้าเพิ่มใหม่ต้องเลือกให้ห้องอีกครั้ง</p>
        {types.length > 0 ? (
          <p className="font-semibold">
            ตอนนี้ใช้อยู่กับประเภท {types.map(({ name }) => name).join(', ')}
          </p>
        ) : null}
      </>
    );
  },
});

/** One icon of the list the API accepts. */
function IconField({
  defaultValue,
  error,
}: {
  defaultValue?: string | undefined;
  error?: string | undefined;
}) {
  const id = useId();
  return (
    <fieldset className="min-w-0">
      <legend id={`${id}-legend`} className="mb-1 text-sm font-semibold text-ink">
        ไอคอน
      </legend>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-legend`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        tabIndex={-1}
        className="grid grid-cols-3 gap-2 rounded-xl outline-offset-4 min-[400px]:grid-cols-4 sm:grid-cols-5"
      >
        {AMENITY_ICON_NAMES.map((name) => (
          <label
            key={name}
            className="relative flex min-h-16 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-control-border bg-surface px-1 py-2 text-center text-xs text-ink has-checked:border-2 has-checked:border-primary has-checked:bg-primary-tint has-checked:font-semibold has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
          >
            <input
              type="radio"
              name="icon"
              value={name}
              defaultChecked={name === defaultValue}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
            <AmenityIcon name={name} className="size-5 shrink-0 text-primary" />
            {AMENITY_ICON_TH[name]}
          </label>
        ))}
      </div>
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
    </fieldset>
  );
}

/** What rooms and room types can have. */
export function AmenitiesEditor({
  amenities,
  roomTypes,
}: {
  amenities: readonly Amenity[];
  roomTypes: readonly RoomType[];
}) {
  const catalog = useMemo(() => catalogOf(roomTypes), [roomTypes]);
  return (
    <CatalogEditor
      catalog={catalog}
      items={amenities}
      emptyText="เพิ่มสิ่งที่ห้องหรือหอพักมี แล้วไปเลือกให้ประเภทห้องหรือห้องที่หน้าห้อง"
    />
  );
}
