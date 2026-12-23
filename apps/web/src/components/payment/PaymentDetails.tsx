import type { PaymentInfo } from '@tew-resident/shared/schemas/payment-info';

import { ContactButtons } from '@/components/contact/ContactButtons';
import type { DormContact } from '@/lib/contact';

import { CopyButton } from './CopyButton';

export interface PaymentDetailsProps {
  /** Of GET /api/booker/payment-info or /api/my/payment-info. Null when it could not be loaded. */
  info: PaymentInfo | null;
  contact: DormContact;
}

/** The number as the dorm writes it, and a button that copies its digits only. */
function NumberRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-ink-muted">{label}</dt>
      <dd className="space-y-1.5">
        <p className="font-heading text-xl font-semibold break-all text-ink select-all">{value}</p>
        <CopyButton value={value.replace(/[\s-]/g, '')} what={label} />
      </dd>
    </div>
  );
}

/** Where to transfer money to (AC-44). For signed-in residents and booker sessions only. */
export function PaymentDetails({ info, contact }: PaymentDetailsProps) {
  if (!info?.configured) {
    return (
      <div className="space-y-2">
        <p className="text-ink">
          {info ? 'หอพักยังไม่ได้ใส่บัญชีรับโอนไว้ที่นี่' : 'โหลดบัญชีรับโอนไม่สำเร็จ'} กรุณาติดต่อหอพักก่อนโอนเงิน
        </p>
        <ContactButtons {...contact} />
      </div>
    );
  }
  const { accountName, bankName, accountNumber, promptpayId, qrUrl } = info;
  return (
    <div className="space-y-4">
      <dl className="space-y-3">
        {bankName ? (
          <div>
            <dt className="text-sm text-ink-muted">ธนาคาร</dt>
            <dd className="font-semibold text-ink">{bankName}</dd>
          </div>
        ) : null}
        {accountName ? (
          <div>
            <dt className="text-sm text-ink-muted">ชื่อบัญชี</dt>
            <dd className="font-semibold text-ink">{accountName}</dd>
          </div>
        ) : null}
        {accountNumber ? <NumberRow label="เลขบัญชี" value={accountNumber} /> : null}
        {promptpayId ? <NumberRow label="พร้อมเพย์" value={promptpayId} /> : null}
      </dl>
      {qrUrl ? (
        <div>
          {/* Private: the image optimizer has no session, and must not cache it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={qrUrl}
            alt="QR สำหรับโอนเงินให้หอพัก"
            width={220}
            height={220}
            loading="lazy"
            className="h-auto w-55 max-w-full rounded-xl border border-line bg-white p-2"
          />
          <a
            href={qrUrl}
            download="payment-qr.png"
            className="inline-flex min-h-11 items-center text-sm font-semibold text-primary underline underline-offset-4"
          >
            บันทึกรูป QR ไว้สแกนในแอปธนาคาร
          </a>
        </div>
      ) : null}
      <p className="text-sm text-ink">ตรวจชื่อบัญชีให้ตรงกับด้านบนก่อนโอนทุกครั้ง</p>
    </div>
  );
}
