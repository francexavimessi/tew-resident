'use client';

import { formatThaiDateTime } from '@tew-resident/shared/dates';
import { type BookerVisit, bookerVisitSchema } from '@tew-resident/shared/schemas/booker';

import { CancelDialog } from './CancelDialog';
import { contactFact, EndNote, ItemFacts } from './ItemFacts';
import { ItemStatusBadge } from './ItemStatusBadge';

export interface VisitCardProps {
  visit: BookerVisit;
  serverNow: number;
  onChanged: (message: string) => void;
  onStale: () => void;
}

/** One viewing of the booker. It can be cancelled until it begins. */
export function VisitCard({ visit, serverNow, onChanged, onStale }: VisitCardProps) {
  const { id, status, startsAt, roomNumbers } = visit;
  const isOpen = status === 'REQUESTED' || status === 'CONFIRMED';
  const canCancel = isOpen && Date.parse(startsAt) > serverNow;
  const when = formatThaiDateTime(startsAt);
  const headingId = `visit-${id}`;
  return (
    <article aria-labelledby={headingId} className="space-y-3 rounded-2xl bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={headingId} className="text-lg font-semibold text-ink">
          นัดดูห้อง {when}
        </h3>
        <ItemStatusBadge status={status} />
      </div>
      {status === 'REQUESTED' ? <p className="text-sm text-ink">หอพักจะยืนยันนัดทางอีเมล</p> : null}
      <EndNote cancelledBy={visit.cancelledBy} reason={visit.reason} />
      <ItemFacts facts={[['ห้อง', roomNumbers.join(', ') || '–'], contactFact(visit.contact)]} />
      {canCancel ? (
        <CancelDialog
          title="ยกเลิกนัดดูห้อง"
          path={`/api/booker/visits/${id}/cancel`}
          schema={bookerVisitSchema}
          isCancelledIn={({ visits }) =>
            visits.some((item) => item.id === id && item.status === 'CANCELLED')
          }
          onCancelled={() => onChanged('ยกเลิกนัดดูห้องแล้ว')}
          onStale={onStale}
        >
          <p>นัดวันที่ {when} จะถูกยกเลิก และเวลานี้จะเปิดให้คนอื่นนัดได้</p>
        </CancelDialog>
      ) : null}
    </article>
  );
}
