'use client';

import { formatThaiDate } from '@tew-resident/shared/dates';
import { formatBaht } from '@tew-resident/shared/money';
import { tenancyDetailSchema } from '@tew-resident/shared/schemas/tenancies';
import Link from 'next/link';
import { useState } from 'react';

import { ItemFacts } from '@/components/booker/ItemFacts';
import { Button, buttonVariants } from '@/components/ui/button';
import { telHref } from '@/lib/contact';

import { AdminDialogTitle } from './AdminDialog';
import { CheckOutDialog } from './CheckOutDialog';
import { DialogActions, NoItem } from './ItemDialogParts';
import { NO_NOTICE, type Notice, ResultBar } from './ResultBar';
import { TenancyStatusBadge } from './TenancyStatusBadge';
import { useItem } from './use-item';

const units = (reading: number) => reading.toLocaleString('en-US');

export interface TenancyDetailSheetProps {
  id: string;
  /** Checked out: close, and say so. */
  onDone: (message: string) => void;
  /** The list is out of date. */
  onStale: () => void;
}

/** One tenancy, and moving out (AC-16). Inside an AdminDialog. */
export function TenancyDetailSheet({ id, onDone, onStale }: TenancyDetailSheetProps) {
  const {
    item: tenancy,
    error,
    reload,
  } = useItem(`/api/admin/tenancies/${id}`, tenancyDetailSchema, 'ไม่พบสัญญาเช่านี้ อาจเป็นลิงก์เก่า');
  const [isLeaving, setLeaving] = useState(false);
  const [notice, setNotice] = useState<Notice>(NO_NOTICE);
  const bar = <ResultBar {...notice} onDismiss={() => setNotice(NO_NOTICE)} />;

  if (!tenancy) {
    return (
      <NoItem title="สัญญาเช่า" error={error} onRetry={reload}>
        {bar}
      </NoItem>
    );
  }
  if (isLeaving) {
    return (
      <CheckOutDialog
        tenancy={tenancy}
        onDone={onDone}
        onConflict={(message) => {
          setNotice({ message, isProblem: true });
          setLeaving(false);
          reload();
          onStale();
        }}
        onBack={() => setLeaving(false)}
      />
    );
  }
  const { resident, endDate, endedBy, bookingId } = tenancy;
  const call = telHref(resident.phone);
  return (
    <div className="space-y-4">
      <AdminDialogTitle>{`สัญญาเช่าห้อง ${tenancy.roomNumber}`}</AdminDialogTitle>
      <div className="-mt-3 space-y-1">
        <TenancyStatusBadge status={tenancy.status} />
      </div>
      {bar}
      <ItemFacts
        facts={[
          ['ผู้อาศัย', resident.fullName],
          [
            'เบอร์โทร',
            call ? (
              <a href={call} className="font-semibold text-primary underline underline-offset-4">
                {resident.phone}
              </a>
            ) : (
              '-'
            ),
          ],
          ['อีเมล', resident.email],
          ['วันเริ่มสัญญา', formatThaiDate(tenancy.startDate)],
          ...(endDate
            ? ([
                [
                  'วันที่ย้ายออก',
                  `${formatThaiDate(endDate)}${endedBy ? ` (${endedBy.fullName})` : ''}`,
                ],
              ] as const)
            : []),
          ['ค่าเช่า', `${formatBaht(tenancy.monthlyRentSatang)}/เดือน`],
          ['เงินประกัน', formatBaht(tenancy.depositSatang)],
          ['มิเตอร์น้ำเริ่มต้น', units(tenancy.startWaterReading)],
          ['มิเตอร์ไฟเริ่มต้น', units(tenancy.startElectricReading)],
        ]}
      />
      {bookingId || tenancy.status === 'ACTIVE' ? (
        <DialogActions>
          {tenancy.status === 'ACTIVE' ? (
            <Button type="button" onClick={() => setLeaving(true)}>
              เช็กเอาต์
            </Button>
          ) : null}
          {bookingId ? (
            <Link
              href={`/admin/bookings?id=${bookingId}`}
              prefetch={false}
              className={buttonVariants({ variant: 'secondary' })}
            >
              ดูการจอง
            </Link>
          ) : null}
        </DialogActions>
      ) : null}
    </div>
  );
}
