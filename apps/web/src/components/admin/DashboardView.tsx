import {
  ROOM_STATUS_LABEL_TH,
  ROOM_STATUSES,
  type RoomStatus,
} from '@tew-resident/shared/room-status';
import type { Dashboard } from '@tew-resident/shared/schemas/dashboard';
import {
  Building2,
  CircleCheck,
  CircleX,
  ClipboardList,
  Clock,
  type LucideIcon,
  Percent,
  Wrench,
} from 'lucide-react';
import Link from 'next/link';

import { EmptyState } from '@/components/states/EmptyState';
import { buttonVariants } from '@/components/ui/button';
import { isAdminPageReady } from '@/lib/admin-pages';

import { RefreshOnReturn } from './RefreshOnReturn';
import { StatCard } from './StatCard';

const STATUS_ICON: Record<RoomStatus, { icon: LucideIcon; iconClassName: string }> = {
  AVAILABLE: { icon: CircleCheck, iconClassName: 'text-status-available-ink' },
  RESERVED: { icon: Clock, iconClassName: 'text-status-reserved-ink' },
  OCCUPIED: { icon: CircleX, iconClassName: 'text-status-occupied-ink' },
  MAINTENANCE: { icon: Wrench, iconClassName: 'text-status-maintenance-ink' },
};

/** The numbers of /admin, exactly as the API counted them (AC-25). */
export function DashboardView({ dashboard }: { dashboard: Dashboard }) {
  return (
    <>
      <RefreshOnReturn />
      <Numbers dashboard={dashboard} />
    </>
  );
}

function Numbers({ dashboard }: { dashboard: Dashboard }) {
  const { rooms, occupancyPercent, pendingBookings, floors } = dashboard;

  if (rooms.total === 0) {
    const [title, description] =
      floors.length === 0
        ? ['เริ่มจากเพิ่มชั้นของหอพัก', 'หลังจากนั้นเพิ่มห้องในแต่ละชั้นได้ครั้งละหลายห้อง']
        : ['มีชั้นแล้ว ขั้นต่อไปคือเพิ่มห้อง', 'เมื่อมีห้องแล้ว ตัวเลขสรุปของหอจะแสดงที่หน้านี้'];
    return (
      <EmptyState
        title={title}
        description={description}
        action={
          <Link href="/admin/rooms" prefetch={false} className={buttonVariants()}>
            ไปที่หน้าห้อง
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="การจองรออนุมัติ" value={pendingBookings} icon={ClipboardList}>
          {isAdminPageReady('/admin/bookings') ? (
            <Link
              href="/admin/bookings?status=PENDING"
              prefetch={false}
              className="text-sm font-semibold text-primary underline underline-offset-4"
            >
              ดูการจอง
            </Link>
          ) : null}
        </StatCard>
        <StatCard label="ห้องทั้งหมด" value={rooms.total} icon={Building2} />
        <StatCard label="อัตราการเข้าพัก" value={`${occupancyPercent}%`} icon={Percent} />
        {ROOM_STATUSES.map((status) => (
          <StatCard
            key={status}
            label={ROOM_STATUS_LABEL_TH[status]}
            value={rooms.byStatus[status]}
            {...STATUS_ICON[status]}
          />
        ))}
      </div>

      <section aria-labelledby="floors-heading">
        <h2 id="floors-heading" className="mb-2.5 text-lg font-semibold text-ink">
          ห้องแต่ละชั้น
        </h2>
        <div className="hidden overflow-hidden rounded-2xl border border-line bg-surface md:block">
          <table aria-labelledby="floors-heading" className="w-full text-ink">
            <thead className="bg-ground text-left text-sm">
              <tr>
                <th scope="col" className="px-4 py-2.5">
                  ชั้น
                </th>
                <th scope="col" className="px-4 py-2.5">
                  ทั้งหมด
                </th>
                {ROOM_STATUSES.map((status) => (
                  <th key={status} scope="col" className="px-4 py-2.5">
                    {ROOM_STATUS_LABEL_TH[status]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {floors.map((floor) => (
                <tr key={floor.id} className="border-t border-line">
                  <th scope="row" className="px-4 py-2.5 text-left font-semibold">
                    {floor.label}
                  </th>
                  <td className="px-4 py-2.5">{floor.rooms.total}</td>
                  {ROOM_STATUSES.map((status) => (
                    <td key={status} className="px-4 py-2.5">
                      {floor.rooms.byStatus[status]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {/* The same on a phone, as cards. */}
        <ul role="list" className="space-y-2 md:hidden">
          {floors.map((floor) => (
            <li key={floor.id} className="rounded-2xl border border-line bg-surface p-4 text-ink">
              <p className="font-semibold">
                {floor.label} · {floor.rooms.total} ห้อง
              </p>
              <dl className="mt-1.5 grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
                {ROOM_STATUSES.map((status) => (
                  <div key={status} className="flex justify-between">
                    <dt className="text-ink-muted">{ROOM_STATUS_LABEL_TH[status]}</dt>
                    <dd className="font-semibold">{floor.rooms.byStatus[status]}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
