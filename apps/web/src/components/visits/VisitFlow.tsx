'use client';

import type { Confirmation } from '@tew-resident/shared/schemas/verification';
import { useState } from 'react';

import { FlowStep } from '@/components/verification/FlowStep';
import type { ElsewhereOutcome } from '@/components/verification/use-verification-status';
import { VerifyEmailStep } from '@/components/verification/VerifyEmailStep';
import type { DormContact } from '@/lib/contact';
import { usePendingRequest } from '@/lib/pending-request';
import { isFree, type VisitOptions } from '@/lib/visit-options';

import { NoVisits, type NoVisitsReason } from './NoVisits';
import { useVisitOptions } from './use-visit-options';
import { VisitForm } from './VisitForm';
import { VisitConfirmedElsewhere, VisitResult } from './VisitResult';

export interface VisitFlowProps {
  options: VisitOptions;
  /** `features.visitsEnabled` */
  isEnabled: boolean;
  /** ?room= of the link, if it can be a room number. */
  room?: string | undefined;
  siteKey: string;
  contact: DormContact;
}

type Result =
  | { kind: 'confirmed'; confirmation: Confirmation }
  | { kind: 'elsewhere'; outcome: ElsewhereOutcome };

function whyNot({ rooms, slots }: VisitOptions, isEnabled: boolean): NoVisitsReason | null {
  if (!isEnabled) return 'OFF';
  if (rooms.length === 0) return 'NO_ROOMS';
  return slots.some(isFree) ? null : 'NO_SLOTS';
}

/**
 * A viewing without an account (AC-55): form → code from the email → result, on one page. A reload,
 * or a phone that closed the page while the email was read, comes back to the same step
 * (lib/pending-request.ts), whatever is on offer by then.
 */
export function VisitFlow({ options: initial, isEnabled, room, siteKey, contact }: VisitFlowProps) {
  const { options, reload } = useVisitOptions(initial);
  const [pending, setPending] = usePendingRequest('visit');
  const [result, setResult] = useState<Result | null>(null);
  // As the page was opened: a form that somebody is filling in is not taken away.
  const [reason] = useState(() => whyNot(initial, isEnabled));

  function finish(next: Result) {
    setResult(next);
    setPending(null);
  }

  if (result) {
    return (
      <div className="rounded-2xl bg-surface p-5">
        {result.kind === 'confirmed' ? (
          <VisitResult confirmation={result.confirmation} contact={contact} />
        ) : (
          <VisitConfirmedElsewhere
            outcome={result.outcome}
            contact={contact}
            onAgain={() => {
              setResult(null);
              void reload();
            }}
          />
        )}
      </div>
    );
  }
  return (
    <>
      {pending ? (
        <div className="rounded-2xl bg-surface p-5">
          <FlowStep number={2}>หอพักยังไม่ได้รับนัดจนกว่าจะยืนยันอีเมล</FlowStep>
          <VerifyEmailStep
            purpose="visit"
            request={pending}
            onConfirmed={(confirmation) => finish({ kind: 'confirmed', confirmation })}
            onConfirmedElsewhere={(outcome) => finish({ kind: 'elsewhere', outcome })}
            onResent={({ verificationId, maskedEmail }) =>
              setPending({ ...pending, verificationId, maskedEmail, codeSentAt: Date.now() })
            }
            onRestart={() => setPending(null)}
            restartLabel="แก้ไขอีเมลหรือข้อมูล"
            contact={contact}
          />
        </div>
      ) : null}
      {reason === null && options ? (
        // Only hidden during the second step: going back finds everything as it was.
        <div hidden={pending !== null} className="rounded-2xl bg-surface p-5">
          <FlowStep number={1}>ไม่ต้องสมัครสมาชิก</FlowStep>
          <VisitForm
            options={options}
            reload={reload}
            room={room}
            siteKey={siteKey}
            contact={contact}
            onRequested={setPending}
          />
        </div>
      ) : null}
      {reason !== null && !pending ? <NoVisits reason={reason} contact={contact} /> : null}
    </>
  );
}
