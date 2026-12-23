'use client';

import {
  adminFloorPlanSchema,
  type AdminRoom,
  adminRoomSchema,
  newRoomSchema,
} from '@tew-resident/shared/schemas/rooms';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { SelectField, TextAreaField, TextField } from '@/components/ui/field';
import { TipBox } from '@/components/ui/TipBox';
import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';

import { AdminDialogTitle } from './AdminDialog';
import { type FloorItem, type RoomCatalog, roomsNumbered } from './room-catalog';
import { chosenSchema, SHARED_LISTS, SharedRoomFields, sharedRoomShape } from './room-fields';

const { number, tourUrl, note } = newRoomSchema.shape;
const roomFormSchema = z.object({
  ...sharedRoomShape,
  floorId: chosenSchema('กรุณาเลือกชั้น'),
  number,
  tourUrl,
  note,
});
type Values = z.output<typeof roomFormSchema>;

const valuesOf = ({ floor, roomType, ...room }: AdminRoom) => ({
  floorId: floor.id,
  roomTypeId: roomType.id,
  number: room.number,
  sizeSqm: room.sizeSqm,
  rentSatang: room.rentSatang,
  depositSatang: room.depositSatang,
  tourUrl: room.tourUrl,
  note: room.note,
  tagIds: room.tagIds,
  amenityIds: room.amenityIds,
});

const comparable = (value: unknown) =>
  JSON.stringify(Array.isArray(value) ? [...(value as string[])].sort() : value);

/** What of the form differs from the room: only that is sent, so nothing else is overwritten. */
function changesOf(values: Values, room: AdminRoom): Partial<Values> {
  const current: Record<string, unknown> = valuesOf(room);
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => comparable(value) !== comparable(current[key])),
  );
}

async function create(values: Values): Promise<void> {
  await sendOnce<unknown>(
    () => apiRequest('POST', '/api/admin/rooms', { body: values, schema: adminRoomSchema }),
    async () => {
      const plan = await apiRequest('GET', '/api/admin/floor-plan', {
        schema: adminFloorPlanSchema,
      });
      return roomsNumbered(plan, [values.number])[0];
    },
  );
}

async function update(values: Values, room: AdminRoom): Promise<void> {
  const body = changesOf(values, room);
  if (Object.keys(body).length === 0) {
    throw new ApiError(400, 'VALIDATION', 'ยังไม่ได้แก้ไขข้อมูลใดของห้องนี้');
  }
  const path = `/api/admin/rooms/${room.id}` as const;
  await sendOnce(
    () => apiRequest('PATCH', path, { body, schema: adminRoomSchema }),
    async () => {
      const now = await apiRequest('GET', path, { schema: adminRoomSchema });
      return Object.keys(changesOf(values, now)).length === 0 ? now : undefined;
    },
  );
}

export interface RoomFormProps {
  /** Every floor that is not archived. Never empty. */
  floors: readonly FloorItem[];
  catalog: RoomCatalog;
  /** The room to edit, as GET /api/admin/rooms/:id has it now. Left out: a new room. */
  room?: AdminRoom | undefined;
  /** Chosen at first for a new room. */
  floorId?: string | undefined;
  onSaved: (message: string) => void;
}

/** Adds or changes one room (AC-17, AC-18). Goes inside an AdminDialog. */
export function RoomForm({ floors, catalog, room, floorId, onSaved }: RoomFormProps) {
  const form = useApiForm({
    schema: roomFormSchema,
    lists: SHARED_LISTS,
    send: async (values) => {
      if (room) await update(values, room);
      else await create(values);
      onSaved(room ? `บันทึกห้อง ${values.number} แล้ว` : `เพิ่มห้อง ${values.number} แล้ว`);
    },
  });
  const { errors } = form;
  const values = room && valuesOf(room);
  return (
    <form {...form.props} className="space-y-4">
      <AdminDialogTitle>{room ? `แก้ไขห้อง ${room.number}` : 'เพิ่มห้อง'}</AdminDialogTitle>
      <FormError error={form.error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="floorId"
          label="ชั้น"
          defaultValue={values?.floorId ?? floorId}
          error={errors.floorId}
        >
          {floors.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </SelectField>
        <TextField
          name="number"
          label="เลขห้อง"
          autoComplete="off"
          autoCapitalize="characters"
          maxLength={10}
          hint="ตัวเลข ตัวอักษรอังกฤษ หรือ - เช่น 301 หรือ A101"
          defaultValue={values?.number}
          error={errors.number}
        />
      </div>
      {room ? <TipBox>ราคาใหม่ใช้กับการจองใหม่เท่านั้น การจองและสัญญาที่มีอยู่แล้วยังเป็นราคาเดิม</TipBox> : null}
      <SharedRoomFields catalog={catalog} errors={errors} values={values} />
      <TextField
        name="tourUrl"
        label="ลิงก์วิดีโอหรือภาพ 360 องศา"
        type="url"
        inputMode="url"
        hint="เว้นว่างได้ ถ้าว่างจะใช้ลิงก์ของประเภทห้อง"
        defaultValue={values?.tourUrl ?? ''}
        error={errors.tourUrl}
      />
      <TextAreaField
        name="note"
        label="บันทึกสำหรับแอดมิน"
        hint="เห็นเฉพาะในหลังบ้าน ไม่แสดงบนเว็บ"
        defaultValue={values?.note ?? ''}
        error={errors.note}
      />
      <SubmitButton form={form} sendingLabel="กำลังบันทึก…">
        บันทึก
      </SubmitButton>
    </form>
  );
}
