import {
  COPY_CANCEL_BEFORE_CONFIRM,
  COPY_FREE_BOOKING,
  COPY_VISIT_VIA_LINE,
} from '@tew-resident/shared/copy';
import { ShieldCheck } from 'lucide-react';

import { TipBox } from '@/components/ui/TipBox';

export interface ReassuranceStripProps {
  /** An https LINE URL (lineUrl() of the settings); without one the LINE promise is hidden. */
  lineUrl: string | null;
  /** P2 (AC-52): when a deposit slip is required, booking is not free, so that line goes. */
  requireDepositSlip?: boolean;
  className?: string;
}

/**
 * The booking promises under the price (spec A5): "จองฟรี ยังไม่ต้องโอนเงิน",
 * "ยกเลิกได้ก่อนแอดมินยืนยัน", "นัดดูห้องจริงได้ ทักมาทาง LINE". The wording lives in
 * @tew-resident/shared/copy and changes together with the booking rules it states.
 */
export function ReassuranceStrip({
  lineUrl,
  requireDepositSlip = false,
  className,
}: ReassuranceStripProps) {
  return (
    <TipBox icon={ShieldCheck} className={className}>
      <ul role="list" aria-label="จองกับเรา" className="space-y-0.5">
        {requireDepositSlip ? null : <li>{COPY_FREE_BOOKING}</li>}
        <li>{COPY_CANCEL_BEFORE_CONFIRM}</li>
        {lineUrl ? (
          <li>
            {COPY_VISIT_VIA_LINE.lead}{' '}
            <a
              href={lineUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${COPY_VISIT_VIA_LINE.link} (เปิดในแท็บใหม่)`}
              className="font-semibold underline underline-offset-2"
            >
              {COPY_VISIT_VIA_LINE.link}
            </a>
          </li>
        ) : null}
      </ul>
    </TipBox>
  );
}
