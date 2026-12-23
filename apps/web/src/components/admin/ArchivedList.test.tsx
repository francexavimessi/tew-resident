import type { ArchivedItems } from '@tew-resident/shared/schemas/rooms';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeRoomRecord, uuid } from '@/test/admin-fixtures';

import { ArchivedList } from './ArchivedList';

const { apiRequest, refresh } = vi.hoisted(() => ({ apiRequest: vi.fn(), refresh: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const AT = '2026-12-20T03:00:00.000Z';
const items = (): ArchivedItems => ({
  floors: [{ id: uuid(6), number: 6, label: 'ชั้น 6', archivedAt: AT }],
  rooms: [
    {
      id: uuid(601),
      number: '601',
      floor: { id: uuid(6), number: 6, label: 'ชั้น 6', archived: true },
      typeName: 'แอร์',
      archivedAt: AT,
    },
    {
      id: uuid(305),
      number: '305',
      floor: { id: uuid(3), number: 3, label: 'ชั้น 3', archived: false },
      typeName: 'แอร์',
      archivedAt: AT,
    },
  ],
});
const restore = (name: string) =>
  userEvent.click(screen.getByRole('button', { name: `กู้คืน ${name}` }));
const confirm = () =>
  userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'กู้คืน' }));

beforeEach(() => {
  refresh.mockReset();
  apiRequest.mockReset().mockResolvedValue(makeRoomRecord());
});

describe('ArchivedList', () => {
  it('says so when there is nothing', () => {
    render(<ArchivedList items={{ floors: [], rooms: [] }} />);
    expect(screen.getByText('ยังไม่มีห้องหรือชั้นในที่เก็บ')).toBeInTheDocument();
  });

  it('says that the floor comes back with a room, and restores it', async () => {
    render(<ArchivedList items={items()} />);
    await restore('ห้อง 601');
    expect(screen.getByRole('dialog')).toHaveTextContent(/ชั้น 6.*กลับมาด้วย/);
    await confirm();
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      `/api/admin/rooms/${uuid(601)}/restore`,
      expect.anything(),
    );
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(await screen.findByText('กู้คืนห้อง 601 แล้ว')).toBeInTheDocument();
  });

  it('does not say so for a room whose floor is there', async () => {
    render(<ArchivedList items={items()} />);
    await restore('ห้อง 305');
    expect(screen.getByRole('dialog')).not.toHaveTextContent('กลับมาด้วย');
  });

  it('says that the rooms of a floor do not come back with it', async () => {
    render(<ArchivedList items={items()} />);
    await restore('ชั้น 6');
    expect(screen.getByRole('dialog')).toHaveTextContent('ห้องในชั้นนี้จะไม่กลับมา');
    await confirm();
    expect(apiRequest).toHaveBeenCalledWith(
      'POST',
      `/api/admin/floors/${uuid(6)}/restore`,
      expect.anything(),
    );
  });

  it.each([
    ['DUPLICATE_FLOOR_NUMBER', /มีชั้นเลข 6 ใช้งานอยู่แล้ว.*เปลี่ยนเลขชั้น/],
    ['DUPLICATE_ROOM_NUMBER', /มีห้องเลข 601 ใช้งานอยู่แล้ว.*เปลี่ยนเลขห้อง/],
  ])('explains what to do after %s', async (code, text) => {
    apiRequest.mockRejectedValue(new ApiError(409, code, 'x'));
    render(<ArchivedList items={items()} />);
    await restore('ห้อง 601');
    await confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('without an answer looks whether it is restored', async () => {
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    apiRequest.mockResolvedValueOnce({ ...items(), rooms: items().rooms.slice(1) });
    render(<ArchivedList items={items()} />);
    await restore('ห้อง 601');
    await confirm();
    expect(await screen.findByText('กู้คืนห้อง 601 แล้ว')).toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledTimes(2);
  });
});
