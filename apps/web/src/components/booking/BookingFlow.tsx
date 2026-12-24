'use client';

import { formatBaht } from '@tew-resident/shared/money';
import type { Confirmation } from '@tew-resident/shared/schemas/verification';
import { SearchX } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { roomHref } from '@/components/floor-plan/PublicRoomLink';
import { RoomStatusBadge } from '@/components/room/RoomStatusBadge';
import { buttonVariants } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { FlowStep } from '@/components/verification/FlowStep';
import type { ElsewhereOutcome } from '@/components/verification/use-verification-status';
import { VerifyEmailStep } from '@/components/verification/VerifyEmailStep';
import type { PublicRoomCard } from '@/lib/api/public-types';
import type { DormContact } from '@/lib/contact';
import type { MoveInRange } from '@/lib/move-in';
import { usePendingRequest } from '@/lib/pending-request';

import { AlternativeRooms } from './AlternativeRooms';
import type { RoomToBook } from './booking-form';
import { BookingResult, type BookingResultProps, ConfirmedElsewhere } from './BookingResult';
import { GuestBookingForm } from './GuestBookingForm';

/** The room as the top of the page shows it. */
export type BookedRoom = RoomToBook & Pick<PublicRoomCard, 'typeName' | 'rentSatang' | 'status'>;

export interface BookingFlowProps {
  room: BookedRoom;
  isAvailable: boolean;
  requiresSlip: boolean;
  siteKey: string;
  moveIn: MoveInRange;
  contact: DormContact;
  /** Above the form: what moving in costs. */
  summary: ReactNode;
  /** In place of the form when the room is not free. */
  unavailable: ReactNode;
}

type Result =
  | { kind: 'confirmed'; confirmation: Confirmation }
  | { kind: 'elsewhere'; outcome: ElsewhereOutcome }
  /** Before the email was asked for. */
  | { kind: 'taken'; free: PublicRoomCard[] };

/**
 * Booking without an account (AC-9): form → code from the email → result, on one page. A reload, or
 * a phone that closed the page while the email was read, comes back to the same step
 * (lib/pending-request.ts), also when the room is no longer free: it may be held for this request.
 */
export function BookingFlow({ room, ...props }: BookingFlowProps) {
  // Chosen on this page after `room` was taken.
  const [other, setOther] = useState<BookedRoom | null>(null);
  const { number, typeName, rentSatang, status } = other ?? room;
  return (
    <>
      <h1 className="text-2xl font-semibold text-ink">{`จองห้อง ${number}`}</h1>
      <p className="mt-1 mb-4 flex flex-wrap items-center gap-2 text-ink-muted">
        {typeName} · {formatBaht(rentSatang)}/เดือน
        <RoomStatusBadge status={status} />
      </p>
      <Steps
        {...props}
        room={room}
        onChoose={setOther}
        onAnswer={(outcome) => {
          // `room` is read again from the server; nobody reads the other one.
          if (outcome === 'BOOKING_CREATED' || outcome === 'ROOM_NOT_AVAILABLE') {
            setOther((shown) => shown && { ...shown, status: 'RESERVED' });
          }
        }}
      />
      <Link href={roomHref(number)} className={`${buttonVariants({ variant: 'ghost' })} mt-4`}>
        {`กลับไปที่ห้อง ${number}`}
      </Link>
    </>
  );
}

function Steps({
  room,
  isAvailable,
  summary,
  unavailable,
  onChoose,
  onAnswer,
  ...shared
}: BookingFlowProps & Pick<BookingResultProps, 'onChoose' | 'onAnswer'>) {
  const router = useRouter();
  const [pending, setPending] = usePendingRequest('booking', room.number);
  const [result, setResult] = useState<Result | null>(null);
  const { contact, requiresSlip, moveIn } = shared;

  function finish(next: Result) {
    setResult(next);
    setPending(null);
    // The status above the form comes from the server, and has just changed.
    router.refresh();
  }

  if (result) {
    return (
      <div className="rounded-2xl bg-surface p-5">
        {result.kind === 'confirmed' ? (
          <BookingResult
            confirmation={result.confirmation}
            room={room}
            requiresSlip={requiresSlip}
            moveIn={moveIn}
            contact={contact}
            onChoose={onChoose}
            onAnswer={onAnswer}
          />
        ) : null}
        {result.kind === 'elsewhere' ? (
          <ConfirmedElsewhere outcome={result.outcome} room={room} contact={contact} />
        ) : null}
        {result.kind === 'taken' ? (
          <Notice icon={SearchX} title="ห้องนี้เพิ่งถูกจอง" isResult>
            <p>
              {result.free.length > 0
                ? 'เลือกห้องอื่นที่ยังว่างได้เลย ข้อมูลที่กรอกไว้จะตามไปด้วย'
                : 'ดูห้องอื่น หรือติดต่อหอพักเพื่อสอบถามห้องที่กำลังจะว่างได้'}
            </p>
            <AlternativeRooms rooms={result.free} />
            <ContactButtons {...contact} />
          </Notice>
        ) : null}
      </div>
    );
  }

  if (!isAvailable && !pending) return unavailable;
  return (
    <>
      {pending ? (
        <div className="rounded-2xl bg-surface p-5">
          <FlowStep number={2}>ห้องยังไม่ถูกกันไว้จนกว่าจะยืนยันอีเมล</FlowStep>
          <VerifyEmailStep
            purpose="booking"
            request={pending}
            onConfirmed={(confirmation) => finish({ kind: 'confirmed', confirmation })}
            onConfirmedElsewhere={(outcome) => finish({ kind: 'elsewhere', outcome })}
            onResent={({ verificationId, maskedEmail }) =>
              setPending({ ...pending, verificationId, maskedEmail, codeSentAt: Date.now() })
            }
            onRestart={() => setPending(null)}
            restartLabel="แก้ไขอีเมลหรือข้อมูล"
            contact={contact}
          />
        </div>
      ) : null}
      {isAvailable ? (
        // Only hidden during the second step: going back finds everything as it was, the slip too.
        <div hidden={pending !== null} className="space-y-4">
          {summary}
          <div className="rounded-2xl bg-surface p-5">
            <FlowStep number={1}>ไม่ต้องสมัครสมาชิก</FlowStep>
            <GuestBookingForm
              room={room}
              onRequested={setPending}
              onRoomTaken={(free) => finish({ kind: 'taken', free })}
              {...shared}
            />
          </div>
        </div>
      ) : null}
    </>
  );
}
