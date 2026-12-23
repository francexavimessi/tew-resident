'use client';

import type { BookerVisit } from '@tew-resident/shared/schemas/booker';
import type { Confirmation } from '@tew-resident/shared/schemas/verification';
import { CalendarClock, CircleCheck, Clock } from 'lucide-react';
import { useEffect, useState } from 'react';

import { ItemFacts } from '@/components/booker/ItemFacts';
import { MyBookingsLink } from '@/components/booker/MyBookingsLink';
import { readBookerItems } from '@/components/booker/read-items';
import { ContactButtons } from '@/components/contact/ContactButtons';
import { Button } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { BlockedNotice } from '@/components/verification/BlockedNotice';
import type { ElsewhereOutcome } from '@/components/verification/use-verification-status';
import type { DormContact } from '@/lib/contact';
import { clearVisitDraft } from '@/lib/visit-draft';
import { slotWhen } from '@/lib/visit-options';

import { DirectVisitForm } from './DirectVisitForm';
import { NoLockNotice } from './NoLockNotice';

const CREATED = 'ส่งคำขอนัดดูห้องแล้ว';
const MyVisitLink = () => <MyBookingsLink>ดูนัดของฉัน</MyBookingsLink>;

/** The viewing as the dorm has it, once it is read. Without it the text is as true. */
function useVisit(id: string | undefined): BookerVisit | undefined {
  const [visit, setVisit] = useState<BookerVisit>();
  useEffect(() => {
    if (!id) return;
    let isGone = false;
    readBookerItems().then(
      ({ visits }) => {
        if (!isGone) setVisit(visits.find((each) => each.id === id));
      },
      () => undefined,
    );
    return () => {
      isGone = true;
    };
  }, [id]);
  return visit;
}

function Created({ visitId }: { visitId: string | undefined }) {
  const visit = useVisit(visitId);
  return (
    <Notice icon={CircleCheck} title={CREATED} isResult>
      {visit ? (
        <ItemFacts
          facts={[
            ['วันเวลา', slotWhen(visit.startsAt)],
            ['ห้อง', visit.roomNumbers.join(', ')],
          ]}
        />
      ) : null}
      <ol className="list-decimal space-y-1 pl-5">
        <li>หอพักจะยืนยันนัดทางอีเมล</li>
        <li>ดูหรือยกเลิกนัดได้จากลิงก์ในอีเมล หรือหน้า “การจองของฉัน” ด้วยอีเมลเดิม</li>
      </ol>
      <NoLockNotice roomNumbers={visit?.roomNumbers} />
      <MyVisitLink />
    </Notice>
  );
}

export interface VisitResultProps {
  /** Of confirm, confirm-link or a direct viewing: this browser has the session. */
  confirmation: Confirmation;
  contact: DormContact;
}

/**
 * What became of a viewing once the email is proven, at /visit and at /verify. Where another slot or
 * room solves it, it goes on here with the session, without a new code (AC-54).
 */
export function VisitResult(props: VisitResultProps) {
  const [confirmation, setConfirmation] = useState(props.confirmation);
  const { outcome, message, nextSlots } = confirmation;
  const { contact } = props;

  const goesOn =
    ['ROOM_NOT_AVAILABLE', 'VALIDATION'].includes(outcome) ||
    (outcome === 'SLOT_FULL' && nextSlots?.length !== 0);
  useEffect(() => {
    if (!goesOn) clearVisitDraft();
  }, [goesOn]);

  if (goesOn) {
    return (
      <Notice icon={CalendarClock} title="ยังไม่ได้นัด เลือกใหม่ได้เลย" isResult>
        <p className="font-semibold">{message}</p>
        <p>อีเมลยืนยันแล้ว ไม่ต้องใช้รหัสอีก เลือกใหม่ ตรวจข้อมูล แล้วกดนัดดูห้อง</p>
        <DirectVisitForm nextSlots={nextSlots} contact={contact} onResult={setConfirmation} />
      </Notice>
    );
  }
  switch (outcome) {
    case 'VISIT_CREATED':
      return <Created visitId={confirmation.visitId} />;
    case 'CONTACT_BLOCKED':
      return <BlockedNotice contact={contact} />;
    case 'ACTIVE_VISIT_EXISTS':
      return (
        <Notice key={outcome} icon={Clock} title="คุณมีนัดดูห้องอยู่แล้ว" isResult>
          {message ? <p>{message}</p> : null}
          <p>ถ้าอยากเปลี่ยนวัน เวลา หรือห้อง ให้ยกเลิกนัดเดิมก่อนแล้วนัดใหม่ หรือติดต่อหอพัก</p>
          <MyVisitLink />
          <ContactButtons {...contact} />
        </Notice>
      );
    default:
      return (
        <Notice key={outcome} icon={Clock} title="ยังไม่ได้นัดดูห้อง" isResult>
          {message ? <p>{message}</p> : null}
          <p>ติดต่อหอพักเพื่อนัดเวลาได้โดยตรง</p>
          <ContactButtons {...contact} />
        </Notice>
      );
  }
}

const ELSEWHERE_TITLES: Partial<Record<ElsewhereOutcome, string>> = {
  SLOT_FULL: 'ยืนยันอีเมลแล้ว แต่รอบที่เลือกไม่ว่าง',
  ROOM_NOT_AVAILABLE: 'ยืนยันอีเมลแล้ว แต่ห้องที่เลือกไม่ว่าง',
};

export interface VisitConfirmedElsewhereProps {
  outcome: ElsewhereOutcome;
  contact: DormContact;
  /** Back to the form, which still has what was typed. */
  onAgain: () => void;
}

/** The link was opened in another browser: that one has the session, so this one only tells. */
export function VisitConfirmedElsewhere({
  outcome,
  contact,
  onAgain,
}: VisitConfirmedElsewhereProps) {
  const retryTitle = ELSEWHERE_TITLES[outcome];
  useEffect(() => {
    if (!retryTitle) clearVisitDraft();
  }, [retryTitle]);

  if (outcome === 'VISIT_CREATED') {
    return (
      <Notice icon={CircleCheck} title={CREATED} isResult>
        <p>ยืนยันอีเมลจากลิงก์แล้ว หอพักจะยืนยันนัดทางอีเมล</p>
        <p>ดูหรือยกเลิกนัดได้จากลิงก์ในอีเมล หรือใช้อีเมลเดิมที่หน้านี้</p>
        <NoLockNotice />
        <MyVisitLink />
      </Notice>
    );
  }
  if (retryTitle) {
    return (
      <Notice icon={CalendarClock} title={retryTitle} isResult>
        <p>เลือกใหม่ต่อได้ในหน้าที่กดลิงก์ยืนยัน โดยไม่ต้องยืนยันซ้ำ หรือเลือกใหม่ที่นี่แล้วยืนยันอีเมลอีกครั้ง</p>
        <Button type="button" onClick={onAgain}>
          เลือกใหม่ในหน้านี้
        </Button>
      </Notice>
    );
  }
  return (
    <Notice icon={Clock} title="ยืนยันอีเมลแล้ว แต่ยังไม่ได้นัด" isResult>
      <p>ดูเหตุผลและทำต่อได้ในหน้าที่กดลิงก์ยืนยัน หรือติดต่อหอพัก</p>
      <ContactButtons {...contact} />
    </Notice>
  );
}
