import type { ReactNode } from 'react';

import { MAIN_CONTENT_ID, SkipLink } from '@/components/layout/SkipLink';
import { UserMenu } from '@/components/layout/UserMenu';
import type { Person } from '@/lib/account-menu';

import { AdminMenuButton, AdminNav } from './AdminNav';
import { NotificationBell } from './NotificationBell';
import { UnreadCountProvider } from './unread-count';

export interface AdminFrameProps {
  dormName: string;
  person: Person;
  /** Null when it could not be read: the bell asks by itself then. */
  unreadCount: number | null;
  children: ReactNode;
}

/** Frame of every page under /admin: the menu (a sidebar from 1024px), the bell and <main>. */
export function AdminFrame({ dormName, person, unreadCount, children }: AdminFrameProps) {
  return (
    <UnreadCountProvider initial={unreadCount}>
      <SkipLink />
      <div className="min-h-dvh lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]">
        <div className="hidden bg-sidebar text-white lg:block">
          <div className="sticky top-0 max-h-dvh overflow-y-auto px-3 py-5">
            <p className="mb-4 truncate px-3 font-heading text-[17px] font-semibold">{dormName}</p>
            <AdminNav />
          </div>
        </div>
        <div className="min-w-0">
          <header className="relative border-b border-line bg-surface">
            {/* With very large text the bell and the account go to a line of their own. */}
            <div className="flex flex-wrap items-center gap-2 px-2 py-2 sm:px-4 lg:px-6">
              <AdminMenuButton />
              <p className="min-w-0 flex-1 basis-24 truncate font-heading text-[15px] font-semibold text-ink">
                หลังบ้าน<span className="lg:hidden"> · {dormName}</span>
              </p>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <NotificationBell />
                <UserMenu person={person} />
              </div>
            </div>
          </header>
          <main id={MAIN_CONTENT_ID} tabIndex={-1} className="px-4 py-6 outline-none lg:px-6">
            {children}
          </main>
        </div>
      </div>
    </UnreadCountProvider>
  );
}
