'use client';

import { formatBaht } from '@tew-resident/shared/money';
import {
  MAX_FEE_SATANG,
  type MoveInFeeItem,
  moveInFeeSchema,
  newMoveInFeeSchema,
} from '@tew-resident/shared/schemas/catalog';
import type { RoomType } from '@tew-resident/shared/schemas/room-types';
import { useMemo } from 'react';
import { z } from 'zod';

import { SelectField, TextField } from '@/components/ui/field';

import { type Catalog, CatalogEditor } from './CatalogEditor';
import { bahtSchema, bahtText } from './room-fields';

const formSchema = z.object({
  label: newMoveInFeeSchema.shape.label,
  amountSatang: bahtSchema(0, MAX_FEE_SATANG),
  roomTypeId: z.string().transform((id) => (id === '' ? null : id)),
});

function catalogOf(
  roomTypes: readonly RoomType[],
): Catalog<MoveInFeeItem, z.output<typeof formSchema>> {
  const forWhom = (id: string | null) =>
    id === null
      ? 'ทุกประเภทห้อง'
      : `เฉพาะ ${roomTypes.find((type) => type.id === id)?.name ?? 'ประเภทที่ถูกลบ'}`;
  return {
    path: '/api/admin/move-in-fees',
    noun: 'ค่าแรกเข้า',
    itemSchema: moveInFeeSchema,
    formSchema,
    nameOf: ({ label }) => label,
    fields: ({ item, errors }) => (
      <>
        <TextField
          name="label"
          label="ชื่อรายการ"
          autoComplete="off"
          hint="เช่น ค่าทำสัญญา หรือ ค่าคีย์การ์ด"
          defaultValue={item?.label}
          error={errors.label}
        />
        <TextField
          name="amountSatang"
          label="จำนวนเงิน (บาท)"
          inputMode="numeric"
          autoComplete="off"
          hint="จ่ายครั้งเดียววันย้ายเข้า ใส่เป็นบาทเต็ม"
          defaultValue={item && bahtText(item.amountSatang)}
          error={errors.amountSatang}
        />
        <SelectField
          name="roomTypeId"
          label="ใช้กับ"
          defaultValue={item?.roomTypeId ?? ''}
          error={errors.roomTypeId}
        >
          <option value="">{forWhom(null)}</option>
          {roomTypes
            .filter(({ id, archived }) => !archived || id === item?.roomTypeId)
            .map(({ id }) => (
              <option key={id} value={id}>
                {forWhom(id)}
              </option>
            ))}
        </SelectField>
      </>
    ),
    summary: ({ label, amountSatang, roomTypeId }) => (
      <>
        <p className="font-semibold">{label}</p>
        <p className="text-sm">
          {formatBaht(amountSatang)} <span className="text-ink-muted">· {forWhom(roomTypeId)}</span>
        </p>
      </>
    ),
    removal: () => (
      <p>ยอดวันย้ายเข้าในหน้าห้องจะลดลงทันที การจองที่ส่งมาแล้วไม่เปลี่ยน ลบแล้วกู้คืนไม่ได้ แต่เพิ่มใหม่ได้</p>
    ),
  };
}

/** What is paid once on the day of moving in, beside the deposit and the rent (AC-42). */
export function MoveInFeesEditor({
  fees,
  roomTypes,
}: {
  fees: readonly MoveInFeeItem[];
  roomTypes: readonly RoomType[];
}) {
  const catalog = useMemo(() => catalogOf(roomTypes), [roomTypes]);
  return (
    <CatalogEditor
      catalog={catalog}
      items={fees}
      emptyText="ถ้าหอพักเก็บแค่เงินประกันและค่าเช่าเดือนแรก ไม่ต้องเพิ่มอะไร"
    />
  );
}
