'use client';

import { formatThaiDateTime } from '@tew-resident/shared/dates';
import {
  type NotificationItem,
  unreadCountSchema,
} from '@tew-resident/shared/schemas/notifications';
import Link from 'next/link';
import { useState } from 'react';

import { notificationPath } from '@/lib/admin-pages';
import { apiRequest } from '@/lib/api/client';
import { cn } from '@/lib/utils';

import { useUnreadCount } from './unread-count';

const itemClass =
  'block w-full rounded-xl px-3 py-2.5 text-left text-sm text-ink hover:bg-primary-tint';

export interface NotificationItemsProps {
  items: readonly NotificationItem[];
  /** After a press on an item that opens a page. */
  onLeave?: () => void;
}

/**
 * Notifications, each marked read when it is opened. One whose page is not part of this site, or
 * does not exist yet, opens nothing and says so.
 */
export function NotificationItems({ items, onLeave }: NotificationItemsProps) {
  const { change } = useUnreadCount();
  const [readIds, setReadIds] = useState<ReadonlySet<string>>(new Set());
  const [stuckId, setStuckId] = useState<string | null>(null);

  function markRead({ id, readAt }: NotificationItem) {
    if (readAt !== null || readIds.has(id)) return;
    setReadIds((ids) => new Set(ids).add(id));
    change(() =>
      apiRequest('POST', `/api/admin/notifications/${id}/read`, { schema: unreadCountSchema }),
    ).catch(() => {
      // Still unread, then. The page it opens matters more than this mark.
      setReadIds((ids) => new Set([...ids].filter((other) => other !== id)));
    });
  }

  return (
    <ul role="list" className="space-y-1">
      {items.map((item) => {
        const path = notificationPath(item.linkPath);
        const isUnread = item.readAt === null && !readIds.has(item.id);
        const body = (
          <>
            <span className={cn('block break-words', isUnread && 'font-semibold')}>
              {isUnread ? (
                <span className="mr-1.5 inline-block rounded-full bg-primary px-2 align-middle text-xs leading-5 font-semibold text-white">
                  ใหม่
                </span>
              ) : null}
              {item.title}
            </span>{' '}
            <span className="block text-xs text-ink-muted">
              {formatThaiDateTime(item.createdAt)}
            </span>
          </>
        );
        return (
          <li key={item.id}>
            {path === null ? (
              <>
                <button
                  type="button"
                  className={itemClass}
                  onClick={() => {
                    markRead(item);
                    setStuckId(item.id);
                  }}
                >
                  {body}
                </button>
                <p role="status" className="px-3 text-xs text-ink-muted">
                  {stuckId === item.id
                    ? 'รายการนี้ยังเปิดจากที่นี่ไม่ได้ เพราะหน้าที่เกี่ยวข้องยังไม่เปิดใช้งาน'
                    : null}
                </p>
              </>
            ) : (
              <Link
                href={path}
                prefetch={false}
                className={itemClass}
                onClick={() => {
                  markRead(item);
                  onLeave?.();
                }}
              >
                {body}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}
