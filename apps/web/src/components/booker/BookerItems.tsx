'use client';

import type { BookerItems as Items } from '@tew-resident/shared/schemas/booker';
import type { PaymentInfo } from '@tew-resident/shared/schemas/payment-info';
import type { BookerSessionInfo } from '@tew-resident/shared/schemas/verification';
import { LogOut } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { z } from 'zod';

import { BookingCard } from '@/components/booking/BookingCard';
import { ContactButtons } from '@/components/contact/ContactButtons';
import { PaymentDetails } from '@/components/payment/PaymentDetails';
import { EmptyState } from '@/components/states/EmptyState';
import { Button, buttonVariants } from '@/components/ui/button';
import { apiRequest } from '@/lib/api/client';
import { isUnauthenticated } from '@/lib/api/error';
import type { DormContact } from '@/lib/contact';
import { goTo } from '@/lib/navigate';
import { clearPending } from '@/lib/pending-request';
import { useRefreshOnReturn } from '@/lib/use-refresh-on-return';

import { LookupForm } from './LookupForm';
import { VisitCard } from './VisitCard';

/** What the server read with the booker session. */
export interface BookerView {
  session: BookerSessionInfo;
  items: Items;
  /** When it read it, by its own clock, in milliseconds. */
  serverNow: number;
  payment: PaymentInfo | null;
}

export interface BookerItemsProps extends BookerView {
  siteKey: string;
  contact: DormContact;
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-xl font-semibold text-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Ends the booker session on this device; bookers on a shared phone or computer need it. */
function BookerLogout() {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  async function logOut() {
    if (state === 'busy') return;
    setState('busy');
    try {
      await apiRequest('POST', '/api/booker/logout', { schema: z.null() });
    } catch (error) {
      if (!isUnauthenticated(error)) return setState('failed');
    }
    await goTo('/my/bookings');
  }
  return (
    <div>
      <Button type="button" variant="secondary" onClick={() => void logOut()}>
        <LogOut aria-hidden="true" />
        {state === 'busy' ? 'กำลังออก…' : 'ออกจากระบบผู้จอง'}
      </Button>
      {state === 'failed' ? (
        <p role="alert" className="mt-1 text-sm font-semibold text-ink">
          ยังไม่ได้ออกจากระบบ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่
        </p>
      ) : null}
    </div>
  );
}

/** The bookings and viewings of a booker session (AC-12, AC-47, AC-48). */
export function BookerItems({
  session,
  items: { bookings, visits },
  serverNow,
  payment,
  siteKey,
  contact,
}: BookerItemsProps) {
  const router = useRouter();
  const [message, setMessage] = useState('');
  const [isLookingUp, setLookingUp] = useState(false);
  const isWhole = session.scope === 'EMAIL';
  useRefreshOnReturn();
  useEffect(() => {
    // The lookup that led here, when its link was opened instead of typing the code.
    if (isWhole) clearPending('lookup');
  }, [isWhole]);

  const shared = {
    serverNow,
    onStale: () => router.refresh(),
    onChanged: (done: string) => {
      setMessage(done);
      router.refresh();
    },
  };
  const paysNow = bookings.some(({ status }) => status === 'PENDING' || status === 'APPROVED');

  return (
    <div className="space-y-8">
      <div className="space-y-3 rounded-2xl bg-surface p-4">
        <p className="text-ink">
          {isWhole ? 'รายการของ ' : 'คุณเปิดจากลิงก์ในอีเมล จึงเห็นเฉพาะรายการนี้ของ '}
          <span className="inline-block max-w-full font-semibold wrap-break-word">
            {session.maskedEmail}
          </span>
        </p>
        <div className="flex flex-wrap gap-2">
          <BookerLogout />
          {isWhole ? null : (
            <Button type="button" variant="ghost" onClick={() => setLookingUp(true)}>
              ดูรายการทั้งหมดของอีเมลนี้
            </Button>
          )}
        </div>
        <p className="text-sm text-ink-muted">ถ้าใช้เครื่องร่วมกับคนอื่น กรุณาออกจากระบบเมื่อดูเสร็จ</p>
      </div>

      {isLookingUp ? (
        <div className="rounded-2xl bg-surface p-5">
          <LookupForm siteKey={siteKey} contact={contact} />
        </div>
      ) : null}

      <p role="status" className="font-semibold text-status-available-ink empty:hidden">
        {message}
      </p>

      {bookings.length === 0 && visits.length === 0 ? (
        <EmptyState
          title="ยังไม่มีรายการ"
          description="การจองและนัดดูห้องในช่วง 180 วันที่ผ่านมาจะแสดงที่นี่"
          action={
            <Link href="/rooms?available=1" className={buttonVariants()}>
              ดูห้องว่าง
            </Link>
          }
        />
      ) : null}

      {bookings.length > 0 ? (
        <Section id="bookings-heading" title="การจอง">
          {bookings.map((booking) => (
            <BookingCard key={booking.id} booking={booking} {...shared} />
          ))}
        </Section>
      ) : null}

      {paysNow ? (
        <Section id="payment-heading" title="บัญชีรับโอนของหอพัก">
          <div className="rounded-2xl bg-surface p-4">
            <PaymentDetails info={payment} contact={contact} />
          </div>
        </Section>
      ) : null}

      {visits.length > 0 ? (
        <Section id="visits-heading" title="นัดดูห้อง">
          {visits.map((visit) => (
            <VisitCard key={visit.id} visit={visit} {...shared} />
          ))}
        </Section>
      ) : null}

      <div>
        <p className="mb-2 text-sm text-ink-muted">มีคำถามเรื่องการจอง? ติดต่อหอพัก</p>
        <ContactButtons {...contact} />
      </div>
    </div>
  );
}
