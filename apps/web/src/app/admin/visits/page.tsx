import { VISIT_STATUSES } from '@tew-resident/shared/schemas/booker';
import { adminVisitsSchema } from '@tew-resident/shared/schemas/visits';
import { bangkokDayOf } from '@tew-resident/shared/visit-slots';
import type { Metadata } from 'next';

import { VisitAgenda } from '@/components/admin/VisitAgenda';
import { choiceParam } from '@/lib/admin-list';
import { apiGet } from '@/lib/api/server';
import { requirePageRole } from '@/lib/auth';
import { AGENDA_VIEWS, agendaDays, type AgendaPlace, dayParam } from '@/lib/visit-agenda';

export const metadata: Metadata = { title: 'นัดดูห้อง' };

type Query = Record<string, string | string[] | undefined>;

/**
 * Viewings of `?date=`, or of its week with `?view=week` (T32). `?id=` is the one that is open,
 * which the browser reads: a link from the bell opens it whatever day is shown.
 */
export default async function VisitsPage({ searchParams }: { searchParams: Promise<Query> }) {
  await requirePageRole(['ADMIN']);
  const query = await searchParams;
  const today = bangkokDayOf(new Date());
  const at: AgendaPlace = {
    day: dayParam(query.date, today),
    view: choiceParam(query.view, AGENDA_VIEWS) ?? 'day',
    status: choiceParam(query.status, VISIT_STATUSES),
  };
  const days = agendaDays(at);
  const asked = new URLSearchParams({
    from: days[0],
    to: days.at(-1) ?? days[0],
    ...(at.status && { status: at.status }),
  });
  const { visits } = await apiGet(`/api/admin/visits?${asked}`, adminVisitsSchema, {
    session: 'account',
  });
  return <VisitAgenda visits={visits} at={at} today={today} />;
}
