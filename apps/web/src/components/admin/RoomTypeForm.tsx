'use client';

import type { Amenity } from '@tew-resident/shared/schemas/catalog';
import {
  newRoomTypeSchema,
  type RoomType,
  roomTypeSchema,
} from '@tew-resident/shared/schemas/room-types';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { TextAreaField, TextField } from '@/components/ui/field';
import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';

import { AdminDialogTitle } from './AdminDialog';
import { AmenityPicker } from './AmenityPicker';
import { changedFields } from './changed-fields';
import { orGone } from './or-gone';

const { name, code, description, tourUrl, amenityIds } = newRoomTypeSchema.shape;
const formSchema = z.object({ name, code, description, tourUrl, amenityIds });
type Values = z.output<typeof formSchema>;

const readTypes = () =>
  apiRequest('GET', '/api/admin/room-types', { schema: z.array(roomTypeSchema) });

const changesOf = (values: Values, type: RoomType) => changedFields(values, { ...type });

async function create(values: Values): Promise<void> {
  await sendOnce(
    () => apiRequest('POST', '/api/admin/room-types', { body: values, schema: roomTypeSchema }),
    async () =>
      (await readTypes()).find((type) => type.code === values.code && type.name === values.name),
  );
}

async function update(values: Values, type: RoomType): Promise<void> {
  const body = changesOf(values, type);
  if (Object.keys(body).length === 0) {
    throw new ApiError(400, 'VALIDATION', 'ยังไม่ได้แก้ไขข้อมูลใดของประเภทนี้');
  }
  await sendOnce(
    () => apiRequest('PATCH', `/api/admin/room-types/${type.id}`, { body, schema: roomTypeSchema }),
    async () => {
      const now = (await readTypes()).find(({ id }) => id === type.id);
      return now && Object.keys(changesOf(values, now)).length === 0 ? now : undefined;
    },
  );
}

export interface RoomTypeFormProps {
  /** The type to change. Left out: a new one. */
  roomType?: RoomType | undefined;
  /** Every amenity of the dorm; can be empty. */
  amenities: readonly Amenity[];
  onSaved: (message: string) => void;
  /** It turned out that somebody else has deleted it. */
  onGone?: (() => void) | undefined;
}

/** Adds or changes a room type (AC-30). Goes inside an AdminDialog. */
export function RoomTypeForm({ roomType, amenities, onSaved, onGone }: RoomTypeFormProps) {
  const form = useApiForm({
    schema: formSchema,
    lists: ['amenityIds'],
    send: async (values) => {
      if (roomType) await orGone('ประเภท', () => update(values, roomType), onGone);
      else await create(values);
      onSaved(roomType ? `บันทึกประเภท ${values.name} แล้ว` : `เพิ่มประเภท ${values.name} แล้ว`);
    },
  });
  const { errors } = form;
  return (
    <form {...form.props} className="space-y-4">
      <AdminDialogTitle>
        {roomType ? `แก้ไขประเภท ${roomType.name}` : 'เพิ่มประเภทห้อง'}
      </AdminDialogTitle>
      <FormError error={form.error} />
      <TextField
        name="name"
        label="ชื่อประเภท"
        autoComplete="off"
        maxLength={100}
        hint="ชื่อที่ผู้ชมเว็บเห็น เช่น แอร์ หรือ พัดลม"
        defaultValue={roomType?.name}
        error={errors.name}
      />
      <TextField
        name="code"
        label="ชื่อภาษาอังกฤษ"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={64}
        hint={
          roomType
            ? 'ใช้ในลิงก์ของเว็บเมื่อเลือกดูเฉพาะประเภทนี้ ถ้าเปลี่ยน ลิงก์เดิมที่เคยส่งให้คนอื่นจะใช้เลือกประเภทไม่ได้'
            : 'ใช้ในลิงก์ของเว็บเมื่อเลือกดูเฉพาะประเภทนี้ พิมพ์เล็กติดกัน เช่น air หรือ fan-24'
        }
        defaultValue={roomType?.code}
        error={errors.code}
      />
      <TextAreaField
        name="description"
        label="รายละเอียด"
        hint="แสดงในหน้าห้องของประเภทนี้ เว้นว่างได้"
        defaultValue={roomType?.description ?? ''}
        error={errors.description}
      />
      <TextField
        name="tourUrl"
        label="ลิงก์วิดีโอหรือภาพ 360 องศา"
        type="url"
        inputMode="url"
        hint="ใช้กับทุกห้องของประเภทนี้ที่ไม่ได้ใส่ลิงก์ของห้องเอง เว้นว่างได้"
        defaultValue={roomType?.tourUrl ?? ''}
        error={errors.tourUrl}
      />
      <AmenityPicker
        amenities={amenities}
        legend="สิ่งอำนวยความสะดวก"
        hint="เลือกสิ่งที่ทุกห้องของประเภทนี้มี"
        defaultValues={roomType?.amenityIds}
        error={errors.amenityIds}
      />
      <SubmitButton form={form} sendingLabel="กำลังบันทึก…">
        บันทึก
      </SubmitButton>
    </form>
  );
}
