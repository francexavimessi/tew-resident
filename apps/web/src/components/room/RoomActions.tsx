import Link from 'next/link';

import { ContactButtons } from '@/components/contact/ContactButtons';
import { bookHref, visitHref } from '@/components/floor-plan/PublicRoomLink';
import { buttonVariants } from '@/components/ui/button';
import type { RoomStatus } from '@/lib/api/public-types';
import { cn } from '@/lib/utils';

export interface RoomActionsProps {
  roomNumber: string;
  status: RoomStatus;
  phone: string | null;
  lineUrl: string | null;
  /** `features.visitsEnabled` */
  visitsEnabled: boolean;
}

/**
 * The actions of the price card beside the room page from 1024px: "จองห้องนี้" for an available
 * room only, with "นัดดูห้อง" while the dorm takes viewings (AC-57), else a way to the free rooms;
 * then call and LINE. Phones get StickyActionBar instead,
 * so each screen shows the booking button once.
 */
export function RoomActions({
  roomNumber,
  status,
  phone,
  lineUrl,
  visitsEnabled,
}: RoomActionsProps) {
  return (
    <div className="hidden flex-col gap-2 lg:flex">
      {status === 'AVAILABLE' ? (
        <>
          <Link
            href={bookHref(roomNumber)}
            prefetch={false}
            className={cn(buttonVariants({ variant: 'cta', size: 'lg' }), 'w-full')}
          >
            จองห้องนี้
          </Link>
          {visitsEnabled ? (
            <Link
              href={visitHref(roomNumber)}
              prefetch={false}
              className={cn(buttonVariants({ variant: 'secondary', size: 'lg' }), 'w-full')}
            >
              นัดดูห้อง
            </Link>
          ) : null}
        </>
      ) : (
        <>
          <p className="rounded-xl bg-status-occupied-bg px-3 py-2 text-center text-sm text-status-occupied-ink">
            ห้องนี้จองไม่ได้ตอนนี้
          </p>
          <Link
            href="/rooms?available=1"
            className={cn(buttonVariants({ variant: 'primary', size: 'lg' }), 'w-full')}
          >
            ดูห้องว่างอื่น
          </Link>
        </>
      )}
      <ContactButtons phone={phone} lineUrl={lineUrl} className="[&>a]:flex-1" />
    </div>
  );
}
