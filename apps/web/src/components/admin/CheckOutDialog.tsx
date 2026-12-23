'use client';

import { formatThaiDate } from '@tew-resident/shared/dates';
import { ROOM_STATUS_LABEL_TH } from '@tew-resident/shared/room-status';
import { checkOutRequestSchema } from '@tew-resident/shared/schemas/booking';
import { type TenancyDetail, tenancyDetailSchema } from '@tew-resident/shared/schemas/tenancies';
import { bangkokDayOf } from '@tew-resident/shared/visit-slots';
import { useState } from 'react';
import { z } from 'zod';

import { useApiForm } from '@/components/forms/use-api-form';
import { RadioField, TextField } from '@/components/ui/field';
import { apiRequest } from '@/lib/api/client';
import { moveOnce } from '@/lib/api/move-once';

import { StepForm } from './StepForm';

export interface CheckOutDialogProps {
  /** ACTIVE. */
  tenancy: TenancyDetail;
  /** It has ended; says what. */
  onDone: (message: string) => void;
  /** It had ended already, or nobody can tell. Read it again. */
  onConflict: (message: string) => void;
  onBack: () => void;
}

/** Ends a tenancy, and says what the room is then (AC-16). Goes inside an AdminDialog. */
export function CheckOutDialog({ tenancy, onDone, onConflict, onBack }: CheckOutDialogProps) {
  const { id, roomNumber, resident, startDate } = tenancy;
  const path = `/api/admin/tenancies/${id}` as const;
  // The day in Bangkok when this was opened; the page may have been open since yesterday. Whether
  // a day is too late the API decides, by its own clock.
  const [today] = useState(() => bangkokDayOf(new Date()));
  const latest = today > startDate ? today : startDate;

  const form = useApiForm({
    schema: z.object({
      endDate: checkOutRequestSchema.shape.endDate.refine((day) => day >= startDate, {
        error: `วันย้ายออกต้องไม่ก่อนวันเริ่มสัญญา (${formatThaiDate(startDate)})`,
      }),
      roomStatus: checkOutRequestSchema.shape.roomStatus,
    }),
    send: async (body) => {
      const moved = await moveOnce({
        send: () => apiRequest('POST', `${path}/check-out`, { body, schema: tenancyDetailSchema }),
        read: () => apiRequest('GET', path, { schema: tenancyDetailSchema }),
        from: 'ACTIVE',
        to: 'ENDED',
      });
      if ('conflict' in moved) onConflict(moved.conflict);
      else {
        const status = ROOM_STATUS_LABEL_TH[body.roomStatus];
        onDone(`เช็กเอาต์ห้อง ${roomNumber} แล้ว ห้องเป็น “${status}”`);
      }
    },
  });

  return (
    <StepForm form={form} title={`เช็กเอาต์ห้อง ${roomNumber}`} submitLabel="เช็กเอาต์" onBack={onBack}>
      <div className="space-y-2 text-ink">
        <p className="font-semibold break-words">{resident.fullName}</p>
        <p>สัญญาจะสิ้นสุดทันทีและย้อนกลับไม่ได้ ผู้อาศัยยังเข้าสู่ระบบได้ แต่จะเปิดหน้าผู้อาศัยไม่ได้อีก</p>
      </div>
      <TextField
        name="endDate"
        label="วันที่ย้ายออก"
        type="date"
        min={startDate}
        max={latest}
        defaultValue={latest}
        error={form.errors.endDate}
      />
      <RadioField
        name="roomStatus"
        legend="ห้องหลังย้ายออก"
        options={[
          {
            value: 'AVAILABLE',
            label: ROOM_STATUS_LABEL_TH.AVAILABLE,
            hint: 'เปิดให้จองบนเว็บทันที',
          },
          {
            value: 'MAINTENANCE',
            label: ROOM_STATUS_LABEL_TH.MAINTENANCE,
            hint: 'ยังไม่ให้จอง จนกว่าจะเปิดเองที่หน้าห้อง',
          },
        ]}
        error={form.errors.roomStatus}
      />
    </StepForm>
  );
}
