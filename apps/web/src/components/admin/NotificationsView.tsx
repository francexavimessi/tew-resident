'use client';

import type { NotificationsPage } from '@tew-resident/shared/schemas/notifications';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef } from 'react';

import { EmptyState } from '@/components/states/EmptyState';
import { buttonVariants } from '@/components/ui/button';

import { MarkAllReadButton } from './MarkAllReadButton';
import { NotificationItems } from './NotificationItems';
import { useUnreadCount } from './unread-count';

const pageHref = (page: number) => `/admin/notifications${page > 1 ? `?page=${page}` : ''}`;

/** /admin/notifications: one page of the list, with the ways to the others. */
export function NotificationsView({ list }: { list: NotificationsPage }) {
  const router = useRouter();
  const { count } = useUnreadCount();
  const heading = useRef<HTMLHeadingElement>(null);
  const { items, page, pageSize, total } = list;
  const lastPage = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="max-w-3xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold text-ink outline-none">
          การแจ้งเตือน
        </h1>
        {count === null || count > 0 ? (
          <MarkAllReadButton
            onDone={() => {
              // This button is about to go.
              heading.current?.focus();
              router.refresh();
            }}
          />
        ) : null}
      </div>
      {items.length === 0 ? (
        <EmptyState
          title={total === 0 ? 'ยังไม่มีการแจ้งเตือน' : 'ไม่มีการแจ้งเตือนในหน้านี้'}
          description={total === 0 ? 'เมื่อมีการจองใหม่หรือผู้จองยกเลิก จะแสดงที่นี่และที่กระดิ่งด้านบน' : undefined}
          action={
            total === 0 ? undefined : (
              <Link href={pageHref(1)} className={buttonVariants({ variant: 'secondary' })}>
                ไปหน้าแรก
              </Link>
            )
          }
        />
      ) : (
        <div className="rounded-2xl border border-line bg-surface p-2">
          <NotificationItems items={items} />
        </div>
      )}
      {items.length > 0 && lastPage > 1 ? (
        <nav aria-label="หน้าของรายการ" className="mt-4 flex items-center justify-between gap-2">
          {page > 1 ? (
            <Link
              href={pageHref(page - 1)}
              prefetch={false}
              className={buttonVariants({ variant: 'secondary' })}
            >
              ใหม่กว่า
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-ink-muted">
            หน้า {page} จาก {lastPage}
          </span>
          {page < lastPage ? (
            <Link
              href={pageHref(page + 1)}
              prefetch={false}
              className={buttonVariants({ variant: 'secondary' })}
            >
              เก่ากว่า
            </Link>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </div>
  );
}
