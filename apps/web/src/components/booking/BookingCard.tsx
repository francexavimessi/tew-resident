'use client';

import { BOOKING_COOLDOWN_MINUTES } from '@tew-resident/shared/booking-rules';
import { formatThaiDate, formatThaiDateTime } from '@tew-resident/shared/dates';
import { formatBaht } from '@tew-resident/shared/money';
import { type BookerBooking, bookerBookingSchema } from '@tew-resident/shared/schemas/booker';

import Link from 'next/link';

import { CancelDialog } from '@/components/booker/CancelDialog';
import { contactFact, EndNote, ItemFacts } from '@/components/booker/ItemFacts';
import { ItemStatusBadge } from '@/components/booker/ItemStatusBadge';
import { buttonVariants } from '@/components/ui/button';
import { waitText } from '@/lib/wait-text';

import { HoldCountdown } from './HoldCountdown';
import { SlipUploader } from './SlipUploader';

export interface BookingCardProps {
  booking: BookerBooking;
  serverNow: number;
  /** Something was changed: say so, and read the page again. */
  onChanged: (message: string) => void;
  /** Read the page again. */
  onStale: () => void;
}

/** What happens next, for each status that is not over. */
const NEXT: Partial<Record<BookerBooking['status'], string>> = {
  PENDING: 'หอพักกำลังตรวจคำขอ และจะแจ้งผลทางอีเมล',
  APPROVED: 'หอพักอนุมัติแล้ว และจะติดต่อคุณเรื่องสัญญาและวันเข้าอยู่',
  EXPIRED: 'หอพักไม่ได้อนุมัติภายในเวลาที่กันห้องไว้ ห้องจึงเปิดให้จองอีกครั้ง จองใหม่ได้เลย',
};

/** Over without a room: the way to another one. */
const CAN_START_AGAIN: readonly BookerBooking['status'][] = ['REJECTED', 'CANCELLED', 'EXPIRED'];

/** One booking of the booker (AC-12): status, hold, slip, cancelling. */
export function BookingCard({ booking, serverNow, onChanged, onStale }: BookingCardProps) {
  const { id, roomNumber, status, holdExpiresAt } = booking;
  const isPending = status === 'PENDING';
  const headingId = `booking-${id}`;
  return (
    <article aria-labelledby={headingId} className="space-y-3 rounded-2xl bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="text-lg font-semibold text-ink">
          จองห้อง {roomNumber}
        </h3>
        <ItemStatusBadge status={status} />
      </div>
      {NEXT[status] ? <p className="text-sm text-ink">{NEXT[status]}</p> : null}
      {isPending && holdExpiresAt ? (
        <div className="rounded-xl bg-status-reserved-bg px-3 py-2">
          <HoldCountdown expiresAt={holdExpiresAt} serverNow={serverNow} onExpired={onStale} />
        </div>
      ) : null}
      <EndNote cancelledBy={booking.cancelledBy} reason={booking.reason} />
      <ItemFacts
        facts={[
          ['วันที่จะเข้าพัก', formatThaiDate(booking.moveInDate)],
          ['ค่าเช่าต่อเดือน', formatBaht(booking.rentSatang)],
          ['เงินประกัน', formatBaht(booking.depositSatang)],
          contactFact(booking.contact),
          ['จองเมื่อ', formatThaiDateTime(booking.createdAt)],
        ]}
      />
      {isPending ? (
        <>
          <SlipUploader
            booking={booking}
            onDone={() => onChanged(`ส่งสลิปของห้อง ${roomNumber} แล้ว`)}
            onSessionEnded={onStale}
          />
          <CancelDialog
            title={`ยกเลิกการจองห้อง ${roomNumber}`}
            path={`/api/booker/bookings/${id}/cancel`}
            schema={bookerBookingSchema}
            isCancelledIn={({ bookings }) =>
              bookings.some((item) => item.id === id && item.status === 'CANCELLED')
            }
            onCancelled={() => onChanged(`ยกเลิกการจองห้อง ${roomNumber} แล้ว`)}
            onStale={onStale}
          >
            <ul className="list-disc space-y-1 pl-5">
              <li>ห้องจะเปิดให้คนอื่นจองได้ทันที และเรียกคืนไม่ได้</li>
              <li>อีเมลนี้จะจองห้องใหม่ได้หลังจาก {waitText(BOOKING_COOLDOWN_MINUTES * 60)}</li>
              <li>ลิงก์จัดการการจองในอีเมลจะใช้ไม่ได้อีก</li>
              <li>ถ้าโอนเงินไปแล้ว กรุณาติดต่อหอพักเรื่องการคืนเงินก่อนยกเลิก</li>
            </ul>
          </CancelDialog>
        </>
      ) : null}
      {CAN_START_AGAIN.includes(status) ? (
        <Link
          href="/rooms?available=1"
          className={`${buttonVariants({ variant: 'secondary' })} w-full`}
        >
          ดูห้องว่าง
        </Link>
      ) : null}
    </article>
  );
}
