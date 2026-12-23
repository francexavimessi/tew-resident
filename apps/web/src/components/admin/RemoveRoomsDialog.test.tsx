import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { makeAdminFloor, makeAdminRoom, makePlan, makeReport, uuid } from '@/test/admin-fixtures';

import { AdminDialog } from './AdminDialog';
import { type RemovalTarget, RemoveRoomsDialog } from './RemoveRoomsDialog';

const { apiRequest } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<
      (method: string, path: string, options: { body?: { dryRun: boolean } }) => Promise<unknown>
    >(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));

const ids = (...numbers: number[]) => numbers.map(uuid);
const planOf = (...numbers: number[]) =>
  makePlan([
    makeAdminFloor(
      3,
      numbers.map((n) => makeAdminRoom({ number: String(n) })),
    ),
  ]);

/** What the API answers; a test changes it while the dialog is open. */
let plan = planOf(301, 302, 303);
let dryRun: () => unknown;
let remove: () => unknown;

const removals = () =>
  apiRequest.mock.calls.filter(([, path, { body }]) => path.endsWith('/remove') && !body?.dryRun);
const dryRuns = () =>
  apiRequest.mock.calls.filter(([, path, { body }]) => path.endsWith('/remove') && body?.dryRun);

const onClose = vi.fn();
const onRemoved = vi.fn();
function open(target: RemovalTarget = { kind: 'rooms', ids: ids(301, 302) }) {
  render(
    <AdminDialog isOpen onClose={onClose}>
      <RemoveRoomsDialog target={target} onClose={onClose} onRemoved={onRemoved} />
    </AdminDialog>,
  );
}
const confirm = () => screen.findByRole('button', { name: /^(ลบ|ย้าย)/ });
const group = (name: RegExp) => screen.findByRole('region', { name });

beforeEach(() => {
  onClose.mockReset();
  onRemoved.mockReset();
  plan = planOf(301, 302, 303);
  dryRun = () =>
    makeReport([
      { number: '301', result: 'DELETED' },
      { number: '302', result: 'ARCHIVED' },
    ]);
  remove = () => ({ ...(dryRun() as object), dryRun: false });
  apiRequest.mockReset().mockImplementation(async (_method, path, options) => {
    await Promise.resolve();
    if (path === '/api/admin/floor-plan') return plan;
    return options.body?.dryRun ? dryRun() : remove();
  });
});

describe('RemoveRoomsDialog', () => {
  it('asks the server first and removes nothing by itself', async () => {
    open();
    await confirm();
    expect(dryRuns()).toHaveLength(1);
    expect(dryRuns()[0]?.[1]).toBe('/api/admin/rooms/remove');
    expect(dryRuns()[0]?.[2].body).toEqual({ roomIds: ids(301, 302), dryRun: true });
    expect(removals()).toHaveLength(0);
  });

  it('shows three groups, with the reason, and cannot be confirmed with a blocked room', async () => {
    dryRun = () =>
      makeReport([
        { number: '301', result: 'DELETED' },
        { number: '302', result: 'ARCHIVED' },
        { number: '303', result: 'BLOCKED', blocker: 'PENDING_BOOKING' },
      ]);
    open({ kind: 'rooms', ids: ids(301, 302, 303) });
    const deleted = await group(/ลบถาวร 1 ห้อง/);
    expect(deleted).toHaveTextContent('301');
    expect(deleted).toHaveTextContent('กู้คืนไม่ได้');
    const archived = await group(/ย้ายไปที่เก็บ 1 ห้อง/);
    expect(archived).toHaveTextContent('302');
    expect(archived).toHaveTextContent('กู้คืนได้');
    expect(archived).not.toHaveTextContent('ลบถาวร');
    const blocked = await group(/ลบไม่ได้ 1 ห้อง/);
    expect(blocked).toHaveTextContent('303');
    expect(blocked).toHaveTextContent('มีการจองที่รออนุมัติ');
    expect(await confirm()).toBeDisabled();
  });

  it('can go on without the blocked rooms, after asking the server again', async () => {
    dryRun = () =>
      makeReport([
        { number: '301', result: 'DELETED' },
        { number: '303', result: 'BLOCKED', blocker: 'ACTIVE_TENANCY' },
      ]);
    open({ kind: 'rooms', ids: ids(301, 303) });
    const without = await screen.findByRole('button', { name: /เอาห้องที่ลบไม่ได้ออก/ });
    dryRun = () => makeReport([{ number: '301', result: 'DELETED' }]);
    await userEvent.click(without);
    await waitFor(() => expect(dryRuns()).toHaveLength(2));
    expect(dryRuns()[1]?.[2].body).toEqual({ roomIds: ids(301), dryRun: true });
    await waitFor(async () => expect(await confirm()).toBeEnabled());
  });

  it('says on the button what it does, and does not start on it', async () => {
    open();
    const button = await confirm();
    expect(button).toHaveTextContent('ลบถาวร 1 ห้อง และย้ายไปที่เก็บ 1 ห้อง');
    expect(button).not.toHaveFocus();
    expect(screen.getByRole('dialog')).toHaveFocus();
  });

  it('removes what was shown and reports what became of it', async () => {
    open();
    await userEvent.click(await confirm());
    await waitFor(() => expect(onRemoved).toHaveBeenCalledTimes(1));
    expect(removals()).toHaveLength(1);
    expect(removals()[0]?.[2].body).toEqual({ roomIds: ids(301, 302), dryRun: false });
    expect(onRemoved).toHaveBeenCalledWith('ลบถาวร 1 ห้อง และย้ายไปที่เก็บ 1 ห้องแล้ว');
  });

  it('removes nothing when something else would happen than was shown', async () => {
    open();
    const button = await confirm();
    dryRun = () =>
      makeReport([
        { number: '301', result: 'ARCHIVED' },
        { number: '302', result: 'ARCHIVED' },
      ]);
    await userEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent(/เปลี่ยนไป/);
    expect(await confirm()).toHaveTextContent('ย้ายไปที่เก็บ 2 ห้อง');
    expect(removals()).toHaveLength(0);
    await userEvent.click(await confirm());
    await waitFor(() => expect(removals()).toHaveLength(1));
  });

  it('shows the new state when a room is booked at the last moment (ROOM_IN_USE)', async () => {
    remove = () => {
      dryRun = () =>
        makeReport([
          { number: '301', result: 'DELETED' },
          { number: '302', result: 'BLOCKED', blocker: 'PENDING_BOOKING' },
        ]);
      throw new ApiError(409, 'ROOM_IN_USE', 'x');
    };
    open();
    await userEvent.click(await confirm());
    expect(await group(/ลบไม่ได้ 1 ห้อง/)).toHaveTextContent('302');
    expect(screen.getByRole('alert')).toHaveTextContent('ยังไม่มีห้องใดถูกลบ');
    expect(removals()).toHaveLength(1);
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it('leaves out a room that somebody else has removed (NOT_FOUND)', async () => {
    remove = () => {
      plan = planOf(302, 303);
      dryRun = () => makeReport([{ number: '302', result: 'ARCHIVED' }]);
      throw new ApiError(404, 'NOT_FOUND', 'x');
    };
    open();
    await userEvent.click(await confirm());
    expect(await screen.findByRole('alert')).toHaveTextContent(/เปลี่ยนไป/);
    expect(dryRuns().at(-1)?.[2].body).toEqual({ roomIds: ids(302), dryRun: true });
    expect(await confirm()).toHaveTextContent('ย้ายไปที่เก็บ 1 ห้อง');
  });

  it('without an answer looks again: it was done', async () => {
    remove = () => {
      plan = planOf(303);
      throw new ApiError(0, 'NETWORK', 'x');
    };
    open();
    await userEvent.click(await confirm());
    await waitFor(() => expect(onRemoved).toHaveBeenCalledTimes(1));
    expect(removals()).toHaveLength(1);
  });

  it('without an answer looks again: it was not done, and asks before it repeats', async () => {
    remove = () => {
      throw new ApiError(0, 'NETWORK', 'x');
    };
    open();
    await userEvent.click(await confirm());
    expect(await screen.findByRole('alert')).toHaveTextContent('ยังไม่มีห้องใดถูกลบ');
    expect(removals()).toHaveLength(1);
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it('does not offer to repeat when it cannot find out what happened', async () => {
    remove = () => {
      apiRequest.mockRejectedValue(new ApiError(0, 'NETWORK', 'เชื่อมต่อไม่ได้'));
      throw new ApiError(0, 'NETWORK', 'x');
    };
    open();
    await userEvent.click(await confirm());
    expect(await screen.findByRole('alert')).toHaveTextContent('ไม่แน่ใจ');
    expect(screen.queryByRole('button', { name: /^(ลบ|ย้าย)/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'ตรวจสอบอีกครั้ง' })).toBeInTheDocument();
  });

  it('says so when all of it is gone already', async () => {
    plan = planOf(303);
    open();
    expect(await screen.findByText(/ถูกลบไปแล้ว/)).toBeInTheDocument();
    expect(dryRuns()).toHaveLength(0);
  });

  it('removes a floor together with its rooms, and says what becomes of the floor', async () => {
    dryRun = () =>
      makeReport(
        [{ number: '301', result: 'ARCHIVED' }],
        [{ id: uuid(3), number: 3, label: 'ชั้น 3', result: 'ARCHIVED' }],
      );
    open({ kind: 'floors', ids: [uuid(3)] });
    const archived = await group(/ย้ายไปที่เก็บ/);
    expect(archived).toHaveTextContent('ชั้น 3, ห้อง 301');
    expect(dryRuns()[0]?.[1]).toBe('/api/admin/floors/remove');
    expect(dryRuns()[0]?.[2].body).toEqual({ floorIds: [uuid(3)], dryRun: true });
    await userEvent.click(await confirm());
    await waitFor(() => expect(onRemoved).toHaveBeenCalled());
  });

  it('explains that a floor stays while one of its rooms cannot go', async () => {
    dryRun = () =>
      makeReport(
        [
          { number: '301', result: 'DELETED' },
          { number: '302', result: 'BLOCKED', blocker: 'ACTIVE_TENANCY' },
        ],
        [{ id: uuid(3), number: 3, label: 'ชั้น 3', result: 'BLOCKED' }],
      );
    open({ kind: 'floors', ids: [uuid(3)] });
    expect(await group(/ลบไม่ได้/)).toHaveTextContent('มีผู้อาศัยอยู่');
    expect(await confirm()).toBeDisabled();
    expect(screen.queryByRole('button', { name: /เอาห้องที่ลบไม่ได้ออก/ })).toBeNull();
  });
});
