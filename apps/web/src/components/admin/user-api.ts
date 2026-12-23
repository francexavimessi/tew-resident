import type { UserRole } from '@tew-resident/shared/schemas/auth';
import {
  type User,
  type UserChanges,
  userSchema,
  usersPageSchema,
} from '@tew-resident/shared/schemas/users';

import { apiRequest } from '@/lib/api/client';
import { ApiError } from '@/lib/api/error';

import { saveSection } from './save-section';

export const USER_ROLE_TH: Readonly<Record<UserRole, string>> = {
  RESIDENT: 'ผู้อาศัย',
  ADMIN: 'ผู้ดูแล',
};

/** The query of the list, for the page and for the API. */
export function usersHref(
  path: string,
  { q = '', role, page = 1 }: { q?: string; role?: UserRole | undefined; page?: number },
): string {
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  if (role) query.set('role', role);
  if (page > 1) query.set('page', String(page));
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

/** The first match of one of these texts. The API has no way to read one account by its id. */
export async function findUser(
  isIt: (user: User) => boolean,
  ...texts: string[]
): Promise<User | undefined> {
  for (const q of new Set(texts)) {
    const query = new URLSearchParams({ q, pageSize: '100' });
    const { items } = await apiRequest('GET', `/api/admin/users?${query}`, {
      schema: usersPageSchema,
    });
    const found = items.find(isIt);
    if (found) return found;
  }
  return undefined;
}

/** Changes an account, unless another admin has changed the same just now. */
export async function changeUser(user: User, values: UserChanges): Promise<User> {
  const read = async () => {
    const now = await findUser(
      ({ id }) => id === user.id,
      user.email,
      ...(values.email ? [values.email] : []),
      user.fullName,
    );
    if (now) return now;
    throw new ApiError(404, 'NOT_FOUND', 'หาบัญชีนี้ไม่พบ ข้อมูลอาจเพิ่งเปลี่ยน กรุณาโหลดหน้านี้ใหม่');
  };
  const result = await saveSection<UserChanges, User>({
    values,
    base: user,
    read,
    write: (body) =>
      apiRequest('PATCH', `/api/admin/users/${user.id}`, { body, schema: userSchema }),
  });
  if (result.kind === 'saved') return result.saved;
  if (result.kind === 'unchanged') {
    throw new ApiError(400, 'VALIDATION', 'ยังไม่ได้แก้ไขอะไร');
  }
  throw new ApiError(
    409,
    'ITEM_CHANGED',
    'แอดมินคนอื่นเพิ่งแก้บัญชีนี้ จึงยังไม่ได้บันทึก ปิดหน้าต่างนี้แล้วโหลดหน้าใหม่ เพื่อดูค่าล่าสุดก่อน',
  );
}
