import { DoorOpen } from 'lucide-react';
import Link from 'next/link';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { buttonVariants } from '@/components/ui/button';
import { TipBox } from '@/components/ui/TipBox';
import { telHref } from '@/lib/contact';

export interface ResidentLandingProps {
  fullName: string;
  roomNumber: string;
  /** From the site settings; null when not set. */
  phone: string | null;
  lineUrl: string | null;
  lineId: string | null;
}

/** The first /resident page: who, which room, and how to reach the dorm. T40 replaces it. */
export function ResidentLanding({
  fullName,
  roomNumber,
  phone,
  lineUrl,
  lineId,
}: ResidentLandingProps) {
  return (
    <div className="mx-auto w-full max-w-xl space-y-6 px-4 py-8">
      <h1 className="text-2xl font-semibold break-words text-ink">สวัสดี คุณ{fullName}</h1>

      <section aria-labelledby="room-heading" className="rounded-2xl bg-surface p-5">
        <DoorOpen aria-hidden="true" className="size-8 text-primary" />
        <h2 id="room-heading" className="mt-2 text-sm font-semibold text-ink-muted">
          ห้องของคุณ
        </h2>
        <p className="font-heading text-2xl font-semibold text-ink">ห้อง {roomNumber}</p>
        <TipBox className="mt-4">
          <p>บิล แจ้งซ่อม ประกาศของหอพัก จะเปิดให้ใช้ที่หน้านี้เร็ว ๆ นี้</p>
        </TipBox>
        <Link
          href="/my/account"
          prefetch={false}
          className={`${buttonVariants({ variant: 'primary' })} mt-4`}
        >
          บัญชีของฉัน
        </Link>
      </section>

      {telHref(phone) || lineUrl ? (
        <section aria-labelledby="contact-heading" className="rounded-2xl bg-surface p-5">
          <h2 id="contact-heading" className="text-lg font-semibold text-ink">
            ติดต่อหอพัก
          </h2>
          <ContactButtons phone={phone} lineUrl={lineUrl} lineId={lineId} className="mt-3" />
        </section>
      ) : null}
    </div>
  );
}
