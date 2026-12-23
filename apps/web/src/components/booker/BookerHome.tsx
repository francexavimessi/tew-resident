'use client';

import { bookerSessionSchema } from '@tew-resident/shared/schemas/verification';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { TipBox } from '@/components/ui/TipBox';
import { apiRequest } from '@/lib/api/client';
import { type ApiError, toApiError } from '@/lib/api/error';
import type { DormContact } from '@/lib/contact';
import { goTo } from '@/lib/navigate';
import { useFragmentToken } from '@/lib/use-fragment-token';

import { BookerItems, type BookerView } from './BookerItems';
import { LookupForm } from './LookupForm';

export interface BookerHomeProps {
  /** Null without a booker session. */
  view: BookerView | null;
  siteKey: string;
  contact: DormContact;
}

/**
 * /my/bookings: the items of the booker session, or the lookup that starts one. A manage link
 * (`#m=…`, AC-47) is exchanged for a session first; it can be opened again as long as its item goes on.
 */
export function BookerHome({ view, siteKey, contact }: BookerHomeProps) {
  const token = useFragmentToken('m');
  const [round, setRound] = useState(0);
  const [failure, setFailure] = useState<{ token: string; round: number; error: ApiError }>();
  const [hadSession, setHadSession] = useState(view !== null);
  if (view && !hadSession) setHadSession(true);

  useEffect(() => {
    if (!token) return;
    let isGone = false;
    apiRequest('POST', '/api/public/manage-links/exchange', {
      body: { token },
      schema: bookerSessionSchema,
    }).then(
      // A full load: nothing of an earlier session stays on the page.
      () => void goTo('/my/bookings'),
      (error: unknown) => {
        if (!isGone) setFailure({ token, round, error: toApiError(error) });
      },
    );
    return () => {
      isGone = true;
    };
  }, [token, round]);

  const error =
    failure && failure.token === token && failure.round === round ? failure.error : null;
  if (token && !error) {
    return (
      <p role="status" className="rounded-2xl bg-surface p-5 font-semibold text-ink">
        กำลังเปิดรายการของคุณ…
      </p>
    );
  }
  const isLinkDead = error !== null && [400, 404, 410].includes(error.status);

  return (
    <div className="space-y-6">
      {error ? (
        <div
          role="alert"
          className="space-y-2 rounded-xl border-2 border-cta bg-surface px-3 py-2.5 text-ink"
        >
          <p className="font-semibold">{error.message}</p>
          {isLinkDead ? (
            <p className="text-sm">ดูรายการของคุณได้ด้วยอีเมลที่ใช้จอง</p>
          ) : (
            <Button type="button" variant="secondary" onClick={() => setRound((n) => n + 1)}>
              ลองใหม่
            </Button>
          )}
        </div>
      ) : null}
      {view ? (
        <BookerItems {...view} siteKey={siteKey} contact={contact} />
      ) : (
        <>
          {hadSession ? (
            <TipBox title="หมดเวลาดูรายการแล้ว">
              <p>เพื่อความปลอดภัย กรุณายืนยันอีเมลอีกครั้งเพื่อดูรายการต่อ</p>
            </TipBox>
          ) : null}
          <div className="rounded-2xl bg-surface p-5">
            <LookupForm siteKey={siteKey} contact={contact} />
          </div>
          <p className="text-sm text-ink-muted">
            หน้านี้สำหรับผู้ที่จองหรือนัดดูห้อง ไม่ต้องมีบัญชี ถ้าคุณเข้าอยู่แล้ว ใช้บัญชีผู้อาศัยแทน{' '}
            <Link href="/login" className="font-semibold text-primary underline underline-offset-4">
              เข้าสู่ระบบผู้อาศัย
            </Link>
          </p>
        </>
      )}
    </div>
  );
}
