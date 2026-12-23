import Image from 'next/image';
import Link from 'next/link';

import type { MediaRef } from '@/lib/api/public-types';

export interface SiteHeaderProps {
  /** Dorm name from the site profile */
  dormName: string;
  logo?: MediaRef | null;
}

/** Public header: logo and dorm name (home link) and a link to the available rooms. */
export function SiteHeader({ dormName, logo }: SiteHeaderProps) {
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-2">
        <Link href="/" className="flex min-w-0 items-center gap-2.5 rounded-lg py-1">
          {logo ? (
            // alt="" because the dorm name right next to it already names the link
            <Image
              src={logo.src}
              alt=""
              width={32}
              height={32}
              className="size-8 shrink-0 rounded-lg object-cover"
            />
          ) : (
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary font-heading text-[15px] font-bold text-white"
            >
              {Array.from(dormName)[0]}
            </span>
          )}
          <span className="truncate font-heading text-[17px] font-semibold text-ink">
            {dormName}
          </span>
        </Link>
        <nav aria-label="เมนูหลัก" className="shrink-0">
          <Link
            href="/rooms"
            className="inline-flex h-11 items-center rounded-lg px-2 text-sm font-semibold text-primary hover:text-primary-hover"
          >
            ห้องว่าง
          </Link>
        </nav>
      </div>
    </header>
  );
}
