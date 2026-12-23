'use client';

import { type VisitSlot, visitSlotsSchema } from '@tew-resident/shared/schemas/visit-slots';
import {
  type AdminVisitDetail,
  rescheduleRequestSchema,
} from '@tew-resident/shared/schemas/visits';
import { bangkokDayOf } from '@tew-resident/shared/visit-slots';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';

import { useApiForm } from '@/components/forms/use-api-form';
import { Button } from '@/components/ui/button';
import { DateChips } from '@/components/visits/DateChips';
import { SlotPicker } from '@/components/visits/SlotPicker';
import { apiRequest } from '@/lib/api/client';
import { ApiError, toApiError } from '@/lib/api/error';
import { isFree, slotDay, slotDays, slotWhen } from '@/lib/visit-options';

import { AdminDialogTitle } from './AdminDialog';
import { NoItem } from './ItemDialogParts';
import { StepForm } from './StepForm';

const TITLE = 'เลื่อนนัดดูห้อง';

const formSchema = z.object({ slotStartsAt: rescheduleRequestSchema.shape.slotStartsAt });

export interface RescheduleDialogProps {
  visit: Pick<AdminVisitDetail, 'startsAt' | 'status'>;
  /** Moves it to the slot that starts then. An ApiError that it throws is shown here. */
  onMove: (startsAt: string) => Promise<void>;
  onBack: () => void;
}

/** Moves a viewing to another slot that is free (AC-54, AC-56). Goes inside an AdminDialog. */
export function RescheduleDialog({ visit, onMove, onBack }: RescheduleDialogProps) {
  const [slots, setSlots] = useState<readonly VisitSlot[] | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  /** Keeps the slots there were when it does not work. */
  const readSlots = useCallback(
    () =>
      apiRequest('GET', '/api/public/visit-slots', { schema: visitSlotsSchema }).then(
        (now) => {
          setSlots(now.slots);
          setError(null);
        },
        (failure: unknown) => setError(toApiError(failure)),
      ),
    [],
  );
  useEffect(() => {
    void readSlots();
  }, [readSlots]);

  if (slots === null) {
    return (
      <NoItem
        title={TITLE}
        error={error}
        onRetry={() => {
          setError(null);
          void readSlots();
        }}
      />
    );
  }
  const others = slots.filter(({ startsAt }) => startsAt !== visit.startsAt);
  if (!others.some(isFree)) {
    return (
      <div className="space-y-4 text-ink">
        <AdminDialogTitle>{TITLE}</AdminDialogTitle>
        <p className="font-semibold">ตอนนี้ไม่มีรอบว่างให้เลื่อนไป</p>
        <p>รอบทั้งหมดเต็มแล้ว หรือหอพักปิดรับนัดอยู่ นัดเดิมยังอยู่เหมือนเดิม</p>
        <Button type="button" variant="secondary" onClick={onBack}>
          กลับ
        </Button>
      </div>
    );
  }
  return (
    <RescheduleForm
      visit={visit}
      slots={others}
      onBack={onBack}
      onMove={async (startsAt) => {
        try {
          await onMove(startsAt);
        } catch (failure) {
          if (failure instanceof ApiError && failure.code === 'SLOT_FULL') await readSlots();
          throw failure;
        }
      }}
    />
  );
}

function RescheduleForm({
  visit,
  slots,
  onMove,
  onBack,
}: RescheduleDialogProps & { slots: readonly VisitSlot[] }) {
  const [chosenDay, setChosenDay] = useState<string>();
  const [chosenSlot, setChosenSlot] = useState<string | null>(null);
  const form = useApiForm({
    schema: formSchema,
    send: ({ slotStartsAt }) => onMove(slotStartsAt),
  });
  const days = slotDays(slots);
  const open = days.filter((each) => !each.isFull);
  const day =
    days.find((each) => each.day === chosenDay) ??
    open.find((each) => each.day === slotDay(visit.startsAt)) ??
    open[0];
  // Only what is still free counts: somebody else can have taken it.
  const slot = slots.find((each) => each.startsAt === chosenSlot && isFree(each));
  return (
    <StepForm form={form} title={TITLE} submitLabel="เลื่อนนัด" onBack={onBack}>
      <div className="space-y-2 text-ink">
        <p>
          ตอนนี้นัดไว้ <span className="font-semibold">{slotWhen(visit.startsAt)}</span>
        </p>
        <p>
          ผู้นัดจะได้รับอีเมลแจ้งเวลาใหม่
          {visit.status === 'REQUESTED' ? ' และนัดจะถือว่ายืนยันแล้ว' : null}
        </p>
      </div>
      <DateChips
        label="วันที่จะเลื่อนไป"
        days={days}
        today={bangkokDayOf(new Date())}
        value={day?.day}
        onChange={setChosenDay}
      />
      {day ? (
        <SlotPicker
          day={day.day}
          slots={day.slots}
          value={slot?.startsAt ?? null}
          onChange={(startsAt) => {
            setChosenDay(day.day);
            setChosenSlot(startsAt);
          }}
          error={form.errors.slotStartsAt}
        />
      ) : null}
    </StepForm>
  );
}
