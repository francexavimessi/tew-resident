'use client';

import { floorSchema, newFloorSchema } from '@tew-resident/shared/schemas/floors';
import { adminFloorPlanSchema } from '@tew-resident/shared/schemas/rooms';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { TextField } from '@/components/ui/field';
import { apiRequest } from '@/lib/api/client';
import { sendOnce } from '@/lib/api/send-once';

import { AdminDialogTitle } from './AdminDialog';
import { orGone } from './or-gone';
import type { FloorItem } from './room-catalog';

const { number, label } = newFloorSchema.shape;
const floorFormSchema = z.object({
  number: z
    .string()
    .trim()
    .transform((typed) => (typed === '' ? Number.NaN : Number(typed)))
    .pipe(number),
  /** Empty: the API makes "ชั้น <number>". */
  label: z.preprocess(
    (typed) => (typeof typed === 'string' && typed.trim() ? typed : undefined),
    label,
  ),
});

export interface FloorFormProps {
  /** The floor to change. Left out: a new one. */
  floor?: FloorItem | undefined;
  onSaved: (message: string) => void;
  /** It turned out that somebody else has deleted it. */
  onGone?: (() => void) | undefined;
}

/** Adds or changes a floor (AC-17, AC-30). Goes inside an AdminDialog. */
export function FloorForm({ floor, onSaved, onGone }: FloorFormProps) {
  const form = useApiForm({
    schema: floorFormSchema,
    send: async (values) => {
      const body = { number: values.number, label: values.label ?? `ชั้น ${values.number}` };
      const save = () =>
        sendOnce(
          () =>
            floor
              ? apiRequest('PATCH', `/api/admin/floors/${floor.id}`, { body, schema: floorSchema })
              : apiRequest('POST', '/api/admin/floors', {
                  // An empty name is left to the API.
                  body: values.label === undefined ? { number: body.number } : body,
                  schema: floorSchema,
                }),
          async () => {
            const plan = await apiRequest('GET', '/api/admin/floor-plan', {
              schema: adminFloorPlanSchema,
            });
            return plan.floors.find(
              (now) =>
                now.number === body.number &&
                now.label === body.label &&
                (floor === undefined || now.id === floor.id),
            );
          },
        );
      const saved = floor ? await orGone('ชั้น', save, onGone) : await save();
      onSaved(floor ? `บันทึก ${saved.label} แล้ว` : `เพิ่ม ${saved.label} แล้ว`);
    },
  });
  return (
    <form {...form.props} className="space-y-4">
      <AdminDialogTitle>{floor ? `แก้ไข ${floor.label}` : 'เพิ่มชั้น'}</AdminDialogTitle>
      <FormError error={form.error} />
      <TextField
        name="number"
        label="เลขชั้น"
        autoComplete="off"
        hint={
          floor
            ? 'ใช้เรียงชั้นจากบนลงล่าง เลขห้องในชั้นนี้จะไม่เปลี่ยนตาม'
            : 'ใช้เรียงชั้นจากบนลงล่าง ชั้นใต้ดินใส่เลขติดลบ เช่น -1'
        }
        defaultValue={floor?.number}
        error={form.errors.number}
      />
      <TextField
        name="label"
        label="ชื่อชั้น"
        autoComplete="off"
        maxLength={40}
        hint="ชื่อที่แสดงบนเว็บ เช่น ชั้น G ถ้าเว้นว่างจะใช้ “ชั้น” ตามด้วยเลขชั้น"
        defaultValue={floor?.label}
        error={form.errors.label}
      />
      <SubmitButton form={form} sendingLabel="กำลังบันทึก…">
        บันทึก
      </SubmitButton>
    </form>
  );
}
