'use client';

import { formatThaiDateTime } from '@tew-resident/shared/dates';
import type { Confirmation } from '@tew-resident/shared/schemas/verification';
import {
  CalendarClock,
  CircleCheck,
  Clock,
  type LucideIcon,
  Paperclip,
  Pencil,
  SearchX,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';

import { MyBookingsLink } from '@/components/booker/MyBookingsLink';
import { readBookerItems } from '@/components/booker/read-items';
import { ContactButtons } from '@/components/contact/ContactButtons';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { BlockedNotice } from '@/components/verification/BlockedNotice';
import type { ElsewhereOutcome } from '@/components/verification/use-verification-status';
import { DirectVisitForm } from '@/components/visits/DirectVisitForm';
import { VisitResult } from '@/components/visits/VisitResult';
import type { PublicRoomCard } from '@/lib/api/public-types';
import { clearDraft } from '@/lib/booking-draft';
import type { DormContact } from '@/lib/contact';
import type { MoveInRange } from '@/lib/move-in';
import { waitText } from '@/lib/wait-text';

import { AlternativeRooms } from './AlternativeRooms';
import type { RoomToBook } from './booking-form';
import { DirectBookingForm } from './DirectBookingForm';

const sentTitle = (room: RoomToBook | null) =>
  room ? `ส่งคำขอจองห้อง ${room.number} แล้ว` : 'ส่งคำขอจองแล้ว';

/** "ถึง …" of the hold, once the booking has been read. Without it the text is as true. */
function useHoldEnd(bookingId: string | undefined): string | null {
  const [end, setEnd] = useState<string | null>(null);
  useEffect(() => {
    if (!bookingId) return;
    let isGone = false;
    readBookerItems().then(
      ({ bookings }) => {
        const found = bookings.find(({ id }) => id === bookingId)?.holdExpiresAt;
        if (found && !isGone) setEnd(found);
      },
      () => undefined,
    );
    return () => {
      isGone = true;
    };
  }, [bookingId]);
  return end;
}

function Created({ room, bookingId }: { room: RoomToBook | null; bookingId: string | undefined }) {
  const holdEnd = useHoldEnd(bookingId);
  return (
    <Notice icon={CircleCheck} title={sentTitle(room)} isResult>
      <p>
        ห้องถูกกันไว้ให้คุณแล้ว
        {holdEnd ? (
          <>
            {' '}
            ถึง <span className="font-semibold">{formatThaiDateTime(holdEnd)}</span>
          </>
        ) : null}
      </p>
      <ol className="list-decimal space-y-1 pl-5">
        <li>หอพักตรวจคำขอ แล้วแจ้งผลทางอีเมล{holdEnd ? 'ก่อนเวลานี้' : ''}</li>
        <li>ระหว่างรอ ดูบัญชีรับโอน แนบสลิป หรือยกเลิกได้ที่หน้า “การจองของฉัน”</li>
        <li>กลับมาดูทีหลังได้จากลิงก์ในอีเมล หรือหน้า “การจองของฉัน” ด้วยอีเมลเดิม</li>
      </ol>
      <MyBookingsLink />
    </Notice>
  );
}

export interface BookingResultProps {
  /** Of confirm, confirm-link or a direct booking: this browser has the session. */
  confirmation: Confirmation;
  /** What was asked for. Null at /verify, where only the link is known. */
  room: RoomToBook | null;
  requiresSlip: boolean;
  /** `features.visitsEnabled`, for /verify. */
  visitsEnabled?: boolean;
  moveIn: MoveInRange;
  contact: DormContact;
  /** Another room was chosen: from here on this is about that one. */
  onChoose?: (room: PublicRoomCard) => void;
  /** The answer to a booking that was sent from here. */
  onAnswer?: (outcome: Confirmation['outcome']) => void;
}

/**
 * What became of a booking once the email is proven, one screen per outcome. Where it can go on, it
 * does so here with the session, without a new code. The outcomes of viewings are in VisitResult.
 */
export function BookingResult(props: BookingResultProps) {
  const [latest, setLatest] = useState({ confirmation: props.confirmation, room: props.room });
  const [chosen, setChosen] = useState<RoomToBook | null>(null);
  const [isVisiting, setVisiting] = useState(false);
  const [visit, setVisit] = useState<Confirmation | null>(null);
  const { confirmation, room } = latest;
  const { outcome, message, retryAfter, alternatives = [] } = confirmation;
  const { contact } = props;

  // These three can still be booked here, with what was typed. Otherwise nothing is kept.
  const goesOn = ['ROOM_NOT_AVAILABLE', 'DEPOSIT_SLIP_REQUIRED', 'VALIDATION'].includes(outcome);
  const isOfVisit = ['VISIT_CREATED', 'ACTIVE_VISIT_EXISTS', 'SLOT_FULL'].includes(outcome);
  useEffect(() => {
    if (!goesOn && !isOfVisit) clearDraft();
  }, [goesOn, isOfVisit]);

  const direct = (target: RoomToBook, requiresSlip = props.requiresSlip) => (
    <DirectBookingForm
      key={target.number}
      room={target}
      requiresSlip={requiresSlip}
      moveIn={props.moveIn}
      contact={contact}
      onResult={(result) => {
        setChosen(null);
        setLatest({ confirmation: result, room: target });
        props.onAnswer?.(result.outcome);
      }}
    />
  );
  /** One refusal: `message` is the API's, in Thai. */
  const refused = (icon: LucideIcon, title: string, children: ReactNode, text = message) => (
    <Notice key={outcome} icon={icon} title={title} isResult>
      {text ? <p>{text}</p> : null}
      {children}
    </Notice>
  );

  if (chosen) {
    return (
      <Notice key={chosen.number} icon={Pencil} title={`จองห้อง ${chosen.number} แทน`} isResult>
        <p>อีเมลยืนยันแล้ว ไม่ต้องใช้รหัสอีก ตรวจข้อมูลแล้วกดจองได้เลย</p>
        {direct(chosen)}
      </Notice>
    );
  }
  if (visit) return <VisitResult confirmation={visit} contact={contact} />;
  if (isVisiting) {
    return (
      <Notice key="visit" icon={CalendarClock} title="นัดดูห้องอื่น" isResult>
        <p>อีเมลยืนยันแล้ว ไม่ต้องใช้รหัสอีก เลือกห้องและรอบ แล้วกดนัดดูห้อง</p>
        <DirectVisitForm contact={contact} onResult={setVisit} />
      </Notice>
    );
  }
  switch (outcome) {
    case 'BOOKING_CREATED':
      return <Created room={room} bookingId={confirmation.bookingId} />;
    case 'ROOM_NOT_AVAILABLE':
      return refused(
        SearchX,
        // The link does not say whether it was for a booking or a viewing: this fits both.
        room ? 'ห้องนี้เพิ่งถูกจอง' : 'ห้องที่เลือกไม่ว่างแล้ว',
        <>
          <p>
            {alternatives.length > 0
              ? 'เลือกจองห้องอื่นที่ยังว่างได้เลย ไม่ต้องยืนยันอีเมลใหม่'
              : 'ตอนนี้ไม่มีห้องว่างห้องอื่น ติดต่อหอพักเพื่อสอบถามห้องที่กำลังจะว่างได้'}
          </p>
          <AlternativeRooms
            rooms={alternatives}
            onChoose={(card) => {
              setChosen(card);
              props.onChoose?.(card);
            }}
          />
          {room === null && props.visitsEnabled ? (
            <Button type="button" variant="secondary" onClick={() => setVisiting(true)}>
              นัดดูห้องอื่น
            </Button>
          ) : null}
          {alternatives.length > 0 ? null : <ContactButtons {...contact} />}
        </>,
        room
          ? 'มีคนอื่นจองห้องนี้ก่อนที่คุณจะยืนยันอีเมล คำขอของคุณจึงยังไม่ได้จอง'
          : 'ยืนยันอีเมลแล้ว แต่มีคนอื่นได้ห้องไปก่อน คำขอของคุณจึงยังไม่ถึงหอพัก',
      );
    case 'DEPOSIT_SLIP_REQUIRED':
      return refused(
        Paperclip,
        'ต้องแนบสลิปมัดจำก่อน',
        room ? direct(room, true) : <AlternativeRooms rooms={[]} />,
      );
    case 'VALIDATION':
      return refused(Pencil, 'กรุณาแก้ไขข้อมูล', room ? direct(room) : <AlternativeRooms rooms={[]} />);
    case 'ACTIVE_BOOKING_EXISTS':
      return refused(
        Clock,
        'คุณมีการจองอยู่แล้ว',
        <>
          <p>จองได้ครั้งละ 1 ห้อง ถ้าต้องการเปลี่ยนห้อง ให้ยกเลิกการจองเดิมก่อน หรือติดต่อหอพัก</p>
          <MyBookingsLink />
          <ContactButtons {...contact} />
        </>,
      );
    case 'BOOKING_COOLDOWN':
      return refused(
        Clock,
        'ยังจองใหม่ไม่ได้ตอนนี้',
        <>
          {retryAfter ? <p>จองใหม่ได้ในอีกประมาณ {waitText(retryAfter)}</p> : null}
          <MyBookingsLink />
          <ContactButtons {...contact} />
        </>,
      );
    case 'CONTACT_BLOCKED':
      return <BlockedNotice contact={contact} />;
    case 'EMAIL_VERIFIED':
      return (
        <Notice icon={CircleCheck} title="ยืนยันอีเมลแล้ว" isResult>
          <MyBookingsLink />
        </Notice>
      );
    case 'VISIT_CREATED':
    case 'ACTIVE_VISIT_EXISTS':
    case 'SLOT_FULL':
      return <VisitResult confirmation={confirmation} contact={contact} />;
  }
}

export interface ConfirmedElsewhereProps {
  outcome: ElsewhereOutcome;
  room: RoomToBook;
  contact: DormContact;
}

/** The link was opened in another browser: that one has the session, so this one only tells. */
export function ConfirmedElsewhere({ outcome, room, contact }: ConfirmedElsewhereProps) {
  useEffect(clearDraft, []);
  if (outcome === 'BOOKING_CREATED') {
    return (
      <Notice icon={CircleCheck} title={sentTitle(room)} isResult>
        <p>ยืนยันอีเมลจากลิงก์แล้ว ห้องถูกกันไว้ให้คุณ หอพักจะตรวจคำขอและแจ้งผลทางอีเมล</p>
        <p>ดูสถานะ แนบสลิป หรือยกเลิกได้จากลิงก์ในอีเมล “ได้รับคำขอจอง” หรือใช้อีเมลเดิมที่หน้านี้</p>
        <MyBookingsLink />
      </Notice>
    );
  }
  if (outcome === 'ROOM_NOT_AVAILABLE') {
    return (
      <Notice icon={SearchX} title="ห้องนี้เพิ่งถูกจอง" isResult>
        <p>ยืนยันอีเมลแล้ว แต่มีคนอื่นจองห้องนี้ก่อน เลือกห้องอื่นต่อได้ในหน้าที่กดลิงก์ยืนยัน หรือเริ่มใหม่จากรายการห้องว่าง</p>
        <AlternativeRooms rooms={[]} />
      </Notice>
    );
  }
  return (
    <Notice icon={Clock} title="ยืนยันอีเมลแล้ว แต่ยังไม่ได้จอง" isResult>
      <p>ดูเหตุผลและทำต่อได้ในหน้าที่กดลิงก์ยืนยัน หรือติดต่อหอพัก</p>
      <ContactButtons {...contact} />
    </Notice>
  );
}
