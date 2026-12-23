'use client';

import { formatThaiDate, formatThaiDateTime } from '@tew-resident/shared/dates';
import { formatBaht } from '@tew-resident/shared/money';
import type {
  AdminBookingItem,
  AdminBookingsPage,
} from '@tew-resident/shared/schemas/admin-bookings';
import type { BookingStatus } from '@tew-resident/shared/schemas/booking';
import { Paperclip, Plus } from 'lucide-react';
import { useState } from 'react';

import { ItemStatusBadge, itemStatusLabel } from '@/components/booker/ItemStatusBadge';
import { Button } from '@/components/ui/button';
import { useRefreshOnReturn } from '@/lib/use-refresh-on-return';

import { AdminDialog } from './AdminDialog';
import { AdminList, type AdminListTab, RowButton } from './AdminList';
import { BOOKING_SOURCE_TH, BookingDetailSheet } from './BookingDetailSheet';
import { CreateBookingDialog } from './CreateBookingDialog';
import { useItemInUrl } from './use-item-in-url';
import { useListResult } from './use-list-result';

/** In the order an admin works through them. */
const ORDER = ['PENDING', 'APPROVED', 'CHECKED_IN', 'REJECTED', 'CANCELLED', 'EXPIRED'] as const;
const TABS: readonly [AdminListTab, ...AdminListTab[]] = [
  { status: undefined, label: 'ทั้งหมด', empty: 'ยังไม่มีการจอง' },
  ...ORDER.map((status) => ({
    status,
    label: itemStatusLabel(status),
    empty: `ไม่มีการจองที่${status === 'PENDING' ? 'รออนุมัติ' : `มีสถานะ “${itemStatusLabel(status)}”`}`,
  })),
];

export interface BookingTableProps {
  /** GET /api/admin/bookings, for this status. */
  list: AdminBookingsPage;
  /** Undefined: all of them. */
  status: BookingStatus | undefined;
}

/** /admin/bookings: the bookings by status, the one that is open and a new one (AC-13, AC-49). */
export function BookingTable({ list, status }: BookingTableProps) {
  const { openId, open, close } = useItemInUrl();
  const [isCreating, setCreating] = useState(false);
  const result = useListResult(list);
  useRefreshOnReturn();
  return (
    <>
      <AdminList
        title="การจอง"
        name="การจอง"
        path="/admin/bookings"
        tabs={TABS}
        status={status}
        usual={undefined}
        list={list}
        result={result}
        action={
          <Button type="button" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" />
            สร้างการจองแทน
          </Button>
        }
        renderItem={(booking) => (
          <Row key={booking.id} booking={booking} onOpen={() => open(booking.id)} />
        )}
      />
      <AdminDialog isOpen={openId !== null} onClose={() => close()}>
        {openId === null ? null : (
          <BookingDetailSheet
            key={openId}
            id={openId}
            onDone={(message) => {
              close(openId);
              result.show({ message });
            }}
            onChanged={(problem) =>
              result.show(problem === null ? null : { message: problem, isProblem: true })
            }
          />
        )}
      </AdminDialog>
      <AdminDialog isOpen={isCreating} onClose={() => setCreating(false)}>
        <CreateBookingDialog
          onCreated={(roomNumber) => {
            setCreating(false);
            result.show({ message: `สร้างการจองห้อง ${roomNumber} แล้ว สถานะรออนุมัติ` });
          }}
        />
      </AdminDialog>
    </>
  );
}

function Row({ booking, onOpen }: { booking: AdminBookingItem; onOpen: () => void }) {
  const { roomNumber, contact, status, holdExpiresAt } = booking;
  return (
    <li className="relative grid gap-x-4 gap-y-1 px-4 py-3 text-sm text-ink hover:bg-primary-tint md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.3fr)_8.5rem]">
      <div className="min-w-0 text-base">
        <RowButton onClick={onOpen}>
          ห้อง {roomNumber} · {contact.name}
        </RowButton>
        <p className="text-sm">{contact.phone}</p>
      </div>
      <div>
        <p>เข้าพัก {formatThaiDate(booking.moveInDate)}</p>
        <p className="text-ink-muted">{formatBaht(booking.rentSatang)}/เดือน</p>
      </div>
      <div className="text-ink-muted">
        <p>
          จองเมื่อ {formatThaiDateTime(booking.createdAt)} ·{' '}
          <span className="whitespace-nowrap">{BOOKING_SOURCE_TH[booking.source]}</span>
        </p>
        {holdExpiresAt ? <p>กันห้องถึง {formatThaiDateTime(holdExpiresAt)}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 md:flex-col md:items-start">
        <ItemStatusBadge status={status} />
        {booking.hasDepositSlip ? (
          <span className="inline-flex items-center gap-1 text-xs font-semibold">
            <Paperclip aria-hidden="true" className="size-3.5" />
            มีสลิป
          </span>
        ) : null}
      </div>
    </li>
  );
}
