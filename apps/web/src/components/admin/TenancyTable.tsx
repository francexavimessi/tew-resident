'use client';

import { formatThaiDate } from '@tew-resident/shared/dates';
import { formatBaht } from '@tew-resident/shared/money';
import type { TenanciesPage, TenancyItem } from '@tew-resident/shared/schemas/tenancies';

import { useRefreshOnReturn } from '@/lib/use-refresh-on-return';

import { AdminDialog } from './AdminDialog';
import { AdminList, type AdminListTab, RowButton } from './AdminList';
import { TenancyDetailSheet } from './TenancyDetailSheet';
import { TENANCY_STATUS_TH, TenancyStatusBadge } from './TenancyStatusBadge';
import { useItemInUrl } from './use-item-in-url';
import { useListResult } from './use-list-result';

const TABS: readonly [AdminListTab, ...AdminListTab[]] = [
  { status: 'ACTIVE', label: TENANCY_STATUS_TH.ACTIVE, empty: 'ยังไม่มีผู้อาศัย' },
  { status: 'ENDED', label: TENANCY_STATUS_TH.ENDED, empty: 'ยังไม่มีผู้ที่ย้ายออก' },
];

export interface TenancyTableProps {
  /** GET /api/admin/tenancies, for this status. */
  list: TenanciesPage;
  status: TenancyItem['status'];
}

/** /admin/residents: who lives here, who has left, and moving out (AC-16). */
export function TenancyTable({ list, status }: TenancyTableProps) {
  const { openId, open, close } = useItemInUrl();
  const result = useListResult(list);
  useRefreshOnReturn();
  return (
    <>
      <AdminList
        title="ผู้อาศัย"
        name="ผู้อาศัย"
        path="/admin/residents"
        tabs={TABS}
        status={status}
        usual="ACTIVE"
        list={list}
        result={result}
        renderItem={(tenancy) => (
          <Row key={tenancy.id} tenancy={tenancy} onOpen={() => open(tenancy.id)} />
        )}
      />
      <AdminDialog isOpen={openId !== null} onClose={() => close()}>
        {openId === null ? null : (
          <TenancyDetailSheet
            key={openId}
            id={openId}
            onDone={(message) => {
              close(openId);
              result.show({ message });
            }}
            onStale={() => result.show(null)}
          />
        )}
      </AdminDialog>
    </>
  );
}

function Row({ tenancy, onOpen }: { tenancy: TenancyItem; onOpen: () => void }) {
  const { roomNumber, resident, startDate, endDate, status } = tenancy;
  return (
    <li className="relative grid gap-x-4 gap-y-1 px-4 py-3 text-sm text-ink hover:bg-primary-tint md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,1fr)_8.5rem]">
      <div className="min-w-0 text-base">
        <RowButton onClick={onOpen}>
          ห้อง {roomNumber} · {resident.fullName}
        </RowButton>
      </div>
      <div className="min-w-0 break-words">
        <p>{resident.phone ?? 'ไม่มีเบอร์โทร'}</p>
        <p className="text-ink-muted">{resident.email}</p>
      </div>
      <div className="text-ink-muted">
        <p>เริ่ม {formatThaiDate(startDate)}</p>
        <p>
          {endDate
            ? `ย้ายออก ${formatThaiDate(endDate)}`
            : `${formatBaht(tenancy.monthlyRentSatang)}/เดือน`}
        </p>
      </div>
      <div>
        <TenancyStatusBadge status={status} />
      </div>
    </li>
  );
}
