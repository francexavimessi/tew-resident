'use client';

import { formatThaiDateTime } from '@tew-resident/shared/dates';
import {
  type AdminVisitDetail,
  adminVisitDetailSchema,
  type ScheduleIssue,
} from '@tew-resident/shared/schemas/visits';
import { TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { type Fact, ItemFacts } from '@/components/booker/ItemFacts';
import { ItemStatusBadge } from '@/components/booker/ItemStatusBadge';
import { RoomStatusBadge } from '@/components/room/RoomStatusBadge';
import { Button, buttonVariants } from '@/components/ui/button';
import { TipBox } from '@/components/ui/TipBox';
import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';
import { CHANGED, changeOnce } from '@/lib/api/move-once';
import { fullDay, shortDate, slotDay, slotSpan, slotTime, slotWhen } from '@/lib/visit-options';

import { AdminDialogTitle } from './AdminDialog';
import {
  type Block,
  BlockContactDialog,
  type BlockTarget,
  UnblockContactDialog,
} from './BlockContactDialog';
import { BookFromVisitDialog, visitedRoomStatus } from './BookFromVisitDialog';
import { byAdmin, ContactPhone, EmailAlert, emailState, ItemEnding } from './contact-parts';
import { ContactHistoryCard } from './ContactHistoryCard';
import { ConfirmAction, DialogActions, DialogSection, NoItem } from './ItemDialogParts';
import { ReasonDialog } from './ReasonDialog';
import { RescheduleDialog } from './RescheduleDialog';
import { NO_NOTICE, type Notice, ResultBar } from './ResultBar';
import { useItem } from './use-item';
import { type VisitOutcome, VisitOutcomeButtons } from './VisitOutcomeButtons';

/** Why a viewing no longer fits the schedule. */
export const SCHEDULE_ISSUE_TH: Readonly<Record<ScheduleIssue, string>> = {
  VISITS_OFF: 'ตอนนี้หอพักปิดรับนัดอยู่',
  CLOSED_DAY: 'ตรงกับวันหยุดของหอพัก',
  OUTSIDE_HOURS: 'อยู่นอกเวลารับนัด',
  OVER_CAPACITY: 'มีนัดเวลานี้เกินจำนวนที่รับได้',
};

const OUTCOMES = {
  ATTENDED: {
    action: 'attended',
    title: 'ผู้นัดมาดูห้องแล้ว',
    confirm: 'บันทึกว่ามาแล้ว',
    after: 'หลังบันทึกแล้ว จะจองห้องให้ผู้นัดต่อได้ทันที',
    done: 'บันทึกว่ามาแล้ว ถ้าลูกค้าต้องการห้อง กด “จองให้เลย”',
  },
  NO_SHOW: {
    action: 'no-show',
    title: 'ผู้นัดไม่มาตามนัด',
    confirm: 'บันทึกว่าไม่มา',
    after: 'จะนับในประวัติของอีเมลและเบอร์นี้',
    done: 'บันทึกว่าไม่มาแล้ว',
  },
} as const;

type Step =
  | { name: 'detail' | 'confirm' | 'reschedule' | 'cancel' | 'book' }
  | { name: 'outcome'; outcome: VisitOutcome }
  | { name: 'block'; target: BlockTarget }
  | { name: 'unblock'; block: Block };
const DETAIL: Step = { name: 'detail' };

export interface VisitDetailSheetProps {
  id: string;
  /** It is done and there is nothing more to see here: close, and say what was done. */
  onDone: (message: string) => void;
  /** The agenda is out of date. */
  onChanged: () => void;
}

/** One viewing, and all that an admin does with it (AC-53, AC-56). Inside an AdminDialog. */
export function VisitDetailSheet({ id, onDone, onChanged }: VisitDetailSheetProps) {
  const path = `/api/admin/visits/${id}` as const;
  const {
    item: visit,
    error,
    reload,
  } = useItem(path, adminVisitDetailSchema, 'ไม่พบนัดนี้ อาจเป็นลิงก์เก่า');
  const [step, setStep] = useState<Step>(DETAIL);
  const [notice, setNotice] = useState<Notice>(NO_NOTICE);

  const back = () => setStep(DETAIL);
  /** Back to the viewing as it is now. */
  function readAgain(next: Notice) {
    setNotice(next);
    setStep(DETAIL);
    reload();
  }
  function onConflict(message: string) {
    readAgain({ message, isProblem: true });
    onChanged();
  }

  if (!visit) {
    return (
      <NoItem title="นัดดูห้อง" error={error} onRetry={reload}>
        <ResultBar {...notice} onDismiss={() => setNotice(NO_NOTICE)} />
      </NoItem>
    );
  }
  const { contact, status, hasStarted, scheduleIssue } = visit;
  const when = slotWhen(visit.startsAt);
  const isOpen = status === 'REQUESTED' || status === 'CONFIRMED';

  /** A move keeps the status, so the start counts as well. */
  const isAsShown = (now: AdminVisitDetail) =>
    now.status === status && now.startsAt === visit.startsAt;

  async function change(
    action: string,
    isDone: (now: AdminVisitDetail) => boolean,
    onSuccess: () => void,
    body?: object,
  ) {
    const read = () => apiRequest('GET', path, { schema: adminVisitDetailSchema });
    const changed = await changeOnce({
      send: async () => {
        // The API would move or cancel a viewing that another admin has just moved.
        if (!isAsShown(await read())) throw new ApiError(409, 'INVALID_TRANSITION', CHANGED);
        return apiRequest('POST', `${path}/${action}`, { body, schema: adminVisitDetailSchema });
      },
      read,
      isBefore: isAsShown,
      isDone,
    });
    if ('conflict' in changed) onConflict(changed.conflict);
    else onSuccess();
  }

  switch (step.name) {
    case 'confirm':
      return (
        <ConfirmAction
          title="ยืนยันนัดดูห้อง"
          confirmLabel="ยืนยันนัดนี้"
          closeLabel="กลับ"
          onClose={back}
          onConfirm={() =>
            change(
              'confirm',
              (now) => now.status === 'CONFIRMED' && now.startsAt === visit.startsAt,
              () => onDone(`ยืนยันนัด${when} แล้ว ระบบจะส่งอีเมลแจ้งผู้นัด`),
            )
          }
        >
          <p className="break-words">
            {when} · {contact.name}
          </p>
          <p>ผู้นัดจะได้รับอีเมลแจ้ง การนัดไม่กันห้องไว้</p>
        </ConfirmAction>
      );
    case 'reschedule':
      return (
        <RescheduleDialog
          visit={visit}
          onBack={back}
          onMove={(startsAt) =>
            change(
              'reschedule',
              (now) => now.status === 'CONFIRMED' && now.startsAt === startsAt,
              () => onDone(`เลื่อนนัดไป${slotWhen(startsAt)} แล้ว ระบบจะส่งอีเมลแจ้งผู้นัด`),
              { slotStartsAt: startsAt },
            )
          }
        />
      );
    case 'cancel':
      return (
        <ReasonDialog
          title="ยกเลิกนัดดูห้อง"
          submitLabel="ยืนยันการยกเลิก"
          hint="ผู้นัดจะเห็นเหตุผลนี้ในอีเมล"
          onBack={back}
          onSubmit={(reason) =>
            change(
              'cancel',
              (now) => now.status === 'CANCELLED' && now.cancelledBy === 'ADMIN',
              () => onDone(`ยกเลิกนัด${when} แล้ว ระบบจะส่งอีเมลแจ้งผู้นัด`),
              { reason },
            )
          }
        >
          <p className="break-words">
            {when} · {contact.name}
          </p>
          <p>เวลานี้จะเปิดให้คนอื่นนัดได้ ถ้าแค่เปลี่ยนเวลา ให้เลื่อนนัดแทน</p>
        </ReasonDialog>
      );
    case 'outcome': {
      const { action, title, confirm, after, done } = OUTCOMES[step.outcome];
      return (
        <ConfirmAction
          title={title}
          confirmLabel={confirm}
          closeLabel="กลับ"
          onClose={back}
          onConfirm={() =>
            change(
              action,
              (now) => now.status === step.outcome,
              () => {
                readAgain({ message: done });
                onChanged();
              },
            )
          }
        >
          <p className="break-words">
            {when} · {contact.name}
          </p>
          <p>บันทึกแล้วแก้ไขไม่ได้ {after}</p>
        </ConfirmAction>
      );
    }
    case 'book':
      return <BookFromVisitDialog visit={visit} onConflict={onConflict} onBack={back} />;
    case 'block':
    case 'unblock': {
      const outcome = {
        onBack: back,
        onConflict,
        onDone: (message: string) => readAgain({ message }),
      };
      return step.name === 'block' ? (
        <BlockContactDialog contact={step.target} {...outcome} />
      ) : (
        <UnblockContactDialog block={step.block} {...outcome} />
      );
    }
    case 'detail':
  }

  return (
    <div className="space-y-4">
      <AdminDialogTitle>{`นัดดูห้อง ${shortDate(slotDay(visit.startsAt))} ${slotTime(visit.startsAt)} น.`}</AdminDialogTitle>
      <div className="-mt-3 space-y-1">
        <ItemStatusBadge status={status} />
      </div>
      <ResultBar {...notice} onDismiss={() => setNotice(NO_NOTICE)} />
      {scheduleIssue ? (
        <TipBox icon={TriangleAlert} title={SCHEDULE_ISSUE_TH[scheduleIssue]}>
          <p>นัดยังอยู่เหมือนเดิม ถ้าไม่สะดวก ให้เลื่อนหรือยกเลิกนัด</p>
        </TipBox>
      ) : null}
      <EmailAlert email={visit.bookerEmail} phone={contact.phone} who="ผู้นัด" />
      <ItemFacts facts={factsOf(visit)} />
      <ItemEnding who="ผู้นัด" {...visit} reason={visit.cancelReason} />
      <Rooms rooms={visit.rooms} />
      <ContactHistoryCard
        contact={contact}
        standing={visit.standing}
        note={status === 'NO_SHOW' ? 'นับรวมนัดนี้ด้วย' : undefined}
        onBlock={(target) => setStep({ name: 'block', target })}
        onUnblock={(block) => setStep({ name: 'unblock', block })}
      />
      {isOpen && !hasStarted ? (
        <p className="text-sm text-ink-muted">เมื่อถึงเวลานัด จะบันทึกได้ว่ามาแล้วหรือไม่มา</p>
      ) : null}
      {isOpen ? (
        <DialogActions>
          {status === 'REQUESTED' && !hasStarted ? (
            <Button type="button" onClick={() => setStep({ name: 'confirm' })}>
              ยืนยันนัด
            </Button>
          ) : null}
          {hasStarted ? (
            <div className="flex min-w-full gap-2 *:flex-1 sm:contents">
              <VisitOutcomeButtons
                visit={visit}
                onChoose={(outcome) => setStep({ name: 'outcome', outcome })}
              />
            </div>
          ) : null}
          <Button type="button" variant="secondary" onClick={() => setStep({ name: 'reschedule' })}>
            เลื่อนนัด
          </Button>
          <Button type="button" variant="secondary" onClick={() => setStep({ name: 'cancel' })}>
            ยกเลิกนัด
          </Button>
        </DialogActions>
      ) : null}
      {status === 'ATTENDED' ? (
        <DialogActions>
          {visit.bookingId ? (
            <Link
              href={`/admin/bookings?id=${visit.bookingId}`}
              prefetch={false}
              className={buttonVariants()}
            >
              ดูการจอง
            </Link>
          ) : null}
          <Button
            type="button"
            variant={visit.bookingId ? 'secondary' : 'primary'}
            onClick={() => setStep({ name: 'book' })}
          >
            {visit.bookingId ? 'จองให้อีกครั้ง' : 'จองให้เลย'}
          </Button>
        </DialogActions>
      ) : null}
    </div>
  );
}

function Rooms({ rooms }: Pick<AdminVisitDetail, 'rooms'>) {
  return (
    <DialogSection title="ห้องในนัด">
      <ul role="list" aria-label="ห้องในนัด" className="space-y-1 text-sm text-ink">
        {rooms.map((room) => (
          <li key={room.id} className="flex items-center justify-between gap-3">
            <span className="min-w-0 break-words">
              <span className="font-semibold">ห้อง {room.number}</span> · {room.roomTypeName}
            </span>
            {room.status === null ? (
              <span className="shrink-0 text-ink-muted">{visitedRoomStatus(room)}</span>
            ) : (
              <RoomStatusBadge status={room.status} />
            )}
          </li>
        ))}
      </ul>
    </DialogSection>
  );
}

function factsOf(visit: AdminVisitDetail): Fact[] {
  const { contact, rescheduledFrom, decidedAt, outcomeMarkedAt, bookerEmail, note } = visit;
  const facts: (Fact | null)[] = [
    [
      'เวลานัด',
      <span key="when" className="font-semibold">
        {fullDay(slotDay(visit.startsAt))}{' '}
        <span className="whitespace-nowrap">{slotSpan(visit)}</span>
      </span>,
    ],
    rescheduledFrom ? ['เลื่อนมาจาก', formatThaiDateTime(rescheduledFrom)] : null,
    ['ผู้นัด', contact.name],
    ['เบอร์โทร', <ContactPhone key="phone" phone={contact.phone} />],
    ['อีเมล', contact.email],
    note
      ? [
          'ข้อความจากผู้นัด',
          <span key="note" className="whitespace-pre-line">
            {note}
          </span>,
        ]
      : null,
    ['ส่งคำขอเมื่อ', formatThaiDateTime(visit.createdAt)],
    decidedAt
      ? [
          rescheduledFrom ? 'เลื่อนหรือยืนยันเมื่อ' : 'ยืนยันเมื่อ',
          `${formatThaiDateTime(decidedAt)}${byAdmin(visit.decidedBy)}`,
        ]
      : null,
    outcomeMarkedAt
      ? ['บันทึกผลเมื่อ', `${formatThaiDateTime(outcomeMarkedAt)}${byAdmin(visit.outcomeMarkedBy)}`]
      : null,
    bookerEmail ? ['อีเมลเรื่องนัดล่าสุด', emailState(bookerEmail, 'ผู้นัด')] : null,
  ];
  return facts.filter((fact) => fact !== null);
}
