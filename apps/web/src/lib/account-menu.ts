import type { Me } from '@tew-resident/shared/schemas/auth';

/** What the menu needs to know about the signed-in person, and all it is given. */
export type Person = Pick<Me, 'fullName' | 'role' | 'isCurrentResident'>;

const ADMIN_HOME = '/admin';

/** Where a person lands after signing in, when no other page was asked for. */
export function homePath({ role, isCurrentResident }: Person): string {
  if (role === 'ADMIN') return ADMIN_HOME;
  return isCurrentResident ? '/resident' : '/my/account';
}

/** The pages of a person in the user menu. Only pages that exist and open for them. */
export function accountLinks({
  role,
  isCurrentResident,
}: Person): { href: string; label: string }[] {
  return [
    ...(role === 'ADMIN' ? [{ href: ADMIN_HOME, label: 'หลังบ้าน' }] : []),
    ...(isCurrentResident ? [{ href: '/resident', label: 'ห้องของฉัน' }] : []),
    { href: '/my/account', label: 'บัญชีของฉัน' },
  ];
}
