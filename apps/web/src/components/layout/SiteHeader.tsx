import Image from 'next/image';
import Link from 'next/link';

import type { Person } from '@/lib/account-menu';
import type { MediaRef } from '@/lib/api/public-types';

import { SiteNav } from './SiteNav';
import { UserMenu } from './UserMenu';

export interface SiteHeaderProps {
  /** Dorm name from the site profile */
  dormName: string;
  logo?: MediaRef | null;
  /** See UserMenu. */
  person?: Person | undefined;
}

/** Header: logo and dorm name (home link), the links of SiteNav, and the user menu. */
export function SiteHeader({ dormName, logo, person }: SiteHeaderProps) {
  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-3 px-4 py-2">
        <Link
          href="/"
          className="flex min-w-0 flex-1 basis-32 items-center gap-2.5 rounded-lg py-1"
        >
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
        <nav aria-label="เมนูหลัก" className="ml-auto flex shrink-0 items-center">
          <SiteNav />
          <UserMenu person={person} />
        </nav>
      </div>
    </header>
  );
}
