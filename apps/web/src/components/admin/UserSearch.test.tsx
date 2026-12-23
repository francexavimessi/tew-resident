import type { User } from '@tew-resident/shared/schemas/users';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { uuid } from '@/test/admin-fixtures';
import { makeUser } from '@/test/settings-fixtures';

import { UserSearch } from './UserSearch';

const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest: api.request }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

const ME = makeUser({
  id: uuid(700),
  fullName: 'แอดมิน ทดสอบ',
  email: 'admin@example.test',
  role: 'ADMIN',
  roomNumber: null,
});
const lodger = makeUser();
const former = makeUser({ id: uuid(702), fullName: 'อดีต ผู้พัก', roomNumber: null });
let onServer: User[];
const sent = (method: string) =>
  api.request.mock.calls
    .filter(([of]) => of === method)
    .map(([, path, options]) => [path as string, (options as { body?: object }).body]);

function open(props: Partial<React.ComponentProps<typeof UserSearch>> = {}) {
  render(
    <UserSearch
      list={{ items: onServer, page: 1, pageSize: 20, total: onServer.length }}
      q=""
      role={undefined}
      ownId={ME.id}
      {...props}
    />,
  );
}
const dialog = () => screen.getByRole('dialog');
const openUser = (user: User) =>
  userEvent.click(screen.getByRole('button', { name: user.fullName }));
const pressIn = (name: string) => userEvent.click(within(dialog()).getByRole('button', { name }));
const box = (name: RegExp) => within(dialog()).getByRole('textbox', { name });
async function retype(name: RegExp, text: string) {
  await userEvent.clear(box(name));
  if (text) await userEvent.type(box(name), text);
}

beforeEach(() => {
  window.history.replaceState(null, '', '/admin/users');
  onServer = [ME, lodger, former];
  api.request
    .mockReset()
    .mockImplementation((method: string, path: string, { body }: { body?: object }) => {
      if (method === 'GET') {
        return Promise.resolve({
          items: onServer,
          page: 1,
          pageSize: 100,
          total: onServer.length,
        });
      }
      const before = onServer.find(({ id }) => path.endsWith(id)) ?? former;
      return Promise.resolve({ ...before, ...body });
    });
});

describe('UserSearch (AC-33)', () => {
  it('searches, from the first page, and keeps the kind of account', async () => {
    open({ role: 'RESIDENT' });
    await userEvent.type(screen.getByRole('searchbox'), ' สมหญิง 081 ');
    await userEvent.click(screen.getByRole('button', { name: 'ค้นหา' }));
    const query = new URLSearchParams(window.location.search);
    expect([query.get('q'), query.get('role'), query.get('page')]).toEqual([
      'สมหญิง 081',
      'RESIDENT',
      null,
    ]);
  });

  it('says that nothing was found, with a way back', () => {
    onServer = [];
    open({ q: 'ไม่มี' });
    expect(screen.getByText('ไม่พบบัญชีที่ตรงกับ “ไม่มี”')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ล้างคำค้นหา' })).toHaveAttribute('href', '/admin/users');
  });

  it('sends only what was edited', async () => {
    open();
    await openUser(lodger);
    await pressIn('แก้ไขข้อมูล');
    await retype(/^เบอร์โทร/, '089-999-9999');
    await pressIn('บันทึก');
    expect(sent('PATCH')).toEqual([[`/api/admin/users/${lodger.id}`, { phone: '0899999999' }]]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/^บันทึกบัญชีของ สมหญิง ทดสอบ แล้ว/)).toBeInTheDocument();
  });

  it('warns that another email signs the person out, and shows an email that is taken', async () => {
    open();
    await openUser(lodger);
    await pressIn('แก้ไขข้อมูล');
    expect(box(/^อีเมล/)).toHaveAccessibleDescription(/ออกจากระบบ/);
    const normal = api.request.getMockImplementation()!;
    api.request.mockImplementation((method: string, ...rest: unknown[]) => {
      const message = 'อีเมลนี้มีบัญชีอยู่แล้ว';
      if (method === 'PATCH') {
        return Promise.reject(
          new ApiError(409, 'EMAIL_ALREADY_EXISTS', message, { email: message }),
        );
      }
      return normal(method, ...rest) as unknown;
    });
    await retype(/^อีเมล/, 'admin@example.test');
    await pressIn('บันทึก');
    expect(box(/^อีเมล/)).toHaveAccessibleDescription(/มีบัญชีอยู่แล้ว/);
  });

  it('does not overwrite what another admin has just changed', async () => {
    open();
    await openUser(lodger);
    await pressIn('แก้ไขข้อมูล');
    onServer = [ME, { ...lodger, phone: '0811111111' }];
    await retype(/^เบอร์โทร/, '0899999999');
    await pressIn('บันทึก');
    expect(sent('PATCH')).toEqual([]);
    expect(within(dialog()).getByRole('alert')).toHaveTextContent('เพิ่งแก้');
  });

  it('closes an account after a question, and opens it again', async () => {
    open();
    await openUser(former);
    await pressIn('ปิดบัญชี');
    expect(dialog()).toHaveTextContent('เข้าสู่ระบบไม่ได้');
    expect(sent('PATCH')).toEqual([]);
    await pressIn('ปิดบัญชี');
    expect(sent('PATCH')).toEqual([[`/api/admin/users/${former.id}`, { isActive: false }]]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens a closed account; its password cannot be reset before that', async () => {
    onServer = [ME, { ...former, isActive: false }];
    open();
    await openUser(former);
    expect(within(dialog()).queryByRole('button', { name: 'รีเซ็ตรหัสผ่าน' })).toBeNull();
    await pressIn('เปิดบัญชีอีกครั้ง');
    await pressIn('เปิดบัญชี');
    expect(sent('PATCH')).toEqual([[`/api/admin/users/${former.id}`, { isActive: true }]]);
  });

  it('explains why somebody with a room cannot be closed', async () => {
    open();
    await openUser(lodger);
    expect(within(dialog()).queryByRole('button', { name: 'ปิดบัญชี' })).toBeNull();
    expect(dialog()).toHaveTextContent('เช็กเอาต์');
  });

  it('never offers admins to lock themselves out', async () => {
    open();
    await openUser(ME);
    expect(within(dialog()).queryByRole('button', { name: 'ปิดบัญชี' })).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: 'รีเซ็ตรหัสผ่าน' })).toBeNull();
    expect(dialog()).toHaveTextContent('บัญชีของคุณเอง');
    expect(within(dialog()).getByRole('link', { name: /เปลี่ยนรหัสผ่าน/ })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/change-password/),
    );
  });

  it('shows the refusal of the server, such as for the last admin', async () => {
    const other = makeUser({
      id: uuid(703),
      fullName: 'แอดมิน สอง',
      role: 'ADMIN',
      roomNumber: null,
    });
    onServer = [ME, other];
    open();
    const message = 'ต้องมีผู้ดูแลที่ใช้งานได้อย่างน้อย 1 บัญชี';
    api.request.mockImplementation((method: string) =>
      method === 'PATCH'
        ? Promise.reject(new ApiError(409, 'LAST_ADMIN', message))
        : Promise.resolve({ items: onServer, page: 1, pageSize: 100, total: 2 }),
    );
    await openUser(other);
    await pressIn('ปิดบัญชี');
    await pressIn('ปิดบัญชี');
    expect(within(dialog()).getByRole('alert')).toHaveTextContent(message);
  });
});

describe('CreateAdminDialog', () => {
  async function fill(password: string, again = password) {
    open();
    await userEvent.click(screen.getByRole('button', { name: 'เพิ่มผู้ดูแล' }));
    await userEvent.type(box(/^ชื่อ/), 'ผู้ดูแล ใหม่');
    await userEvent.type(box(/^อีเมล/), 'New@Example.test');
    await userEvent.type(within(dialog()).getByLabelText('รหัสผ่านใหม่'), password);
    await userEvent.type(within(dialog()).getByLabelText('รหัสผ่านใหม่อีกครั้ง'), again);
    await pressIn('สร้างบัญชีผู้ดูแล');
  }

  it('creates an admin', async () => {
    await fill('made-up-password');
    expect(sent('POST')).toEqual([
      [
        '/api/admin/users',
        { email: 'new@example.test', fullName: 'ผู้ดูแล ใหม่', password: 'made-up-password' },
      ],
    ]);
    expect(screen.getByText(/^สร้างบัญชีผู้ดูแล/)).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('made-up-password');
  });

  it.each([
    ['short', 'short', /รหัสผ่านต้องมีอย่างน้อย 12 ตัวอักษร/],
    ['elevenchars', 'elevenchars', /รหัสผ่านต้องมีอย่างน้อย 12 ตัวอักษร/],
    ['made-up-password', 'made-up-passwort', /ไม่ตรงกัน/],
  ])('refuses the password %s, then %s', async (password, again, message) => {
    await fill(password, again);
    expect(sent('POST')).toEqual([]);
    expect(dialog()).toHaveTextContent(message);
  });

  it('without an answer looks whether the account is there', async () => {
    const created = makeUser({
      id: uuid(704),
      fullName: 'ผู้ดูแล ใหม่',
      email: 'new@example.test',
      role: 'ADMIN',
    });
    api.request.mockImplementation((method: string) =>
      method === 'POST'
        ? Promise.reject(new ApiError(0, 'NETWORK', 'x'))
        : Promise.resolve({ items: [created], page: 1, pageSize: 100, total: 1 }),
    );
    await fill('made-up-password');
    expect(sent('POST')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
