import Link from 'next/link';

import { bookHref } from '@/components/floor-plan/PublicRoomLink';
import { TipBox } from '@/components/ui/TipBox';

const linkClass =
  'inline-flex min-h-11 items-center font-semibold underline underline-offset-4 whitespace-nowrap';

/** A viewing holds no room (AC-55), said before and after it is made, with the way to one that does. */
export function NoLockNotice({ roomNumbers = [] }: { roomNumbers?: readonly string[] }) {
  return (
    <TipBox title="นัดดูห้องไม่ล็อกห้อง">
      <p>ถ้าอยากล็อกห้อง ให้กดจอง ระหว่างรอวันนัด คนอื่นยังจองห้องนี้ได้</p>
      <p className="flex flex-wrap gap-x-4">
        {roomNumbers.length === 0 ? (
          <Link href="/rooms?available=1" className={linkClass}>
            ดูห้องว่างเพื่อจอง
          </Link>
        ) : (
          roomNumbers.map((number) => (
            <Link key={number} href={bookHref(number)} prefetch={false} className={linkClass}>
              {roomNumbers.length === 1 ? 'จองห้องนี้' : `จองห้อง ${number}`}
            </Link>
          ))
        )}
      </p>
    </TipBox>
  );
}
