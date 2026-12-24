'use client';

import {
  PHOTO_CATEGORIES,
  PHOTO_CATEGORY_LABEL_TH,
  type PhotoCategory,
} from '@tew-resident/shared/photo-alt';
import {
  type AdminPhoto,
  adminPhotosSchema,
  newPhotoFieldsSchema,
} from '@tew-resident/shared/schemas/photos';
import Image from 'next/image';
import { useState } from 'react';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/field';
import { apiRequest } from '@/lib/api/client';
import { sendOnce } from '@/lib/api/send-once';

import { AdminDialogTitle } from './AdminDialog';
import { orGone } from './or-gone';

const { category, altText, caption } = newPhotoFieldsSchema.shape;
const editSchema = z.object({ category, altText, caption });

export interface PhotoEditDialogProps {
  photo: AdminPhoto;
  /** e.g. "รูปที่ 2 (ห้องน้ำ)" */
  name: string;
  /** The text the site makes itself for a photo of this category. */
  defaultAlt: (category: PhotoCategory) => string;
  /** All photos, from the server. */
  read: () => Promise<AdminPhoto[]>;
  onSaved: (photos: AdminPhoto[]) => void;
  onBack: () => void;
}

/** The category and texts of one photo (AC-40). One step of the AdminDialog of PhotoManager. */
export function PhotoEditDialog({
  photo,
  name,
  defaultAlt,
  read,
  onSaved,
  onBack,
}: PhotoEditDialogProps) {
  const [chosen, setChosen] = useState<PhotoCategory>(photo.category);
  const form = useApiForm({
    schema: editSchema,
    send: async (values) => {
      const list = await orGone('รูป', () =>
        sendOnce(
          () =>
            apiRequest('PATCH', `/api/admin/photos/${photo.id}`, {
              body: values,
              schema: adminPhotosSchema,
            }),
          async () => {
            const now = await read();
            const saved = now.find(({ id }) => id === photo.id);
            const isSaved =
              saved?.category === values.category &&
              saved.altText === (values.altText ?? null) &&
              saved.caption === (values.caption ?? null);
            return isSaved ? now : undefined;
          },
        ),
      );
      onSaved(list);
    },
  });
  const automatic = defaultAlt(chosen);
  return (
    <form {...form.props} className="space-y-4">
      <AdminDialogTitle>{`แก้ไข${name}`}</AdminDialogTitle>
      <div className="relative aspect-4/3 w-full max-w-60 overflow-hidden rounded-xl bg-primary-tint">
        <Image
          src={photo.src}
          alt={photo.altText ?? photo.defaultAlt}
          fill
          sizes="240px"
          className="object-cover"
        />
      </div>
      <FormError error={form.error} />
      <SelectField
        name="category"
        label="หมวด"
        value={chosen}
        onChange={(event) => {
          const next = PHOTO_CATEGORIES.find((value) => value === event.target.value);
          if (next) setChosen(next);
        }}
        error={form.errors.category}
      >
        {PHOTO_CATEGORIES.map((value) => (
          <option key={value} value={value}>
            {PHOTO_CATEGORY_LABEL_TH[value]}
          </option>
        ))}
      </SelectField>
      <TextField
        name="caption"
        label="คำบรรยายใต้รูป"
        autoComplete="off"
        hint="แสดงบนรูปในหน้าห้อง เช่น เครื่องทำน้ำอุ่นใหม่ เว้นว่างได้"
        defaultValue={photo.caption ?? ''}
        error={form.errors.caption}
      />
      <TextField
        name="altText"
        label="คำอธิบายรูปสำหรับคนที่มองไม่เห็น"
        autoComplete="off"
        className="placeholder:text-ink-muted"
        placeholder={automatic}
        hint={`บอกว่าในรูปมีอะไร โปรแกรมอ่านหน้าจอและ Google ใช้ข้อความนี้ ถ้าเว้นว่างจะใช้ “${automatic}”`}
        defaultValue={photo.altText ?? ''}
        error={form.errors.altText}
      />
      <SubmitButton form={form} sendingLabel="กำลังบันทึก…">
        บันทึก
      </SubmitButton>
      <Button type="button" variant="ghost" className="w-full" onClick={onBack}>
        กลับโดยไม่บันทึก
      </Button>
    </form>
  );
}
