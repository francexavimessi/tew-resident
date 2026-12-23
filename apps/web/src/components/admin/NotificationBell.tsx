'use client';

import {
  type NotificationItem,
  notificationsPageSchema,
} from '@tew-resident/shared/schemas/notifications';
import { Bell } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState } from 'react';

import { FormError } from '@/components/forms/FormError';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { apiRequest } from '@/lib/api/client';
import { type ApiError, toApiError } from '@/lib/api/error';
import { useDisclosure } from '@/lib/use-disclosure';

import { MarkAllReadButton } from './MarkAllReadButton';
import { NotificationItems } from './NotificationItems';
import { useUnreadCount } from './unread-count';

const SHOWN = 8;

type List = { items: readonly NotificationItem[] } | { error: ApiError } | null;

/** The bell of the back office: how many notifications are unread, and the latest of them (AC-32). */
export function NotificationBell() {
  const router = useRouter();
  const { count, news } = useUnreadCount();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const { isOpen, setOpen, rootProps } = useDisclosure(root, button);
  const [list, setList] = useState<List>(null);
  const panelId = useId();
  const unread = count ?? 0;

  async function load() {
    setList(null);
    try {
      const { items } = await apiRequest('GET', `/api/admin/notifications?pageSize=${SHOWN}`, {
        schema: notificationsPageSchema,
      });
      setList({ items });
    } catch (error) {
      setList({ error: toApiError(error) });
    }
  }

  function toggle() {
    setOpen(!isOpen);
    if (!isOpen) void load();
  }

  return (
    <div ref={root} {...rootProps} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        aria-label={unread > 0 ? `การแจ้งเตือน ยังไม่อ่าน ${unread} รายการ` : 'การแจ้งเตือน'}
        onClick={toggle}
        className="relative flex size-11 items-center justify-center rounded-full border border-line bg-surface text-ink hover:bg-primary-tint"
      >
        <Bell aria-hidden="true" className="size-5" />
        {unread > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -top-1 -right-1 min-w-5 rounded-full bg-cta px-1 text-center text-xs leading-5 font-bold text-white"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        ) : null}
      </button>
      <span role="status" data-testid="bell-news" className="sr-only">
        {news}
      </span>
      {isOpen ? (
        <section
          id={panelId}
          aria-label="การแจ้งเตือนล่าสุด"
          className="fixed inset-x-2 top-16 z-40 max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-2xl border border-line bg-surface p-2 shadow-[0_6px_24px_rgb(23_37_61/0.14)] sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-1 sm:w-96"
        >
          {list === null ? (
            <div role="status" className="space-y-2 p-2">
              <span className="sr-only">กำลังโหลด</span>
              <Skeleton className="h-10" />
              <Skeleton className="h-10" />
            </div>
          ) : 'error' in list ? (
            <div className="space-y-2 p-2">
              <FormError error={list.error} />
              <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
                ลองใหม่
              </Button>
            </div>
          ) : list.items.length === 0 ? (
            <p className="px-3 py-4 text-sm text-ink-muted">ยังไม่มีการแจ้งเตือน</p>
          ) : (
            <NotificationItems items={list.items} onLeave={() => setOpen(false)} />
          )}
          <div className="mt-1 flex flex-wrap items-start justify-between gap-2 border-t border-line pt-2">
            <Link
              href="/admin/notifications"
              prefetch={false}
              onClick={() => setOpen(false)}
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
            >
              ดูทั้งหมด
            </Link>
            {unread > 0 ? (
              <MarkAllReadButton
                onDone={() => {
                  // This button is about to go.
                  button.current?.focus();
                  // The page behind may list them too.
                  router.refresh();
                  void load();
                }}
              />
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
