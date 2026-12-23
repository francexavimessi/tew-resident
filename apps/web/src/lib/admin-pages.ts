import {
  Ban,
  CalendarClock,
  ClipboardList,
  DoorOpen,
  Gauge,
  LayoutDashboard,
  type LucideIcon,
  Megaphone,
  ReceiptText,
  Settings,
  UserCog,
  Users,
  Wrench,
} from 'lucide-react';

import { safeNext } from './safe-next';

export interface AdminPage {
  href: `/admin${string}`;
  label: string;
  /**
   * Whether the page exists. The menu, the bell and the dashboard link only to pages that do. The
   * task that adds the page changes this to true; admin-pages.test.ts fails until it does.
   */
  isReady: boolean;
}

/** The menu of the back office, in order (plan T27). */
export const ADMIN_SECTIONS: readonly (AdminPage & { icon: LucideIcon })[] = [
  { href: '/admin', label: 'ภาพรวม', icon: LayoutDashboard, isReady: true },
  { href: '/admin/rooms', label: 'ห้อง', icon: DoorOpen, isReady: true },
  { href: '/admin/bookings', label: 'การจอง', icon: ClipboardList, isReady: false },
  { href: '/admin/visits', label: 'นัดดูห้อง', icon: CalendarClock, isReady: false },
  { href: '/admin/residents', label: 'ผู้อาศัย', icon: Users, isReady: false },
  { href: '/admin/blocklist', label: 'รายการบล็อก', icon: Ban, isReady: false },
  { href: '/admin/meters', label: 'มิเตอร์', icon: Gauge, isReady: false },
  { href: '/admin/bills', label: 'บิล', icon: ReceiptText, isReady: false },
  { href: '/admin/maintenance', label: 'งานซ่อม', icon: Wrench, isReady: false },
  { href: '/admin/announcements', label: 'ประกาศ', icon: Megaphone, isReady: false },
  { href: '/admin/settings', label: 'ตั้งค่า', icon: Settings, isReady: false },
  { href: '/admin/users', label: 'ผู้ใช้', icon: UserCog, isReady: false },
];

export const ROOM_TYPES_PAGE: AdminPage = {
  href: '/admin/rooms/types',
  label: 'ประเภทห้อง',
  isReady: false,
};

/** Every page of the back office, also those that are not in the menu. */
export const ADMIN_PAGES: readonly AdminPage[] = [
  ...ADMIN_SECTIONS,
  ROOM_TYPES_PAGE,
  { href: '/admin/rooms/archived', label: 'ที่เก็บห้อง', isReady: true },
  { href: '/admin/notifications', label: 'การแจ้งเตือน', isReady: true },
];

export const isAdminPageReady = (path: string): boolean =>
  ADMIN_PAGES.some(({ href, isReady }) => isReady && href === path);

/** Where a notification leads, or null when that is not a page of this site that exists. */
export function notificationPath(linkPath: string): string | null {
  const path = safeNext(linkPath, '');
  if (path === '') return null;
  const [page = ''] = path.split(/[?#]/);
  return /^\/admin(?:\/|$)/.test(page) && !isAdminPageReady(page) ? null : path;
}
