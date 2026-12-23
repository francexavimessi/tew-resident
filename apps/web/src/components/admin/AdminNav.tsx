'use client';

import { Globe, Menu } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useId, useState } from 'react';

import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ADMIN_SECTIONS } from '@/lib/admin-pages';
import { cn } from '@/lib/utils';

/** /admin is the start of every other path, so it is only current itself. */
function currentOf(href: string, pathname: string): 'page' | 'true' | undefined {
  if (pathname === href) return 'page';
  return href !== '/admin' && pathname.startsWith(`${href}/`) ? 'true' : undefined;
}

const rowClass = 'flex min-h-11 items-center gap-3 rounded-lg px-3 text-[15px]';

/** The menu of the back office. Sections that do not exist yet are named, but are no links. */
export function AdminNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const laterId = useId();
  const later = ADMIN_SECTIONS.filter(({ isReady }) => !isReady);
  return (
    <nav aria-label="เมนูหลังบ้าน">
      <ul role="list" className="space-y-0.5">
        {ADMIN_SECTIONS.filter(({ isReady }) => isReady).map(({ href, label, icon: Icon }) => {
          const current = currentOf(href, pathname);
          return (
            <li key={href}>
              <Link
                href={href}
                prefetch={false}
                aria-current={current}
                onClick={onNavigate}
                className={cn(
                  rowClass,
                  'focus-visible:outline-white',
                  current ? 'bg-primary font-semibold text-white' : 'text-white hover:bg-white/10',
                )}
              >
                <Icon aria-hidden="true" className="size-5 shrink-0" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
      {later.length > 0 ? (
        <>
          <p id={laterId} className="mt-5 mb-1 px-3 text-xs font-semibold text-primary-tint">
            เร็ว ๆ นี้
          </p>
          <ul role="list" aria-labelledby={laterId}>
            {later.map(({ href, label, icon: Icon }) => (
              <li key={href} className={cn(rowClass, 'min-h-9 text-sm text-primary-tint')}>
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {label}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <div className="mt-5 border-t border-white/20 pt-2">
        <Link
          href="/"
          prefetch={false}
          className={cn(
            rowClass,
            'text-sm text-white hover:bg-white/10 focus-visible:outline-white',
          )}
        >
          <Globe aria-hidden="true" className="size-4 shrink-0" />
          ดูหน้าเว็บของหอพัก
        </Link>
      </div>
    </nav>
  );
}

/** Opens the menu below 1024px, where there is no sidebar. */
export function AdminMenuButton() {
  const pathname = usePathname();
  // The page it was opened on: on any other page it is closed.
  const [openOn, setOpenOn] = useState<string | null>(null);
  return (
    <Dialog open={openOn === pathname} onOpenChange={(open) => setOpenOn(open ? pathname : null)}>
      <DialogTrigger className="flex size-11 shrink-0 items-center justify-center rounded-lg text-ink hover:bg-primary-tint lg:hidden">
        <Menu aria-hidden="true" className="size-6" />
        <span className="sr-only">เมนู</span>
      </DialogTrigger>
      <DialogContent variant="drawer" aria-describedby={undefined} closeLabel="ปิดเมนู">
        <DialogTitle className="px-6 pt-4 pb-3 text-lg font-semibold">เมนูหลังบ้าน</DialogTitle>
        <div className="px-3 pb-6">
          <AdminNav onNavigate={() => setOpenOn(null)} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
