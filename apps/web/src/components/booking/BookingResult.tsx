'use client';

import { formatThaiDateTime } from '@tew-resident/shared/dates';
import type { Confirmation } from '@tew-resident/shared/schemas/verification';
import {
  CircleCheck,
  Clock,
  type LucideIcon,
  MessageCircle,
  Paperclip,
  Pencil,
  SearchX,
} from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useEffect, useState } from 'react';

import { readBookerItems } from '@/components/booker/read-items';
import { ContactButtons } from '@/components/contact/ContactButtons';
import { buttonVariants } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import type { ElsewhereOutcome } from '@/components/verification/use-verification-status';
import { clearDraft } from '@/lib/booking-draft';
import type { DormContact } from '@/lib/contact';
import type { MoveInRange } from '@/lib/move-in';
import { waitText } from '@/lib/wait-text';

import { AlternativeRooms } from './AlternativeRooms';
import type { RoomToBook } from './booking-form';
import { DirectBookingForm } from './DirectBookingForm';

const MyBookingsLink = ({ children = 'ดูการจองของฉัน' }: { children?: ReactNode }) => (
  <Link href="/my/bookings" className={buttonVariants()}>
    {children}
  </Link>
);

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
  moveIn: MoveInRange;
  contact: DormContact;
}

/**
 * What became of a booking once the email is proven, one screen per outcome. Where it can go on, it
 * does so here with the session, without a new code. Outcomes of viewings have a plain screen (T30).
 */
export function BookingResult(props: BookingResultProps) {
  const [latest, setLatest] = useState({ confirmation: props.confirmation, room: props.room });
  const [chosen, setChosen] = useState<RoomToBook | null>(null);
  const { confirmation, room } = latest;
  const { outcome, message, retryAfter, alternatives = [] } = confirmation;
  const { contact } = props;

  // These three can still be booked here, with what was typed. Otherwise nothing is kept.
  const goesOn = ['ROOM_NOT_AVAILABLE', 'DEPOSIT_SLIP_REQUIRED', 'VALIDATION'].includes(outcome);
  useEffect(() => {
    if (!goesOn) clearDraft();
  }, [goesOn]);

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
  switch (outcome) {
    case 'BOOKING_CREATED':
      return <Created room={room} bookingId={confirmation.bookingId} />;
    case 'ROOM_NOT_AVAILABLE':
      return refused(
        SearchX,
        'ห้องนี้เพิ่งถูกจอง',
        <>
          <p>
            {alternatives.length > 0
              ? 'เลือกห้องอื่นที่ยังว่างได้เลย ไม่ต้องยืนยันอีเมลใหม่'
              : 'ตอนนี้ไม่มีห้องว่างห้องอื่น ติดต่อหอพักเพื่อสอบถามห้องที่กำลังจะว่างได้'}
          </p>
          <AlternativeRooms rooms={alternatives} onChoose={setChosen} />
          {alternatives.length > 0 ? null : <ContactButtons {...contact} />}
        </>,
        'มีคนอื่นจองห้องนี้ก่อนที่คุณจะยืนยันอีเมล คำขอของคุณจึงยังไม่ได้จอง',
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
      return refused(
        MessageCircle,
        'กรุณาติดต่อหอพัก',
        <ContactButtons {...contact} />,
        'หอพักจะช่วยดำเนินการเรื่องนี้ให้โดยตรง',
      );
    case 'VISIT_CREATED':
      return (
        <Notice icon={CircleCheck} title="ส่งคำขอนัดดูห้องแล้ว" isResult>
          <p>หอพักจะยืนยันนัดทางอีเมล ดูหรือยกเลิกนัดได้ที่หน้า “การจองของฉัน”</p>
          <MyBookingsLink>ดูนัดของฉัน</MyBookingsLink>
        </Notice>
      );
    case 'EMAIL_VERIFIED':
      return (
        <Notice icon={CircleCheck} title="ยืนยันอีเมลแล้ว" isResult>
          <MyBookingsLink />
        </Notice>
      );
    case 'ACTIVE_VISIT_EXISTS':
    case 'SLOT_FULL':
      return refused(
        Clock,
        'ยังไม่ได้นัดดูห้อง',
        <>
          <MyBookingsLink>ดูนัดของฉัน</MyBookingsLink>
          <ContactButtons {...contact} />
        </>,
      );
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
