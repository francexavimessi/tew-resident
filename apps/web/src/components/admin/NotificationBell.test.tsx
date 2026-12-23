import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeNotification, uuid } from '@/test/admin-fixtures';

import { NotificationBell } from './NotificationBell';
import { POLL_MS, UnreadCountProvider } from './unread-count';

const { apiRequest, refresh } = vi.hoisted(() => ({
  apiRequest: vi.fn<(method: string, path: string) => Promise<unknown>>(),
  refresh: vi.fn(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const UNREAD = '/api/admin/notifications/unread-count';
let unread: () => Promise<unknown>;
let items = [makeNotification()];

const polls = () => apiRequest.mock.calls.filter(([, path]) => path === UNREAD).length;
const bell = () => screen.getByRole('button', { name: /^การแจ้งเตือน/ });
const announced = () => screen.getByTestId('bell-news').textContent;
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

let hidden = false;
function setHidden(value: boolean) {
  hidden = value;
  return act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
  });
}

function show(initial: number | null = 0) {
  return render(
    <UnreadCountProvider initial={initial}>
      <NotificationBell />
    </UnreadCountProvider>,
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  unread = () => Promise.resolve({ unreadCount: 0 });
  items = [makeNotification()];
  refresh.mockReset();
  apiRequest.mockReset().mockImplementation((method, path) => {
    if (path === UNREAD) return unread();
    if (method === 'GET') {
      return Promise.resolve({ items, page: 1, pageSize: 8, total: items.length });
    }
    return Promise.resolve({ unreadCount: 0 });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the count', () => {
  it('is in the name of the button and in a badge, and there is no badge at 0', async () => {
    unread = () => Promise.resolve({ unreadCount: 120 });
    show(0);
    expect(bell()).toHaveAccessibleName('การแจ้งเตือน');
    expect(bell()).toHaveTextContent('');
    await wait(POLL_MS);
    expect(bell()).toHaveAccessibleName('การแจ้งเตือน ยังไม่อ่าน 120 รายการ');
    expect(bell()).toHaveTextContent('99+');
  });

  it('is asked every 30 seconds, and at once only when the page did not know it', async () => {
    show(2);
    await wait(POLL_MS - 1000);
    expect(polls()).toBe(0);
    await wait(1000);
    expect(polls()).toBe(1);
    await wait(POLL_MS);
    expect(polls()).toBe(2);
  });

  it('is asked at once when the page did not know it', async () => {
    show(null);
    await wait(0);
    expect(polls()).toBe(1);
  });

  it('is announced when it rises, and not on every poll', async () => {
    unread = () => Promise.resolve({ unreadCount: 3 });
    show(2);
    expect(announced()).toBe('');
    await wait(POLL_MS);
    expect(announced()).toContain('3 รายการ');
    const region = screen.getByTestId('bell-news');
    expect(region).toHaveAttribute('role', 'status');
    const changes = vi.fn();
    const observer = new MutationObserver(changes);
    observer.observe(region, { childList: true, characterData: true, subtree: true });
    await wait(POLL_MS * 2);
    expect(changes).not.toHaveBeenCalled();
    observer.disconnect();
    unread = () => Promise.resolve({ unreadCount: 1 });
    await wait(POLL_MS);
    expect(announced()).toBe('');
  });
});

describe('polling', () => {
  it('stops while the tab is hidden, and asks at once on return', async () => {
    show();
    await setHidden(true);
    await wait(POLL_MS * 3);
    expect(polls()).toBe(0);
    await setHidden(false);
    expect(polls()).toBe(1);
    await wait(POLL_MS);
    expect(polls()).toBe(2);
  });

  it('does not go on when an answer comes after the tab was hidden', async () => {
    let answer: () => void = () => undefined;
    unread = () => new Promise((resolve) => (answer = () => resolve({ unreadCount: 1 })));
    show(null);
    await setHidden(true);
    answer();
    await wait(POLL_MS * 3);
    expect(polls()).toBe(1);
  });

  it('never has two requests under way', async () => {
    unread = () => new Promise(() => undefined);
    show(null);
    await wait(POLL_MS * 3);
    await setHidden(true);
    await setHidden(false);
    expect(polls()).toBe(1);
  });

  it('stops for good when the session has ended', async () => {
    unread = () => Promise.reject(new ApiError(401, 'UNAUTHENTICATED', 'x'));
    show();
    await wait(POLL_MS);
    expect(polls()).toBe(1);
    await wait(POLL_MS * 3);
    await setHidden(true);
    await setHidden(false);
    expect(polls()).toBe(1);
  });

  it('goes on after a failure of the connection, and keeps the number', async () => {
    unread = () => Promise.reject(new ApiError(0, 'NETWORK', 'x'));
    show(4);
    await wait(POLL_MS * 2);
    expect(polls()).toBe(2);
    expect(bell()).toHaveAccessibleName(/4/);
  });

  it('stops when the page is left', async () => {
    show().unmount();
    await wait(POLL_MS * 2);
    expect(polls()).toBe(0);
  });
});

describe('the list', () => {
  const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  // jsdom cannot follow a link.
  const stay = (event: Event) => event.preventDefault();
  beforeEach(() => document.addEventListener('click', stay));
  afterEach(() => document.removeEventListener('click', stay));

  it('opens an item at its page and marks it read', async () => {
    const u = user();
    show(1);
    await u.click(bell());
    const link = await screen.findByRole('link', { name: /มีการจองใหม่ ห้อง 301/ });
    expect(link).toHaveAttribute('href', '/admin/rooms');
    expect(link).toHaveTextContent('ใหม่');
    await u.click(link);
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      `/api/admin/notifications/${uuid(1)}/read`,
      expect.anything(),
    );
    await wait(0);
    expect(bell()).toHaveAccessibleName('การแจ้งเตือน');
    expect(screen.queryByRole('link', { name: /มีการจองใหม่/ })).toBeNull();
  });

  it.each(['/admin/bills?id=1', 'https://evil.example/', '//evil.example'])(
    'has no link to %s, marks it read and says why nothing opens',
    async (linkPath) => {
      items = [makeNotification({ linkPath })];
      const u = user();
      show(1);
      await u.click(bell());
      await u.click(await screen.findByRole('button', { name: /มีการจองใหม่ ห้อง 301/ }));
      expect(screen.queryByRole('link', { name: /มีการจองใหม่/ })).toBeNull();
      expect(await screen.findByText(/ยังเปิดจากที่นี่ไม่ได้/)).toBeInTheDocument();
      expect(apiRequest).toHaveBeenCalledWith(
        'POST',
        `/api/admin/notifications/${uuid(1)}/read`,
        expect.anything(),
      );
    },
  );

  it('does not let a poll that was under way bring back the old count', async () => {
    let answer: (value: unknown) => void = () => undefined;
    unread = () => new Promise((resolve) => (answer = resolve));
    const u = user();
    show(1);
    await u.click(bell());
    await screen.findByRole('link', { name: /มีการจองใหม่/ });
    await wait(POLL_MS);
    expect(polls()).toBe(1);
    await u.click(screen.getByRole('button', { name: 'อ่านทั้งหมดแล้ว' }));
    await act(async () => {
      answer({ unreadCount: 1 });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(bell()).toHaveAccessibleName('การแจ้งเตือน');
  });

  it('closes with Escape and gives the focus back; says when there is nothing', async () => {
    items = [];
    const u = user();
    show();
    await u.click(bell());
    expect(bell()).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByRole('region', { name: 'การแจ้งเตือนล่าสุด' });
    expect(await within(panel).findByText('ยังไม่มีการแจ้งเตือน')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'ดูทั้งหมด' })).toHaveAttribute(
      'href',
      '/admin/notifications',
    );
    await u.keyboard('{Escape}');
    expect(bell()).toHaveFocus();
    expect(bell()).toHaveAttribute('aria-expanded', 'false');
  });

  it('says when it cannot be loaded, and loads again', async () => {
    const u = user();
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'เชื่อมต่อไม่ได้'));
    show();
    await u.click(bell());
    expect(await screen.findByRole('alert')).toHaveTextContent('เชื่อมต่อไม่ได้');
    await u.click(screen.getByRole('button', { name: 'ลองใหม่' }));
    expect(await screen.findByRole('link', { name: /มีการจองใหม่/ })).toBeInTheDocument();
  });
});
