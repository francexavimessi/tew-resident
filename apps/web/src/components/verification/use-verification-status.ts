import {
  type VerificationStatus,
  verificationStatusSchema,
} from '@tew-resident/shared/schemas/verification';
import { type RefObject, useEffect, useEffectEvent } from 'react';

import { apiRequest } from '@/lib/api/client';
import { isNotFound } from '@/lib/api/error';

/** What `status` says once the email is proven. */
export type ElsewhereOutcome = Extract<VerificationStatus, { status: 'VERIFIED' }>['outcome'];

export const readStatus = (verificationId: string) =>
  apiRequest('GET', `/api/public/verifications/${verificationId}/status`, {
    schema: verificationStatusSchema,
  });

const MINUTE = 60_000;
const FAST_MS = 5000;
const FAST_FOR = 5 * MINUTE;
const SLOW_MS = 15_000;
const STOP_AFTER = 60 * MINUTE;
const MAX_BACK_OFF = 8;

/**
 * Finds out that the link of the email was opened somewhere else (AC-46). It asks every 5 seconds
 * at first and every 15 seconds later, more slowly after errors, for an hour at most, and only while
 * the page is visible. Coming back to the page asks at once, however long it took.
 */
export function useVerificationStatus(
  /** Null: do not ask. */
  verificationId: string | null,
  /** While true, answers are not wanted: this page is confirming the code itself. */
  isPaused: RefObject<boolean>,
  onVerified: (outcome: ElsewhereOutcome) => void,
): void {
  const verified = useEffectEvent(onVerified);
  useEffect(() => {
    if (verificationId === null) return;
    const id = verificationId;
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isOver = false;
    let isAsking = false;
    let failures = 0;

    function schedule() {
      clearTimeout(timer);
      const age = Date.now() - startedAt;
      if (isOver || age > STOP_AFTER || document.visibilityState !== 'visible') return;
      const wait = age < FAST_FOR ? FAST_MS : SLOW_MS;
      timer = setTimeout(() => void ask(), wait * Math.min(2 ** failures, MAX_BACK_OFF));
    }
    async function ask() {
      clearTimeout(timer);
      if (isOver || isAsking) return;
      isAsking = true;
      try {
        const answer = isPaused.current ? null : await readStatus(id);
        failures = 0;
        // Read again: the code may have been sent while this was on its way.
        if (answer?.status === 'VERIFIED' && !isPaused.current && !isOver) {
          isOver = true;
          verified(answer.outcome);
        }
      } catch (error) {
        failures += 1;
        // The form was deleted after a day. The page says so when somebody sends a code.
        if (isNotFound(error)) isOver = true;
      } finally {
        isAsking = false;
        schedule();
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void ask();
      else clearTimeout(timer);
    };
    document.addEventListener('visibilitychange', onVisibility);
    schedule();
    return () => {
      isOver = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [verificationId, isPaused]);
}
