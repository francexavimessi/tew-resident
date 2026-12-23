import type { AdminVisitDetail } from '@tew-resident/shared/schemas/visits';

import { Button } from '@/components/ui/button';

export type VisitOutcome = 'ATTENDED' | 'NO_SHOW';

export interface VisitOutcomeButtonsProps {
  visit: Pick<AdminVisitDetail, 'status' | 'hasStarted'>;
  onChoose: (outcome: VisitOutcome) => void;
}

/** Whether the visitor came (AC-56): once the slot has started, until there is a result. */
export function VisitOutcomeButtons({
  visit: { status, hasStarted },
  onChoose,
}: VisitOutcomeButtonsProps) {
  if (!hasStarted || (status !== 'REQUESTED' && status !== 'CONFIRMED')) return null;
  return (
    <>
      <Button type="button" onClick={() => onChoose('ATTENDED')}>
        มาแล้ว
      </Button>
      <Button type="button" variant="secondary" onClick={() => onChoose('NO_SHOW')}>
        ไม่มา
      </Button>
    </>
  );
}
