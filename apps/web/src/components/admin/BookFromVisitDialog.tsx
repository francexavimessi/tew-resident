'use client';

import { ROOM_STATUS_LABEL_TH } from '@tew-resident/shared/room-status';
import { adminBookingDetailSchema } from '@tew-resident/shared/schemas/admin-bookings';
import {
  type AdminVisitDetail,
  adminVisitDetailSchema,
  bookFromVisitSchema,
} from '@tew-resident/shared/schemas/visits';
import { useState } from 'react';
import { z } from 'zod';

import { useApiForm } from '@/components/forms/use-api-form';
import { Button } from '@/components/ui/button';
import { RadioField, TextField } from '@/components/ui/field';
import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { conflictOf } from '@/lib/api/move-once';
import { sendOnce } from '@/lib/api/send-once';
import { moveInRange } from '@/lib/move-in';
import { goTo } from '@/lib/navigate';

import { AdminDialogTitle, UNSAVED, useCloseGuard } from './AdminDialog';
import { ConfirmAction } from './ItemDialogParts';
import { StepForm } from './StepForm';

const TITLE = 'จองให้เลย';

type VisitedRoom = AdminVisitDetail['rooms'][number];

const formSchema = z.object({
  roomId: z.string({ error: 'กรุณาเลือกห้อง' }).pipe(bookFromVisitSchema.shape.roomId),
  moveInDate: bookFromVisitSchema.shape.moveInDate,
});
type Typed = z.output<typeof formSchema>;

/** Null: archived since. */
export const visitedRoomStatus = ({ status }: VisitedRoom): string =>
  status === null ? 'เก็บห้องแล้ว' : ROOM_STATUS_LABEL_TH[status];

const isFree = ({ status }: VisitedRoom) => status === 'AVAILABLE';

export interface BookFromVisitDialogProps {
  /** ATTENDED. */
  visit: AdminVisitDetail;
  /** There is a booking already, or nobody can tell. Read the viewing again. */
  onConflict: (message: string) => void;
  onBack: () => void;
}

/**
 * Turns a viewing that took place into a PENDING booking of one of its rooms, with the contact it
 * has, and opens it (AC-56). For a contact that is blocked the admin has to confirm it. Goes
 * inside an AdminDialog.
 */
export function BookFromVisitDialog({ visit, onConflict, onBack }: BookFromVisitDialogProps) {
  const path = `/api/admin/visits/${visit.id}` as const;
  const [rooms, setRooms] = useState<readonly VisitedRoom[]>(visit.rooms);
  /** What was chosen for a blocked contact: put back when the admin returns to the form. */
  const [typed, setTyped] = useState<Typed>();
  const [isAsking, setAsking] = useState(false);
  useCloseGuard(typed ? UNSAVED : null);
  const numberOf = (id: string) => visit.rooms.find((room) => room.id === id)?.number;

  const readVisit = () => apiRequest('GET', path, { schema: adminVisitDetailSchema });

  /** Without an answer: the booking that was made, a conflict, or undefined when there is none. */
  async function findBooking({ roomId, moveInDate }: Typed) {
    const { bookingId } = await readVisit();
    if (bookingId === null || bookingId === visit.bookingId) return undefined;
    const booking = await apiRequest('GET', `/api/admin/bookings/${bookingId}`, {
      schema: adminBookingDetailSchema,
    });
    return booking.roomNumber === numberOf(roomId) && booking.moveInDate === moveInDate
      ? booking
      : { conflict: `มีการจองห้อง ${booking.roomNumber} จากนัดนี้แล้ว กรุณาดูข้อมูลล่าสุด` };
  }

  /** Settles only when there is something left to do here. */
  async function book(chosen: Typed, confirmed: { confirmBlocked?: true } = {}) {
    let conflict: string | null;
    try {
      const made = await sendOnce<{ id: string } | { conflict: string }>(
        () =>
          apiRequest('POST', `${path}/book`, {
            body: { ...chosen, ...confirmed },
            schema: adminBookingDetailSchema,
          }),
        () => findBooking(chosen),
      );
      if ('id' in made) return await goTo(`/admin/bookings?id=${made.id}`);
      conflict = made.conflict;
    } catch (failure) {
      const code = failure instanceof ApiError ? failure.code : null;
      if (code === 'ROOM_NOT_AVAILABLE') {
        await readVisit().then(
          (now) => setRooms(now.rooms),
          () => undefined,
        );
      }
      // Nothing in this form can change that; it may be a booking from this very viewing.
      conflict =
        code === 'ACTIVE_BOOKING_EXISTS' ? (failure as ApiError).message : conflictOf(failure);
      if (conflict === null) throw failure;
    }
    onConflict(conflict);
  }

  if (isAsking && typed) {
    return (
      <ConfirmAction
        title="ผู้ติดต่อนี้ถูกบล็อกอยู่"
        confirmLabel="ยืนยันจองให้"
        closeLabel="กลับไปแก้ไข"
        onClose={() => setAsking(false)}
        onConfirm={() => book(typed, { confirmBlocked: true })}
      >
        <p className="break-words">
          อีเมล {visit.contact.email} หรือเบอร์ {visit.contact.phone} อยู่ในรายการบล็อก
        </p>
        <p>ต้องการจองห้อง {numberOf(typed.roomId)} ให้หรือไม่ การบล็อกจะยังอยู่เหมือนเดิม</p>
      </ConfirmAction>
    );
  }
  if (!rooms.some(isFree) && !typed) {
    return (
      <div className="space-y-4 text-ink">
        <AdminDialogTitle>{TITLE}</AdminDialogTitle>
        <p className="font-semibold">ตอนนี้ไม่มีห้องในนัดนี้ที่ว่าง</p>
        <p>ถ้าลูกค้าต้องการห้องอื่น ให้ใช้ “สร้างการจองแทน” ในหน้าการจอง</p>
        <Button type="button" variant="secondary" onClick={onBack}>
          กลับ
        </Button>
      </div>
    );
  }
  return (
    <BookFromVisitForm
      visit={visit}
      rooms={rooms}
      typed={typed}
      onBack={onBack}
      send={async (chosen) => {
        try {
          await book(chosen);
        } catch (failure) {
          if (!(failure instanceof ApiError) || failure.code !== 'CONTACT_BLOCKED') throw failure;
          setTyped(chosen);
          setAsking(true);
        }
      }}
    />
  );
}

function BookFromVisitForm({
  visit: { contact },
  rooms,
  typed,
  send,
  onBack,
}: {
  visit: AdminVisitDetail;
  rooms: readonly VisitedRoom[];
  typed: Typed | undefined;
  send: (chosen: Typed) => Promise<void>;
  onBack: () => void;
}) {
  const [moveIn] = useState(() => moveInRange());
  const form = useApiForm({ schema: formSchema, send });
  const free = rooms.filter(isFree);
  const chosen =
    free.find(({ id }) => id === typed?.roomId) ?? (free.length === 1 ? free[0] : null);
  return (
    <StepForm form={form} title={TITLE} submitLabel="จองให้เลย" onBack={onBack}>
      <div className="space-y-2 text-ink">
        <p className="break-words">
          จองให้ {contact.name} ด้วยอีเมล {contact.email} และเบอร์ {contact.phone}
        </p>
        <p>ห้องจะติดจองทันที สถานะรออนุมัติ และผู้นัดจะได้รับอีเมลพร้อมลิงก์จัดการการจอง</p>
      </div>
      <RadioField
        // Anew when a room was taken, so that it does not stay chosen.
        key={free.map(({ id }) => id).join()}
        name="roomId"
        legend="ห้องที่จะจอง"
        options={rooms.map((room) => ({
          value: room.id,
          label: `ห้อง ${room.number}`,
          hint: `${room.roomTypeName} · ${visitedRoomStatus(room)}`,
          isDisabled: !isFree(room),
        }))}
        defaultValue={chosen?.id}
        error={form.errors.roomId}
      />
      <TextField
        name="moveInDate"
        label="วันที่จะเข้าพัก"
        type="date"
        min={moveIn.first}
        max={moveIn.last}
        defaultValue={typed?.moveInDate}
        error={form.errors.moveInDate}
      />
    </StepForm>
  );
}
