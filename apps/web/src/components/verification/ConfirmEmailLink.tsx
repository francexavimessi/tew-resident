'use client';

import { type Confirmation, confirmationSchema } from '@tew-resident/shared/schemas/verification';
import { Link2Off, LoaderCircle, MailQuestion, RotateCw } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { BookingResult } from '@/components/booking/BookingResult';
import { ContactButtons } from '@/components/contact/ContactButtons';
import { Button, buttonVariants } from '@/components/ui/button';
import { Notice } from '@/components/ui/notice';
import { apiRequest } from '@/lib/api/client';
import { type ApiError, toApiError } from '@/lib/api/error';
import type { DormContact } from '@/lib/contact';
import type { MoveInRange } from '@/lib/move-in';
import { goTo } from '@/lib/navigate';
import { clearPending, type PendingKind } from '@/lib/pending-request';
import { useFragmentToken } from '@/lib/use-fragment-token';

/** One request per token, also when an effect runs twice: the second would find it used up. */
const requests = new Map<string, Promise<Confirmation>>();

function confirmLink(token: string): Promise<Confirmation> {
  const running = requests.get(token);
  if (running) return running;
  const request = apiRequest('POST', '/api/public/verifications/confirm-link', {
    body: { token },
    schema: confirmationSchema,
  });
  requests.set(token, request);
  // A failure can be tried again. A link that was used is refused by the API, not by this page.
  request.catch(() => requests.delete(token));
  return request;
}

/** What the link was for. Null when the outcome does not say: a page that waits finds out itself. */
function kindOf(outcome: Confirmation['outcome']): PendingKind | null {
  if (outcome.includes('VISIT') || outcome === 'SLOT_FULL') return 'visit';
  return outcome.includes('BOOKING') || outcome === 'DEPOSIT_SLIP_REQUIRED' ? 'booking' : null;
}

const ways = (
  <div className="flex flex-wrap gap-2">
    <Link href="/my/bookings" className={buttonVariants()}>
      ดูการจองของฉัน
    </Link>
    <Link href="/rooms?available=1" className={buttonVariants({ variant: 'secondary' })}>
      ดูห้องว่าง
    </Link>
  </div>
);

export interface ConfirmEmailLinkProps {
  requiresSlip?: boolean;
  visitsEnabled?: boolean;
  moveIn: MoveInRange;
  contact: DormContact;
}

/**
 * /verify#token=…, the link of a verification email (AC-46). It confirms by itself: a mail scanner
 * or a link preview that fetches the page never gets the token, which is after the #, and runs no
 * script. The API uses a link once; opening it again explains itself.
 */
export function ConfirmEmailLink({
  requiresSlip = false,
  visitsEnabled = false,
  moveIn,
  contact,
}: ConfirmEmailLinkProps) {
  const token = useFragmentToken('token');
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState<
    { token: string; round: number } & ({ confirmation: Confirmation } | { error: ApiError })
  >();

  useEffect(() => {
    if (!token) return;
    let isGone = false;
    confirmLink(token).then(
      (confirmation) => {
        // Also for the page that waits in this browser, or that LINE closed.
        const kind = kindOf(confirmation.outcome);
        if (kind) clearPending(kind);
        if (confirmation.outcome === 'EMAIL_VERIFIED') {
          clearPending('lookup');
          void goTo('/my/bookings');
        } else if (!isGone) setAnswer({ token, round, confirmation });
      },
      (error: unknown) => {
        if (!isGone) setAnswer({ token, round, error: toApiError(error) });
      },
    );
    return () => {
      isGone = true;
    };
  }, [token, round]);

  if (token === null) {
    return (
      <Notice icon={MailQuestion} title="เปิดลิงก์จากอีเมลอีกครั้ง">
        <p>หน้านี้ใช้ยืนยันอีเมลจากลิงก์ที่เราส่งให้ กรุณากลับไปที่อีเมลแล้วกดลิงก์อีกครั้ง หรือใช้รหัส 6 หลักในหน้าที่ขอไว้</p>
        {ways}
      </Notice>
    );
  }
  if (!answer || answer.token !== token || answer.round !== round) {
    return (
      <div className="flex items-center gap-3 text-ink">
        <LoaderCircle aria-hidden="true" className="size-6 text-primary motion-safe:animate-spin" />
        <p role="status" className="font-semibold">
          กำลังยืนยันอีเมล…
        </p>
        <noscript>หน้านี้ต้องใช้ JavaScript หรือกรอกรหัส 6 หลักในหน้าที่ขอไว้แทน</noscript>
      </div>
    );
  }
  if ('confirmation' in answer) {
    return (
      <BookingResult
        confirmation={answer.confirmation}
        room={null}
        requiresSlip={requiresSlip}
        visitsEnabled={visitsEnabled}
        moveIn={moveIn}
        contact={contact}
      />
    );
  }
  const { error } = answer;
  // 400: not a token at all. 404: replaced by a newer email, or deleted. 410: used, or too old.
  if ([400, 404, 410].includes(error.status)) {
    return (
      <Notice icon={Link2Off} title="ลิงก์นี้ใช้ไม่ได้แล้ว" isResult>
        <p>
          ถ้าคุณกดลิงก์นี้ไปแล้ว อีเมลได้รับการยืนยันแล้ว ดูผลได้ที่ “การจองของฉัน” ถ้าขอรหัสใหม่ไว้ ให้ใช้อีเมลฉบับล่าสุด ถ้าเกิน
          24 ชั่วโมง กรุณาส่งคำขอใหม่
        </p>
        {ways}
        <ContactButtons {...contact} />
      </Notice>
    );
  }
  return (
    <Notice icon={RotateCw} title="ยังยืนยันไม่สำเร็จ" isResult>
      <p>{error.message}</p>
      <Button type="button" onClick={() => setRound((count) => count + 1)}>
        ลองใหม่
      </Button>
    </Notice>
  );
}
