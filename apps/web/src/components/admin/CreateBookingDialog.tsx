'use client';

import { formatBaht } from '@tew-resident/shared/money';
import {
  adminBookingDetailSchema,
  adminBookingsPageSchema,
} from '@tew-resident/shared/schemas/admin-bookings';
import {
  type AdminBookingRequest,
  adminBookingSchema,
  roomNumberSchema,
} from '@tew-resident/shared/schemas/booking';
import { type AdminFloorPlan, adminFloorPlanSchema } from '@tew-resident/shared/schemas/rooms';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';

import { FormError } from '@/components/forms/FormError';
import { useApiForm } from '@/components/forms/use-api-form';
import { LoadingState } from '@/components/states/LoadingState';
import { Button } from '@/components/ui/button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/field';
import { apiRequest } from '@/lib/api/client';
import { ApiError, toApiError } from '@/lib/api/error';
import { sendOnce } from '@/lib/api/send-once';
import { moveInRange } from '@/lib/move-in';

import { AdminDialogTitle, UNSAVED, useCloseGuard } from './AdminDialog';
import { ConfirmAction } from './ItemDialogParts';
import { StepForm } from './StepForm';

type Floor = AdminFloorPlan['floors'][number];

const TITLE = 'สร้างการจองแทนลูกค้า';

const createFormSchema = adminBookingSchema.omit({ confirmBlocked: true }).extend({
  roomNumber: z.string({ error: 'กรุณาเลือกห้อง' }).min(1, 'กรุณาเลือกห้อง').pipe(roomNumberSchema),
});
type Typed = z.output<typeof createFormSchema>;

const hasCode = (error: unknown, code: string) => error instanceof ApiError && error.code === code;

/** The floors with a free room, and only those rooms. */
async function readFreeRooms(): Promise<Floor[]> {
  const { floors } = await apiRequest('GET', '/api/admin/floor-plan', {
    schema: adminFloorPlanSchema,
  });
  return floors
    .map((floor) => ({
      ...floor,
      rooms: floor.rooms.filter(({ status }) => status === 'AVAILABLE'),
    }))
    .filter(({ rooms }) => rooms.length > 0);
}

const create = (body: AdminBookingRequest) =>
  sendOnce<{ roomNumber: string }>(
    () => apiRequest('POST', '/api/admin/bookings', { body, schema: adminBookingDetailSchema }),
    async () => {
      // The newest first. An email has one active booking at most, so one for this room is this one.
      const { items } = await apiRequest('GET', '/api/admin/bookings?pageSize=100', {
        schema: adminBookingsPageSchema,
      });
      return items.find(
        ({ status, source, roomNumber, contact }) =>
          (status === 'PENDING' || status === 'APPROVED') &&
          source === 'ADMIN' &&
          roomNumber === body.roomNumber &&
          contact.email === body.contactEmail,
      );
    },
  );

export interface CreateBookingDialogProps {
  /** With the number of the room. */
  onCreated: (roomNumber: string) => void;
}

/**
 * A booking for a customer who called or came by (AC-49). For a contact that is blocked the admin
 * has to confirm it. Goes inside an AdminDialog.
 */
export function CreateBookingDialog({ onCreated }: CreateBookingDialogProps) {
  const [floors, setFloors] = useState<Floor[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  /** What was typed for a blocked contact: put back when the admin returns to the form. */
  const [typed, setTyped] = useState<Typed>();
  const [isAsking, setAsking] = useState(false);
  useCloseGuard(typed ? UNSAVED : null);

  /** Keeps the rooms there were when it does not work. */
  const readRooms = useCallback(
    () =>
      readFreeRooms().then(
        (free) => {
          setFloors(free);
          setError(null);
        },
        (failure: unknown) => setError(toApiError(failure)),
      ),
    [],
  );
  useEffect(() => {
    void readRooms();
  }, [readRooms]);

  async function book(body: AdminBookingRequest) {
    try {
      const { roomNumber } = await create(body);
      onCreated(roomNumber);
    } catch (failure) {
      if (hasCode(failure, 'ROOM_NOT_AVAILABLE')) void readRooms();
      throw failure;
    }
  }

  if (isAsking && typed) {
    return (
      <ConfirmAction
        title="ผู้ติดต่อนี้ถูกบล็อกอยู่"
        confirmLabel="ยืนยันจองให้"
        closeLabel="กลับไปแก้ไข"
        onClose={() => setAsking(false)}
        onConfirm={() => book({ ...typed, confirmBlocked: true })}
      >
        <p className="break-words">
          อีเมล {typed.contactEmail} หรือเบอร์ {typed.contactPhone} อยู่ในรายการบล็อก
        </p>
        <p>ต้องการจองห้อง {typed.roomNumber} ให้หรือไม่ การบล็อกจะยังอยู่เหมือนเดิม</p>
      </ConfirmAction>
    );
  }
  if (floors === null) {
    return (
      <div className="space-y-4">
        <AdminDialogTitle>{TITLE}</AdminDialogTitle>
        {error ? (
          <>
            <FormError error={error} />
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setError(null);
                void readRooms();
              }}
            >
              ลองใหม่
            </Button>
          </>
        ) : (
          <LoadingState label="กำลังโหลดห้องว่าง" />
        )}
      </div>
    );
  }
  if (floors.length === 0 && !typed) {
    return (
      <div className="space-y-4">
        <AdminDialogTitle>{TITLE}</AdminDialogTitle>
        <p>ตอนนี้ไม่มีห้องว่างให้จอง</p>
      </div>
    );
  }
  return (
    <CreateBookingForm
      floors={floors}
      typed={typed}
      send={async (values) => {
        try {
          await book(values);
        } catch (failure) {
          if (!hasCode(failure, 'CONTACT_BLOCKED')) throw failure;
          setTyped(values);
          setAsking(true);
        }
      }}
    />
  );
}

function CreateBookingForm({
  floors,
  typed,
  send,
}: {
  floors: readonly Floor[];
  typed: Typed | undefined;
  send: (values: Typed) => Promise<void>;
}) {
  const [moveIn] = useState(() => moveInRange());
  const form = useApiForm({ schema: createFormSchema, send });
  const { errors } = form;
  const isFree = floors.some(({ rooms }) =>
    rooms.some((room) => room.number === typed?.roomNumber),
  );
  return (
    <StepForm form={form} title={TITLE} submitLabel="สร้างการจอง">
      <p className="text-sm text-ink">
        ห้องจะติดจองทันที และระบบจะส่งอีเมลพร้อมลิงก์จัดการการจองให้ลูกค้า ไม่ต้องยืนยันอีเมล
      </p>
      <SelectField
        name="roomNumber"
        label="ห้อง"
        defaultValue={isFree ? typed?.roomNumber : ''}
        error={errors.roomNumber}
      >
        <option value="">เลือกห้อง</option>
        {floors.map(({ id, label, rooms }) => (
          <optgroup key={id} label={label}>
            {rooms.map(({ number, typeName, rentSatang }) => (
              <option key={number} value={number}>
                {number} · {typeName} · {formatBaht(rentSatang)}
              </option>
            ))}
          </optgroup>
        ))}
      </SelectField>
      <TextField
        name="contactName"
        label="ชื่อ-นามสกุล"
        autoComplete="off"
        defaultValue={typed?.contactName}
        error={errors.contactName}
      />
      <TextField
        name="contactPhone"
        label="เบอร์โทรศัพท์"
        type="tel"
        inputMode="tel"
        autoComplete="off"
        defaultValue={typed?.contactPhone}
        error={errors.contactPhone}
      />
      <TextField
        name="contactEmail"
        label="อีเมล"
        inputMode="email"
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        hint="ต้องมี เพราะใช้แจ้งผลการจองและเปิดบัญชีเมื่อเช็กอิน"
        defaultValue={typed?.contactEmail}
        error={errors.contactEmail}
      />
      <TextField
        name="moveInDate"
        label="วันที่จะเข้าพัก"
        type="date"
        min={moveIn.first}
        max={moveIn.last}
        defaultValue={typed?.moveInDate}
        error={errors.moveInDate}
      />
      <TextAreaField
        name="adminNote"
        label="หมายเหตุ (ถ้ามี)"
        hint="เห็นเฉพาะแอดมิน"
        maxLength={1000}
        defaultValue={typed?.adminNote ?? undefined}
        error={errors.adminNote}
      />
    </StepForm>
  );
}
