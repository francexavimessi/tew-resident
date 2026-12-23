'use client';

import {
  DEFAULT_ROOM_NUMBER_TEMPLATE,
  RoomNumberingError,
  roomNumbersFor,
} from '@tew-resident/shared/room-numbering';
import {
  adminFloorPlanSchema,
  type GeneratedRooms,
  generatedRoomsSchema,
} from '@tew-resident/shared/schemas/rooms';
import { CircleAlert } from 'lucide-react';
import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { SubmitButton } from '@/components/forms/SubmitButton';
import { useApiForm } from '@/components/forms/use-api-form';
import { SelectField, TextField } from '@/components/ui/field';
import { TipBox } from '@/components/ui/TipBox';
import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';

import { AdminDialogTitle } from './AdminDialog';
import { type FloorItem, type RoomCatalog, roomsNumbered } from './room-catalog';
import { chosenSchema, SHARED_LISTS, SharedRoomFields, sharedRoomShape } from './room-fields';

/** The patterns of room-numbering.ts, by what comes out of them. */
const TEMPLATES = [
  { value: DEFAULT_ROOM_NUMBER_TEMPLATE, label: 'เลขชั้น + 2 หลัก เช่น 601' },
  { value: '{floor}{nnn}', label: 'เลขชั้น + 3 หลัก เช่น 6001' },
  { value: '{floor}-{nn}', label: 'เลขชั้น - 2 หลัก เช่น 6-01' },
  { value: '{nn}', label: 'ไม่มีเลขชั้น 2 หลัก เช่น 01' },
  { value: '{nnn}', label: 'ไม่มีเลขชั้น 3 หลัก เช่น 001' },
  { value: '{n}', label: 'ไม่มีเลขชั้น เช่น 1' },
];

const ORDINAL = 'กรุณากรอกเป็นตัวเลข เช่น 1';
const ordinal = z
  .string()
  .trim()
  .regex(/^\d{1,6}$/, ORDINAL)
  .transform(Number);
const generatorSchema = z.object({
  ...sharedRoomShape,
  floorId: chosenSchema('กรุณาเลือกชั้น'),
  from: ordinal,
  to: ordinal,
  template: z.string(),
  prefix: z.string().trim(),
  suffix: z.string().trim(),
});
type Values = z.output<typeof generatorSchema>;

/** The fields the numbers depend on, as they are typed. */
type Pattern = Record<'floorId' | 'from' | 'to' | 'template' | 'prefix' | 'suffix', string>;

function previewOf(typed: Pattern, floors: readonly FloorItem[]): string[] | string {
  const floor = floors.find(({ id }) => id === typed.floorId)?.number;
  if (floor === undefined) return 'กรุณาเลือกชั้น';
  if (typed.from.trim() === '' || typed.to.trim() === '')
    return 'กรอกห้องแรกและห้องสุดท้ายเพื่อดูตัวอย่างเลขห้อง';
  if (floor < 0 && typed.template.includes('{floor}')) {
    return 'ชั้นใต้ดินใช้เลขชั้นในเลขห้องไม่ได้ กรุณาเลือกรูปแบบที่ไม่มีเลขชั้น แล้วใส่ตัวอักษรนำหน้า เช่น B';
  }
  try {
    return roomNumbersFor({
      floor,
      from: Number(typed.from),
      to: Number(typed.to),
      template: typed.template,
      prefix: typed.prefix.trim(),
      suffix: typed.suffix.trim(),
    });
  } catch (error) {
    if (error instanceof RoomNumberingError) return error.message;
    throw error;
  }
}

const rangeText = (numbers: readonly string[]) =>
  numbers.length === 1 ? `${numbers[0]}` : `${numbers[0]}–${numbers.at(-1)}`;

const request = ({ floorId, ...values }: Values, dryRun: boolean) =>
  apiRequest('POST', `/api/admin/floors/${floorId}/rooms/generate`, {
    body: { ...values, dryRun },
    schema: generatedRoomsSchema,
  });

export interface BulkRoomGeneratorProps {
  /** Every floor that is not archived. Never empty. */
  floors: readonly FloorItem[];
  /** Chosen at first. */
  floorId?: string | undefined;
  catalog: RoomCatalog;
  onCreated: (message: string) => void;
}

/**
 * Creates many rooms of one floor (AC-30). The numbers show while the pattern is typed; the first
 * press asks the server which are taken, and only then a second one creates them, all or none. Any
 * change of the form asks for the check again. Goes inside an AdminDialog.
 */
export function BulkRoomGenerator({ floors, floorId, catalog, onCreated }: BulkRoomGeneratorProps) {
  const [typed, setTyped] = useState<Pattern>({
    floorId: floorId ?? floors[0]?.id ?? '',
    from: '1',
    to: '10',
    template: DEFAULT_ROOM_NUMBER_TEMPLATE,
    prefix: '',
    suffix: '',
  });
  /** What the server said about exactly this form. */
  const [checked, setChecked] = useState<GeneratedRooms | null>(null);
  const review = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // The answer takes the place of the button, which may move out of sight. (jsdom cannot scroll.)
    if (checked) review.current?.scrollIntoView?.({ block: 'nearest' });
  }, [checked]);
  const preview = previewOf(typed, floors);
  const canCreate = checked !== null && checked.taken.length === 0;

  async function create(values: Values, { numbers }: GeneratedRooms) {
    // Whatever happens, what was checked is not true any more.
    setChecked(null);
    try {
      await sendOnce(
        () => request(values, false),
        async () => {
          const plan = await apiRequest('GET', '/api/admin/floor-plan', {
            schema: adminFloorPlanSchema,
          });
          // All or none, and before this none of the numbers was there.
          return roomsNumbered(plan, numbers).length === numbers.length ? { numbers } : undefined;
        },
      );
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== 'DUPLICATE_ROOM_NUMBER') throw error;
      // Somebody was faster: show which numbers are left.
      setChecked(await request(values, true));
      return;
    }
    onCreated(
      `สร้างห้อง ${rangeText(numbers)} แล้ว${numbers.length > 1 ? ` ${numbers.length} ห้อง` : ''}`,
    );
  }

  const form = useApiForm({
    schema: generatorSchema,
    lists: SHARED_LISTS,
    send: async (values) => {
      if (typeof preview === 'string') throw new ApiError(400, 'VALIDATION', preview);
      if (canCreate) await create(values, checked);
      else setChecked(await request(values, true));
    },
  });
  const { errors } = form;

  function onChange(event: FormEvent<HTMLFormElement>) {
    const values = new FormData(event.currentTarget);
    const text = (name: string) => {
      const value = values.get(name);
      return typeof value === 'string' ? value : '';
    };
    setTyped({
      floorId: text('floorId'),
      from: text('from'),
      to: text('to'),
      template: text('template'),
      prefix: text('prefix'),
      suffix: text('suffix'),
    });
    setChecked(null);
  }

  return (
    <form {...form.props} onChange={onChange} className="space-y-4">
      <AdminDialogTitle>เพิ่มหลายห้องในครั้งเดียว</AdminDialogTitle>
      <FormError error={form.error} />
      <SelectField name="floorId" label="ชั้น" defaultValue={typed.floorId} error={errors.floorId}>
        {floors.map(({ id, label }) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </SelectField>
      <div className="grid grid-cols-2 gap-4">
        <TextField
          name="from"
          label="ห้องแรก"
          inputMode="numeric"
          autoComplete="off"
          hint="ลำดับในชั้น เช่น 1"
          defaultValue={typed.from}
          error={errors.from}
        />
        <TextField
          name="to"
          label="ห้องสุดท้าย"
          inputMode="numeric"
          autoComplete="off"
          hint="ลำดับในชั้น เช่น 12"
          defaultValue={typed.to}
          error={errors.to}
        />
      </div>
      <SelectField name="template" label="รูปแบบเลขห้อง" defaultValue={typed.template}>
        {TEMPLATES.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <div className="grid grid-cols-2 gap-4">
        <TextField
          name="prefix"
          label="ตัวอักษรนำหน้า"
          autoComplete="off"
          hint="เว้นว่างได้ เช่น A"
          defaultValue=""
          error={errors.prefix}
        />
        <TextField
          name="suffix"
          label="ตัวอักษรต่อท้าย"
          autoComplete="off"
          hint="เว้นว่างได้"
          defaultValue=""
          error={errors.suffix}
        />
      </div>

      <div className="rounded-xl bg-ground px-3 py-2.5 text-sm text-ink">
        <p className="font-semibold">ตัวอย่างเลขห้อง</p>
        <p data-testid="numbers-preview" className="break-words">
          {typeof preview === 'string' ? preview : `${preview.length} ห้อง: ${preview.join(', ')}`}
        </p>
      </div>

      <SharedRoomFields catalog={catalog} errors={errors} />

      <div ref={review} className="scroll-mb-4 space-y-4">
        <div role="status" className="space-y-2">
          {checked === null ? null : checked.taken.length > 0 ? (
            <div className="flex gap-2 rounded-xl border-2 border-cta px-3 py-2.5 text-sm text-ink">
              <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cta" />
              <p data-slot="taken-numbers" className="font-semibold">
                ห้อง {checked.taken.join(', ')} มีอยู่แล้ว จึงยังไม่ได้สร้างห้องใด กรุณาเปลี่ยนช่วงหรือรูปแบบเลขห้อง
                แล้วตรวจสอบอีกครั้ง
              </p>
            </div>
          ) : (
            <p className="text-sm font-semibold text-status-available-ink">
              ใช้เลขห้องเหล่านี้ได้ทั้งหมด กดปุ่มด้านล่างเพื่อสร้าง
            </p>
          )}
          {checked && checked.archived.length > 0 ? (
            <TipBox>
              <p data-slot="archived-numbers">
                ห้อง {checked.archived.join(', ')} เคยมีและอยู่ในที่เก็บ ถ้าสร้างห้องใหม่ด้วยเลขเดิม
                จะกู้คืนห้องเก่าไม่ได้จนกว่าจะเปลี่ยนเลข ถ้าต้องการห้องเดิมพร้อมประวัติ ให้กู้คืนแทน
              </p>
              <Link
                href="/admin/rooms/archived"
                prefetch={false}
                className="font-semibold underline underline-offset-4"
              >
                เปิดที่เก็บห้อง
              </Link>
            </TipBox>
          ) : null}
        </div>

        <SubmitButton form={form} sendingLabel={canCreate ? 'กำลังสร้างห้อง…' : 'กำลังดำเนินการ…'}>
          {canCreate ? `สร้าง ${checked.numbers.length} ห้อง` : 'ตรวจสอบเลขห้อง'}
        </SubmitButton>
      </div>
    </form>
  );
}
