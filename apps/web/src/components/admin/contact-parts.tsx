import { formatThaiDateTime } from '@tew-resident/shared/dates';
import type { ACTOR_KINDS } from '@tew-resident/shared/schemas/booking';
import type { BookerEmail } from '@tew-resident/shared/schemas/contacts';
import { PhoneCall } from 'lucide-react';

import { telHref } from '@/lib/contact';

/** What the dialogs of a booking and of a viewing both say about the person behind it. */

/** Who that is. */
type Who = 'ผู้จอง' | 'ผู้นัด';

export function ContactPhone({ phone, prefix = '' }: { phone: string; prefix?: string }) {
  const call = telHref(phone);
  if (!call) return phone;
  return (
    <a href={call} className="font-semibold text-primary underline underline-offset-4">
      {prefix}
      {phone}
    </a>
  );
}

/** " (name)" of the admin who did it. */
export const byAdmin = (admin: { fullName: string } | null) =>
  admin ? ` (${admin.fullName})` : '';

const EMAIL_TH: Readonly<Record<string, string>> = {
  BOOKING_CREATED: 'ได้รับคำขอจอง',
  BOOKING_APPROVED: 'แจ้งอนุมัติ',
  BOOKING_REJECTED: 'แจ้งปฏิเสธ',
  BOOKING_CANCELLED_BY_ADMIN: 'แจ้งยกเลิก',
  BOOKING_CANCELLED_BY_BOOKER: 'ยืนยันการยกเลิก',
  BOOKING_EXPIRED: 'แจ้งหมดเวลากันห้อง',
  VISIT_CREATED: 'ได้รับคำขอนัด',
  VISIT_CONFIRMED: 'แจ้งยืนยันนัด',
  VISIT_RESCHEDULED: 'แจ้งเลื่อนนัด',
  VISIT_CANCELLED_BY_ADMIN: 'แจ้งยกเลิก',
  VISIT_CANCELLED_BY_BOOKER: 'ยืนยันการยกเลิก',
};
const emailName = ({ type }: BookerEmail, who: Who) => EMAIL_TH[type] ?? `แจ้ง${who}`;

const DELIVERY_TH = {
  PENDING: 'กำลังส่ง',
  SENT: 'ส่งแล้ว',
  FAILED: 'ส่งไม่สำเร็จ',
  SKIPPED: 'ไม่ได้ส่ง',
} as const;

/** "แจ้งอนุมัติ: ส่งแล้ว 24 ธ.ค. 2569 10:00 น." */
export const emailState = (email: BookerEmail, who: Who) =>
  `${emailName(email, who)}: ${DELIVERY_TH[email.status]} ${formatThaiDateTime(email.at)}`;

/** They do not know what the latest email would have said (R14). */
export function EmailAlert({
  email,
  phone,
  who,
}: {
  email: BookerEmail | null;
  phone: string;
  who: Who;
}) {
  if (email?.status !== 'FAILED' && email?.status !== 'SKIPPED') return null;
  return (
    <div className="flex gap-2 rounded-xl border-2 border-cta px-3 py-2.5 text-sm text-ink">
      <PhoneCall aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-cta" />
      <div className="min-w-0">
        <p className="font-semibold">
          {email.status === 'FAILED' ? 'อีเมลส่งไม่สำเร็จ — โทรแจ้งลูกค้า' : 'ระบบไม่ได้ส่งอีเมล — โทรแจ้งลูกค้า'}
        </p>
        <p>
          อีเมล “{emailName(email, who)}” ยังไม่ถึง{who} <ContactPhone phone={phone} prefix="โทร " />
        </p>
      </div>
    </div>
  );
}

export interface ItemEndingProps {
  who: Who;
  cancelledBy: (typeof ACTOR_KINDS)[number] | null;
  cancelledAt: string | null;
  /** Of a booking whose hold ran out. */
  expiredAt?: string | null;
  reason: string | null;
}

/** How something ended that came to nothing: who ended it, when and why. */
export function ItemEnding({ who, cancelledBy, cancelledAt, expiredAt, reason }: ItemEndingProps) {
  if (!cancelledBy && !expiredAt && !reason) return null;
  const by = { BOOKER: `${who}ยกเลิกเอง`, ADMIN: 'หอพักยกเลิก', SYSTEM: 'ระบบยกเลิกอัตโนมัติ' };
  return (
    <div className="rounded-xl bg-ground px-3 py-2 text-sm text-ink">
      {cancelledBy ? <p>{by[cancelledBy]}</p> : null}
      {cancelledAt ? <p>เมื่อ {formatThaiDateTime(cancelledAt)}</p> : null}
      {expiredAt ? <p>หมดเวลากันห้องเมื่อ {formatThaiDateTime(expiredAt)}</p> : null}
      {reason ? <p className="break-words whitespace-pre-line">เหตุผล: {reason}</p> : null}
    </div>
  );
}
