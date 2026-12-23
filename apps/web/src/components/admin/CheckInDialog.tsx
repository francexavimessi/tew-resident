'use client';

import { SET_PASSWORD_HOURS } from '@tew-resident/shared/booking-rules';
import { formatBaht } from '@tew-resident/shared/money';
import {
  type AdminBookingDetail,
  adminBookingDetailSchema,
  type CheckedInResult,
  checkedInSchema,
} from '@tew-resident/shared/schemas/admin-bookings';
import { checkInRequestSchema } from '@tew-resident/shared/schemas/booking';
import { z } from 'zod';

import { useApiForm } from '@/components/forms/use-api-form';
import { TextField } from '@/components/ui/field';
import { TipBox } from '@/components/ui/TipBox';
import { apiRequest } from '@/lib/api/client';
import { conflictOf } from '@/lib/api/move-once';
import { sendOnce } from '@/lib/api/send-once';

import { StepForm } from './StepForm';

const { startDate, startWaterReading, startElectricReading } = checkInRequestSchema.shape;

/** As people read it off the meter: "3,456". Nothing typed is no reading, never 0. */
const typedNumber = z
  .string()
  .transform((typed) => typed.replace(/[\s,]/g, ''))
  .transform((digits) => (digits === '' ? Number.NaN : Number(digits)));

const checkInFormSchema = z.object({
  startDate,
  startWaterReading: typedNumber.pipe(startWaterReading),
  startElectricReading: typedNumber.pipe(startElectricReading),
});

const CHANGED = 'การจองนี้เปลี่ยนสถานะไปแล้วระหว่างนี้ กรุณาดูข้อมูลล่าสุด';

export interface CheckInDialogProps {
  /** APPROVED. */
  booking: AdminBookingDetail;
  /** With what the API says about the account; null when that answer was lost on the way. */
  onCheckedIn: (account: CheckedInResult['account'] | null) => void;
  /** The booking is not APPROVED any more, or nobody can tell. Read it again. */
  onConflict: (message: string) => void;
  onBack: () => void;
}

/** Moves the booker in: a tenancy, an account and an email (AC-15). Goes inside an AdminDialog. */
export function CheckInDialog({ booking, onCheckedIn, onConflict, onBack }: CheckInDialogProps) {
  const { id, roomNumber, contact } = booking;
  const path = `/api/admin/bookings/${id}` as const;

  const form = useApiForm({
    schema: checkInFormSchema,
    send: async (body) => {
      type Outcome = { account: CheckedInResult['account'] | null } | { conflict: string };
      let outcome: Outcome;
      try {
        outcome = await sendOnce<Outcome>(
          () => apiRequest('POST', `${path}/check-in`, { body, schema: checkedInSchema }),
          async () => {
            const { status } = await apiRequest('GET', path, { schema: adminBookingDetailSchema });
            if (status === 'APPROVED') return undefined;
            return status === 'CHECKED_IN' ? { account: null } : { conflict: CHANGED };
          },
        );
      } catch (error) {
        const conflict = conflictOf(error);
        if (conflict === null) throw error;
        outcome = { conflict };
      }
      if ('conflict' in outcome) onConflict(outcome.conflict);
      else onCheckedIn(outcome.account);
    },
  });

  return (
    <StepForm form={form} title={`เช็กอินห้อง ${roomNumber}`} submitLabel="เช็กอิน" onBack={onBack}>
      <p className="text-sm break-words text-ink">
        {contact.name} · ค่าเช่า {formatBaht(booking.rentSatang)}/เดือน · เงินประกัน{' '}
        {formatBaht(booking.depositSatang)}
      </p>
      <TextField
        name="startDate"
        label="วันเริ่มสัญญา"
        type="date"
        defaultValue={booking.moveInDate}
        error={form.errors.startDate}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="startWaterReading"
          label="เลขมิเตอร์น้ำเริ่มต้น"
          inputMode="numeric"
          autoComplete="off"
          error={form.errors.startWaterReading}
        />
        <TextField
          name="startElectricReading"
          label="เลขมิเตอร์ไฟเริ่มต้น"
          inputMode="numeric"
          autoComplete="off"
          error={form.errors.startElectricReading}
        />
      </div>
      <TipBox title="ตรวจอีเมลก่อนเช็กอิน">
        <p className="break-words">
          ระบบจะส่งลิงก์ตั้งรหัสผ่านไปที่ <strong>{contact.email}</strong> ใช้ได้ {SET_PASSWORD_HOURS} ชั่วโมง
          ใครเปิดอีเมลนี้ได้จะเข้าบัญชีผู้อาศัยได้
        </p>
        {booking.emailVerifiedAt === null ? (
          <p className="mt-1 font-semibold">ผู้จองยังไม่เคยยืนยันอีเมลนี้ กรุณาตรวจตัวสะกดกับผู้จองก่อน</p>
        ) : null}
      </TipBox>
    </StepForm>
  );
}
