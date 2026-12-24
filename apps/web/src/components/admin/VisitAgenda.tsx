'use client';

import type { VISIT_STATUSES } from '@tew-resident/shared/schemas/booker';
import type { AdminVisitItem } from '@tew-resident/shared/schemas/visits';
import { addDays } from '@tew-resident/shared/visit-slots';
import { ChevronLeft, ChevronRight, TriangleAlert } from 'lucide-react';
import Form from 'next/form';
import Link from 'next/link';
import { useId } from 'react';

import { ItemStatusBadge, itemStatusLabel } from '@/components/booker/ItemStatusBadge';
import { EmptyState } from '@/components/states/EmptyState';
import { Button, buttonVariants } from '@/components/ui/button';
import { useRefreshOnReturn } from '@/lib/use-refresh-on-return';
import { cn } from '@/lib/utils';
import { agendaDays, agendaHref, type AgendaPlace, periodLabel } from '@/lib/visit-agenda';
import { fullDay, longDay, slotDay, slotSpan } from '@/lib/visit-options';

import { AdminDialog } from './AdminDialog';
import { ListPage, RowButton, RowList, StatusTabs } from './AdminList';
import { useItemInUrl } from './use-item-in-url';
import { useListResult } from './use-list-result';
import { SCHEDULE_ISSUE_TH, VisitDetailSheet } from './VisitDetailSheet';

/** In the order an admin works through them. */
const ORDER = [
  'REQUESTED',
  'CONFIRMED',
  'ATTENDED',
  'NO_SHOW',
  'CANCELLED',
] as const satisfies readonly (typeof VISIT_STATUSES)[number][];
const ALL = { status: undefined, label: 'ทั้งหมด' };
const TABS = [ALL, ...ORDER.map((status) => ({ status, label: itemStatusLabel(status) }))];

const VIEWS = {
  day: { label: 'รายวัน', step: 1, before: 'วันก่อนหน้า', after: 'วันถัดไป', now: 'วันนี้' },
  week: {
    label: 'รายสัปดาห์',
    step: 7,
    before: 'สัปดาห์ก่อนหน้า',
    after: 'สัปดาห์ถัดไป',
    now: 'สัปดาห์นี้',
  },
} as const;

export interface VisitAgendaProps {
  /** GET /api/admin/visits for the days and the status of `at`, by time. */
  visits: readonly AdminVisitItem[];
  at: AgendaPlace;
  /** In Bangkok, by the clock of the server. */
  today: string;
}

/** /admin/visits: the viewings of a day or a week, and the one that is open (AC-56). */
export function VisitAgenda({ visits, at, today }: VisitAgendaProps) {
  const { openId, open, close } = useItemInUrl();
  const result = useListResult(visits);
  useRefreshOnReturn();
  const days = agendaDays(at);
  const rowsOf = (day: string) =>
    visits
      .filter(({ startsAt }) => slotDay(startsAt) === day)
      .map((visit) => <Row key={visit.id} visit={visit} onOpen={() => open(visit.id)} />);
  return (
    <>
      <ListPage title="นัดดูห้อง" action={<ViewSwitch at={at} today={today} />} result={result}>
        <Period at={at} today={today} />
        <StatusTabs
          name="นัด"
          tabs={TABS}
          current={TABS.find(({ status }) => status === at.status) ?? ALL}
          hrefOf={({ status }) => agendaHref({ ...at, status }, today)}
        />
        {visits.length === 0 ? (
          <Nothing at={at} today={today} />
        ) : at.view === 'day' ? (
          <RowList aria-label={`นัด${fullDay(at.day)}`}>{rowsOf(at.day)}</RowList>
        ) : (
          <div className="space-y-4">
            {days.map((day) => (
              <Day key={day} day={day} isToday={day === today} rows={rowsOf(day)} />
            ))}
          </div>
        )}
      </ListPage>
      <AdminDialog isOpen={openId !== null} onClose={() => close()}>
        {openId === null ? null : (
          <VisitDetailSheet
            key={openId}
            id={openId}
            onDone={(message) => {
              close(openId);
              result.show({ message });
            }}
            onChanged={() => result.show(null)}
          />
        )}
      </AdminDialog>
    </>
  );
}

type Place = Pick<VisitAgendaProps, 'at' | 'today'>;

function ViewSwitch({ at, today }: Place) {
  return (
    <nav aria-label="มุมมอง" className="flex rounded-xl border border-control-border bg-surface p-1">
      {(['day', 'week'] as const).map((view) => (
        <Link
          key={view}
          href={agendaHref({ ...at, view }, today)}
          prefetch={false}
          aria-current={view === at.view ? 'page' : undefined}
          className={cn(
            'flex min-h-10 items-center rounded-lg px-3.5 text-sm font-semibold',
            view === at.view ? 'bg-primary text-white' : 'text-ink hover:bg-primary-tint',
          )}
        >
          {VIEWS[view].label}
        </Link>
      ))}
    </nav>
  );
}

/** Which days these are, and the way to others. */
function Period({ at, today }: Place) {
  const { step, before, after, now } = VIEWS[at.view];
  const dateId = useId();
  const arrow = (label: string, days: number) => {
    const Icon = days < 0 ? ChevronLeft : ChevronRight;
    return (
      <Link
        href={agendaHref({ ...at, day: addDays(at.day, days) }, today)}
        prefetch={false}
        className={cn(buttonVariants({ variant: 'secondary', size: 'icon' }), 'bg-surface')}
      >
        <Icon aria-hidden="true" className="size-5" />
        <span className="sr-only">{label}</span>
      </Link>
    );
  };
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-1 basis-72 items-center gap-2">
        {arrow(before, -step)}
        <h2 className="min-w-0 flex-1 text-center font-semibold text-ink sm:flex-none">
          {periodLabel(at)}
        </h2>
        {arrow(after, step)}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={agendaHref({ ...at, day: today }, today)}
          prefetch={false}
          className={cn(buttonVariants({ variant: 'ghost' }), 'px-3')}
        >
          {now}
        </Link>
        {/* An empty or impossible date leads to today. */}
        <Form
          action="/admin/visits"
          prefetch={false}
          className="flex min-w-0 max-w-full flex-wrap items-center gap-2"
        >
          <label htmlFor={dateId} className="sr-only">
            ไปวันที่
          </label>
          <input
            key={at.day}
            id={dateId}
            type="date"
            name="date"
            defaultValue={at.day}
            className="h-11 min-w-0 rounded-xl border border-control-border bg-surface px-3 text-base text-ink"
          />
          {at.view === 'day' ? null : <input type="hidden" name="view" value={at.view} />}
          {at.status ? <input type="hidden" name="status" value={at.status} /> : null}
          <Button type="submit" variant="secondary">
            ไป
          </Button>
        </Form>
      </div>
    </div>
  );
}

function Nothing({ at, today }: Place) {
  const what = at.status ? `ไม่มีนัดที่มีสถานะ “${itemStatusLabel(at.status)}” ` : 'ไม่มีนัดดูห้อง';
  const isNow = agendaDays(at).includes(today);
  const when = isNow ? VIEWS[at.view].now : { day: 'ในวันที่เลือก', week: 'ในสัปดาห์ที่เลือก' }[at.view];
  return (
    <EmptyState
      title={what + (isNow && at.view === 'week' ? `ใน${when}` : when)}
      action={
        at.view === 'day' ? (
          <Link
            href={agendaHref({ ...at, view: 'week' }, today)}
            prefetch={false}
            className={buttonVariants({ variant: 'secondary' })}
          >
            ดูทั้งสัปดาห์
          </Link>
        ) : null
      }
    />
  );
}

function Day({
  day,
  isToday,
  rows,
}: {
  day: string;
  isToday: boolean;
  rows: readonly React.ReactNode[];
}) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-1.5 text-ink">
        <span className="font-semibold">{longDay(day)}</span>
        {isToday ? <span className="font-semibold text-primary"> · วันนี้</span> : null}{' '}
        <span className="text-sm text-ink-muted">
          {rows.length > 0 ? `${rows.length} นัด` : 'ไม่มีนัด'}
        </span>
      </h3>
      {rows.length > 0 ? <RowList aria-labelledby={id}>{rows}</RowList> : null}
    </section>
  );
}

function Row({ visit, onOpen }: { visit: AdminVisitItem; onOpen: () => void }) {
  const { contact, roomNumbers, scheduleIssue, status } = visit;
  return (
    <li className="relative grid gap-x-4 gap-y-1 px-4 py-3 text-sm text-ink hover:bg-primary-tint md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.4fr)]">
      <div className="min-w-0 text-base">
        <RowButton onClick={onOpen}>
          {slotSpan(visit)} · {contact.name}
        </RowButton>
        <p className="text-sm">{contact.phone}</p>
      </div>
      <p className="min-w-0 break-words">ห้อง {roomNumbers.join(', ') || '–'}</p>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <ItemStatusBadge status={status} />
        {scheduleIssue ? (
          <p className="flex items-start gap-1 text-xs font-semibold">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-cta" />
            {SCHEDULE_ISSUE_TH[scheduleIssue]}
          </p>
        ) : null}
      </div>
    </li>
  );
}
