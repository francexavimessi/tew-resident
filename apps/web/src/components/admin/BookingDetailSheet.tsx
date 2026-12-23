'use client';

import { formatThaiDate, formatThaiDateTime } from '@tew-resident/shared/dates';
import { formatBaht } from '@tew-resident/shared/money';
import {
  type AdminBookingDetail,
  adminBookingDetailSchema,
} from '@tew-resident/shared/schemas/admin-bookings';
import { PhoneCall } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useId, useState } from 'react';

import { type Fact, ItemFacts } from '@/components/booker/ItemFacts';
import { ItemStatusBadge } from '@/components/booker/ItemStatusBadge';
import { Button, buttonVariants } from '@/components/ui/button';
import { notificationPath } from '@/lib/admin-pages';
import { apiRequest } from '@/lib/api/client';
import { moveOnce } from '@/lib/api/move-once';
import { telHref } from '@/lib/contact';

import { AdminDialogTitle } from './AdminDialog';
import {
  type Block,
  BlockContactDialog,
  type BlockTarget,
  UnblockContactDialog,
} from './BlockContactDialog';
import { CheckInDialog } from './CheckInDialog';
import { ContactHistoryCard } from './ContactHistoryCard';
import { ConfirmAction, DialogActions, NoItem } from './ItemDialogParts';
import { ReasonDialog } from './ReasonDialog';
import { NO_NOTICE, type Notice, ResultBar } from './ResultBar';
import { SlipViewer } from './SlipViewer';
import { useItem } from './use-item';

export const BOOKING_SOURCE_TH: Readonly<Record<AdminBookingDetail['source'], string>> = {
  WEB: 'เว็บ',
  ADMIN: 'แอดมินสร้างแทน',
  VISIT: 'จากนัดดูห้อง',
};

type Step =
  | { name: 'detail' | 'approve' | 'reject' | 'cancel' | 'checkIn' }
  | { name: 'block'; target: BlockTarget }
  | { name: 'unblock'; block: Block }
  /** Checked in, and the admin has to look at the email. */
  | { name: 'checkEmail'; reason: string };
const DETAIL: Step = { name: 'detail' };

/** Why the email needs a look after check-in; not for an account that is new. */
const ACCOUNT_WARNING = {
  EXISTING: 'อีเมลนี้มีบัญชีอยู่ก่อนแล้ว ระบบจึงใช้บัญชีเดิมและเปลี่ยนชื่อกับเบอร์โทรเป็นของการจองนี้',
  REOPENED: 'อีเมลนี้มีบัญชีเดิมที่เคยถูกปิด ระบบเปิดบัญชีนั้นอีกครั้งให้ผู้อาศัยคนนี้',
  UNKNOWN: 'การเชื่อมต่อขัดข้อง จึงไม่รู้ว่าอีเมลนี้มีบัญชีอยู่ก่อนหรือไม่',
} as const;

export interface BookingDetailSheetProps {
  id: string;
  /** It is done and there is nothing more to see here: close, and say what was done. */
  onDone: (message: string) => void;
  /** The list is out of date. With a message: what the admin must know even without this dialog. */
  onChanged: (problem: string | null) => void;
}

/** One booking, and all that an admin does with it (AC-13, AC-15, AC-53). Inside an AdminDialog. */
export function BookingDetailSheet({ id, onDone, onChanged }: BookingDetailSheetProps) {
  const path = `/api/admin/bookings/${id}` as const;
  const {
    item: booking,
    error,
    reload,
  } = useItem(path, adminBookingDetailSchema, 'ไม่พบการจองนี้ อาจเป็นลิงก์เก่า');
  const [step, setStep] = useState<Step>(DETAIL);
  const [notice, setNotice] = useState<Notice>(NO_NOTICE);

  const back = () => setStep(DETAIL);
  /** Back to the booking as it is now. */
  function readAgain(next: Notice) {
    setNotice(next);
    setStep(DETAIL);
    reload();
  }
  function onConflict(message: string) {
    readAgain({ message, isProblem: true });
    onChanged(null);
  }

  async function move(
    action: 'approve' | 'reject' | 'cancel',
    { from, to }: Record<'from' | 'to', AdminBookingDetail['status']>,
    done: string,
    body?: { reason: string },
  ) {
    const moved = await moveOnce({
      send: () =>
        apiRequest('POST', `${path}/${action}`, { body, schema: adminBookingDetailSchema }),
      read: () => apiRequest('GET', path, { schema: adminBookingDetailSchema }),
      from,
      to,
    });
    if ('conflict' in moved) onConflict(moved.conflict);
    else onDone(done);
  }

  if (!booking) {
    return (
      <NoItem title="การจอง" error={error} onRetry={reload}>
        <ResultBar {...notice} onDismiss={() => setNotice(NO_NOTICE)} />
      </NoItem>
    );
  }
  const { roomNumber, contact, status } = booking;
  const who = `${contact.name} · เข้าพัก ${formatThaiDate(booking.moveInDate)}`;

  switch (step.name) {
    case 'approve':
      return (
        <ConfirmAction
          title={`อนุมัติการจองห้อง ${roomNumber}`}
          confirmLabel="ยืนยันอนุมัติ"
          closeLabel="กลับ"
          onClose={back}
          onConfirm={() =>
            move(
              'approve',
              { from: 'PENDING', to: 'APPROVED' },
              `อนุมัติการจองห้อง ${roomNumber} แล้ว ระบบจะส่งอีเมลแจ้งผู้จอง`,
            )
          }
        >
          <p className="break-words">{who}</p>
          <p>ห้องจะถูกกันไว้จนกว่าจะเช็กอินหรือยกเลิก และผู้จองจะได้รับอีเมลแจ้ง</p>
          {booking.depositSlip ? null : <p className="font-semibold">การจองนี้ยังไม่แนบสลิปมัดจำ</p>}
        </ConfirmAction>
      );
    case 'reject':
      return (
        <ReasonDialog
          title={`ปฏิเสธการจองห้อง ${roomNumber}`}
          submitLabel="ปฏิเสธการจอง"
          hint="ผู้จองจะเห็นเหตุผลนี้ในอีเมล"
          onBack={back}
          onSubmit={(reason) =>
            move(
              'reject',
              { from: 'PENDING', to: 'REJECTED' },
              `ปฏิเสธการจองห้อง ${roomNumber} แล้ว ห้องกลับเป็นว่าง`,
              { reason },
            )
          }
        >
          <p className="break-words">{who}</p>
          <p>ห้องจะกลับเป็นว่างทันที</p>
        </ReasonDialog>
      );
    case 'cancel':
      return (
        <ReasonDialog
          title={`ยกเลิกการจองห้อง ${roomNumber}`}
          submitLabel="ยืนยันการยกเลิก"
          hint="ผู้จองจะเห็นเหตุผลนี้ในอีเมล"
          onBack={back}
          onSubmit={(reason) =>
            move(
              'cancel',
              { from: 'APPROVED', to: 'CANCELLED' },
              `ยกเลิกการจองห้อง ${roomNumber} แล้ว ห้องกลับเป็นว่าง`,
              { reason },
            )
          }
        >
          <p className="break-words">{who}</p>
          <p>การจองนี้อนุมัติแล้ว เมื่อยกเลิก ห้องจะกลับเป็นว่างทันที</p>
          {booking.depositSlip ? (
            <p className="font-semibold">ผู้จองแนบสลิปมัดจำไว้ ระบบไม่คืนเงินให้ กรุณาตกลงกับผู้จองเอง</p>
          ) : null}
        </ReasonDialog>
      );
    case 'checkIn':
      return (
        <CheckInDialog
          booking={booking}
          onBack={back}
          onConflict={onConflict}
          onCheckedIn={(account) => {
            if (account === 'CREATED') {
              onDone(`เช็กอินห้อง ${roomNumber} แล้ว ระบบจะส่งลิงก์ตั้งรหัสผ่านไปที่ ${contact.email}`);
              return;
            }
            setStep({ name: 'checkEmail', reason: ACCOUNT_WARNING[account ?? 'UNKNOWN'] });
            onChanged(`เช็กอินห้อง ${roomNumber} แล้ว กรุณาตรวจอีเมล ${contact.email} ว่าเป็นของผู้อาศัยคนนี้`);
          }}
        />
      );
    case 'checkEmail':
      return (
        <div className="space-y-4 text-ink">
          <AdminDialogTitle>เช็กอินแล้ว กรุณาตรวจอีเมล</AdminDialogTitle>
          <div
            role="alert"
            className="space-y-2 rounded-xl border-2 border-cta px-3 py-2.5 break-words"
          >
            <p className="text-lg font-semibold">{contact.email}</p>
            <p>{step.reason}</p>
          </div>
          <p>
            ถ้าเป็นอีเมลของ {contact.name} จริง ไม่ต้องทำอะไรเพิ่ม ถ้าพิมพ์ผิด คนอื่นอาจเข้าบัญชีผู้อาศัยได้ ให้เช็กเอาต์ห้อง{' '}
            {roomNumber} แล้วสร้างการจองใหม่ด้วยอีเมลที่ถูกต้อง
          </p>
          <Button type="button" className="w-full" onClick={() => readAgain(NO_NOTICE)}>
            ตรวจแล้ว
          </Button>
        </div>
      );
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

  const visitPath = booking.visitId && notificationPath(`/admin/visits?id=${booking.visitId}`);
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <AdminDialogTitle>{`การจองห้อง ${roomNumber}`}</AdminDialogTitle>
        <ItemStatusBadge status={status} />
      </div>
      <ResultBar {...notice} onDismiss={() => setNotice(NO_NOTICE)} />
      <EmailAlert booking={booking} />
      <ItemFacts facts={factsOf(booking)} />
      <Ending booking={booking} />
      <Section title="สลิปมัดจำ">
        <SlipViewer
          key={booking.depositSlip?.url}
          slip={booking.depositSlip}
          fileName={`slip-${roomNumber}`}
        />
      </Section>
      <ContactHistoryCard
        contact={contact}
        standing={booking.standing}
        note="นับรวมการจองนี้ด้วย"
        onBlock={(target) => setStep({ name: 'block', target })}
        onUnblock={(block) => setStep({ name: 'unblock', block })}
      />
      {visitPath ? (
        <Link href={visitPath} prefetch={false} className={buttonVariants({ variant: 'ghost' })}>
          ดูนัดดูห้อง
        </Link>
      ) : null}
      {status === 'PENDING' ? (
        <DialogActions>
          <Button type="button" onClick={() => setStep({ name: 'approve' })}>
            อนุมัติ
          </Button>
          <Button type="button" variant="secondary" onClick={() => setStep({ name: 'reject' })}>
            ปฏิเสธ
          </Button>
        </DialogActions>
      ) : null}
      {status === 'APPROVED' ? (
        <DialogActions>
          <Button type="button" onClick={() => setStep({ name: 'checkIn' })}>
            เช็กอิน
          </Button>
          <Button type="button" variant="secondary" onClick={() => setStep({ name: 'cancel' })}>
            ยกเลิกการจอง
          </Button>
        </DialogActions>
      ) : null}
      {booking.tenancyId ? (
        <DialogActions>
          <Link
            href={`/admin/residents?id=${booking.tenancyId}`}
            prefetch={false}
            className={buttonVariants({ variant: 'secondary' })}
          >
            ดูสัญญาเช่า
          </Link>
        </DialogActions>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="font-semibold text-ink">
        {title}
      </h3>
      {children}
    </section>
  );
}

const EMAIL_TH: Readonly<Record<string, string>> = {
  BOOKING_CREATED: 'ได้รับคำขอจอง',
  BOOKING_APPROVED: 'แจ้งอนุมัติ',
  BOOKING_REJECTED: 'แจ้งปฏิเสธ',
  BOOKING_CANCELLED_BY_ADMIN: 'แจ้งยกเลิก',
  BOOKING_CANCELLED_BY_BOOKER: 'ยืนยันการยกเลิก',
  BOOKING_EXPIRED: 'แจ้งหมดเวลากันห้อง',
};
const DELIVERY_TH = {
  PENDING: 'กำลังส่ง',
  SENT: 'ส่งแล้ว',
  FAILED: 'ส่งไม่สำเร็จ',
  SKIPPED: 'ไม่ได้ส่ง',
} as const;

/** The booker does not know what the email would have said (R14). */
function EmailAlert({ booking: { bookerEmail, contact } }: { booking: AdminBookingDetail }) {
  if (bookerEmail?.status !== 'FAILED' && bookerEmail?.status !== 'SKIPPED') return null;
  const call = telHref(contact.phone);
  return (
    <div className="flex gap-2 rounded-xl border-2 border-cta px-3 py-2.5 text-sm text-ink">
      <PhoneCall aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cta" />
      <div className="min-w-0">
        <p className="font-semibold">
          {bookerEmail.status === 'FAILED'
            ? 'อีเมลส่งไม่สำเร็จ — โทรแจ้งลูกค้า'
            : 'ระบบไม่ได้ส่งอีเมล — โทรแจ้งลูกค้า'}
        </p>
        <p>
          อีเมล “{EMAIL_TH[bookerEmail.type] ?? 'แจ้งผู้จอง'}” ยังไม่ถึงผู้จอง
          {call ? (
            <>
              {' '}
              <a href={call} className="font-semibold text-primary underline underline-offset-4">
                โทร {contact.phone}
              </a>
            </>
          ) : null}
        </p>
      </div>
    </div>
  );
}

function factsOf(booking: AdminBookingDetail): Fact[] {
  const { contact, status, bookerEmail, holdExpiresAt, createdBy, decidedBy, decidedAt } = booking;
  const call = telHref(contact.phone);
  const by = (admin: { fullName: string } | null) => (admin ? ` (${admin.fullName})` : '');
  const facts: (Fact | null)[] = [
    ['ผู้จอง', contact.name],
    [
      'เบอร์โทร',
      call ? (
        <a href={call} className="font-semibold text-primary underline underline-offset-4">
          {contact.phone}
        </a>
      ) : (
        contact.phone
      ),
    ],
    ['อีเมล', contact.email],
    ['ยืนยันอีเมล', booking.emailVerifiedAt ? 'ยืนยันแล้ว' : 'ยังไม่เคยยืนยัน'],
    ['วันที่จะเข้าพัก', formatThaiDate(booking.moveInDate)],
    ['ประเภทห้อง', booking.roomTypeName],
    ['ค่าเช่า', `${formatBaht(booking.rentSatang)}/เดือน`],
    ['เงินประกัน', formatBaht(booking.depositSatang)],
    ['แหล่งที่มา', `${BOOKING_SOURCE_TH[booking.source]}${by(createdBy)}`],
    ['จองเมื่อ', formatThaiDateTime(booking.createdAt)],
    holdExpiresAt ? ['กันห้องถึง', formatThaiDateTime(holdExpiresAt)] : null,
    decidedAt
      ? [
          status === 'REJECTED' ? 'ปฏิเสธเมื่อ' : 'อนุมัติเมื่อ',
          `${formatThaiDateTime(decidedAt)}${by(decidedBy)}`,
        ]
      : null,
    booking.checkedInAt ? ['เช็กอินเมื่อ', formatThaiDateTime(booking.checkedInAt)] : null,
    bookerEmail
      ? [
          'อีเมลเรื่องการจองล่าสุด',
          <Fragment key="email">
            {EMAIL_TH[bookerEmail.type] ?? 'แจ้งผู้จอง'}: {DELIVERY_TH[bookerEmail.status]}{' '}
            {formatThaiDateTime(bookerEmail.at)}
            {status === 'CHECKED_IN' ? (
              <span className="block text-ink-muted">ไม่รวมอีเมลลิงก์ตั้งรหัสผ่าน</span>
            ) : null}
          </Fragment>,
        ]
      : null,
    booking.adminNote
      ? [
          'หมายเหตุ',
          <span key="note" className="whitespace-pre-line">
            {booking.adminNote}
          </span>,
        ]
      : null,
  ];
  return facts.filter((fact) => fact !== null);
}

const CANCELLED_BY = {
  BOOKER: 'ผู้จองยกเลิกเอง',
  ADMIN: 'หอพักยกเลิก',
  SYSTEM: 'ระบบยกเลิกอัตโนมัติ',
} as const;

/** How a booking ended that did not lead to a tenancy. */
function Ending({ booking }: { booking: AdminBookingDetail }) {
  const { cancelledBy, cancelledAt, expiredAt } = booking;
  const reason = booking.rejectReason ?? booking.cancelReason;
  if (!cancelledBy && !expiredAt && !reason) return null;
  return (
    <div className="rounded-xl bg-ground px-3 py-2 text-sm text-ink">
      {cancelledBy ? <p>{CANCELLED_BY[cancelledBy]}</p> : null}
      {cancelledAt ? <p>เมื่อ {formatThaiDateTime(cancelledAt)}</p> : null}
      {expiredAt ? <p>หมดเวลากันห้องเมื่อ {formatThaiDateTime(expiredAt)}</p> : null}
      {reason ? <p className="break-words whitespace-pre-line">เหตุผล: {reason}</p> : null}
    </div>
  );
}
