'use client';

import { unreadCountSchema } from '@tew-resident/shared/schemas/notifications';
import {
  createContext,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';

/** How often the bell asks for the number of unread notifications (AC-32). */
export const POLL_MS = 30_000;

type Answer = Promise<{ unreadCount: number }>;

interface UnreadCount {
  /** Null while it is not known. */
  count: number | null;
  /** For a live region: changes only when something new has come. */
  news: string;
  /** Runs a request that marks notifications read, and shows the count it answers with. */
  change: (request: () => Answer) => Promise<void>;
}

const Context = createContext<UnreadCount | null>(null);

export function useUnreadCount(): UnreadCount {
  const value = use(Context);
  if (!value) throw new Error('useUnreadCount needs an UnreadCountProvider');
  return value;
}

/**
 * The number of unread notifications, for the bell and the page that lists them. It asks every
 * POLL_MS and when the person comes back to the tab, one request at a time, and not while the tab is
 * hidden. When the session has ended it stops until the page is loaded again; signing out loads
 * another page.
 */
export function UnreadCountProvider({
  initial,
  children,
}: {
  /** Null when the page could not find out. */
  initial: number | null;
  children: ReactNode;
}) {
  const [{ count, news }, setState] = useState({ count: initial, news: '' });
  /** Goes up with every change here: a poll that was under way then has an old answer. */
  const changes = useRef(0);

  const show = useCallback((next: number) => {
    setState((previous) => {
      if (previous.count === next) return previous;
      const isMore = previous.count !== null && next > previous.count;
      return {
        count: next,
        news: isMore ? `มีการแจ้งเตือนใหม่ ยังไม่อ่านทั้งหมด ${next} รายการ` : '',
      };
    });
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isAsking = false;
    let isOver = false;

    function plan() {
      clearTimeout(timer);
      if (!isOver && !document.hidden) timer = setTimeout(() => void ask(), POLL_MS);
    }
    async function ask() {
      clearTimeout(timer);
      if (isOver || isAsking) return;
      isAsking = true;
      const before = changes.current;
      try {
        const { unreadCount } = await apiRequest('GET', '/api/admin/notifications/unread-count', {
          schema: unreadCountSchema,
        });
        if (!isOver && changes.current === before) show(unreadCount);
      } catch (error) {
        // No longer signed in as an admin. Anything else may work the next time.
        if (error instanceof ApiError && [401, 403].includes(error.status)) isOver = true;
      }
      isAsking = false;
      plan();
    }
    function onVisibilityChange() {
      if (document.hidden) clearTimeout(timer);
      else void ask();
    }

    if (initial === null) void ask();
    else plan();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      isOver = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [initial, show]);

  const change = useCallback(
    async (request: () => Answer) => {
      changes.current += 1;
      const { unreadCount } = await request();
      changes.current += 1;
      show(unreadCount);
    },
    [show],
  );

  const value = useMemo(() => ({ count, news, change }), [count, news, change]);
  return <Context value={value}>{children}</Context>;
}
