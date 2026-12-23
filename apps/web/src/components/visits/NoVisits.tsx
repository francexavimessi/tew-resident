import Link from 'next/link';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { buttonVariants } from '@/components/ui/button';
import type { DormContact } from '@/lib/contact';

const TITLES = {
  OFF: 'ยังไม่เปิดรับนัดดูห้องทางเว็บ',
  NO_ROOMS: 'ตอนนี้ไม่มีห้องว่างให้นัดดู',
  NO_SLOTS: 'ตอนนี้ไม่มีรอบนัดให้เลือก',
} as const;
export type NoVisitsReason = keyof typeof TITLES;

/** In place of the form when nothing can be chosen. */
export function NoVisits({ reason, contact }: { reason: NoVisitsReason; contact: DormContact }) {
  return (
    <section aria-labelledby="no-visits" className="space-y-3 rounded-2xl bg-surface p-5 text-ink">
      <h2 id="no-visits" className="text-lg font-semibold">
        {TITLES[reason]}
      </h2>
      <p>
        {reason === 'NO_ROOMS'
          ? 'ติดต่อหอพักเพื่อสอบถามห้องที่กำลังจะว่างได้'
          : 'ติดต่อหอพักเพื่อนัดเวลาดูห้องได้โดยตรง'}
      </p>
      <ContactButtons {...contact} />
      <Link href="/rooms" className={buttonVariants({ variant: 'ghost', className: '-ml-5' })}>
        ดูห้องทั้งหมด
      </Link>
    </section>
  );
}
