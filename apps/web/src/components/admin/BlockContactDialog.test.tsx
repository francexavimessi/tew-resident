import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { BOOKER, makeBlock, makePage } from '@/test/admin-booking-fixtures';
import { uuid } from '@/test/admin-fixtures';

import { AdminDialog } from './AdminDialog';
import {
  BlockContactDialog,
  type BlockContactDialogProps,
  UnblockContactDialog,
} from './BlockContactDialog';

const { apiRequest } = vi.hoisted(() => ({
  apiRequest:
    vi.fn<(method: string, path: string, options: { body?: object }) => Promise<unknown>>(),
}));
vi.mock('@/lib/api/client', () => ({ apiRequest }));

const onDone = vi.fn();
const onConflict = vi.fn();
const onBack = vi.fn();
const EMAIL = { kind: 'EMAIL', value: BOOKER.email } as const;

const block = (props: Partial<BlockContactDialogProps> = {}) =>
  render(
    <AdminDialog isOpen onClose={vi.fn()}>
      <BlockContactDialog onDone={onDone} onConflict={onConflict} onBack={onBack} {...props} />
    </AdminDialog>,
  );
const unblock = () =>
  render(
    <AdminDialog isOpen onClose={vi.fn()}>
      <UnblockContactDialog
        block={{ id: uuid(801), ...EMAIL }}
        onDone={onDone}
        onConflict={onConflict}
        onBack={onBack}
      />
    </AdminDialog>,
  );
const reason = () => screen.getByRole('textbox', { name: 'เหตุผล' });
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const posts = () => apiRequest.mock.calls.filter(([method]) => method === 'POST');

beforeEach(() => {
  for (const mock of [onDone, onConflict, onBack]) mock.mockReset();
  apiRequest.mockReset().mockResolvedValue(makeBlock());
});

describe('BlockContactDialog (AC-53)', () => {
  it('needs a reason', async () => {
    block({ contact: EMAIL });
    await press('บล็อก');
    expect(apiRequest).not.toHaveBeenCalled();
    expect(reason()).toHaveAccessibleDescription(/กรุณากรอก/);
  });

  it('blocks the contact it was opened for, which cannot be changed there', async () => {
    block({ contact: EMAIL });
    expect(screen.getByRole('dialog')).toHaveTextContent(BOOKER.email);
    expect(screen.queryByRole('radio')).toBeNull();
    await userEvent.type(reason(), 'จองแล้วไม่มา');
    await press('บล็อก');
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith(
      'POST',
      '/api/admin/blocklist',
      expect.objectContaining({ body: { ...EMAIL, reason: 'จองแล้วไม่มา' } }),
    );
    expect(onDone).toHaveBeenCalledWith(`บล็อกอีเมล ${BOOKER.email} แล้ว`);
  });

  it('takes any email or phone number that is typed', async () => {
    apiRequest.mockResolvedValue(makeBlock({ kind: 'PHONE', value: '0812345678' }));
    block();
    await press('บล็อก');
    expect(screen.getByRole('radiogroup')).toHaveFocus();
    await userEvent.click(screen.getByRole('radio', { name: 'เบอร์โทร' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'เบอร์โทร' }), '081-234-567');
    await userEvent.type(reason(), 'โทรก่อกวน');
    await press('บล็อก');
    expect(screen.getByRole('textbox', { name: 'เบอร์โทร' })).toHaveAccessibleDescription(/10 หลัก/);
    expect(apiRequest).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole('textbox', { name: 'เบอร์โทร' }), '8');
    await press('บล็อก');
    expect(posts()[0]?.[2].body).toEqual({
      kind: 'PHONE',
      value: '0812345678',
      reason: 'โทรก่อกวน',
    });
    expect(onDone).toHaveBeenCalledWith('บล็อกเบอร์โทร 0812345678 แล้ว');
  });

  it('tells when somebody has blocked it meanwhile', async () => {
    apiRequest.mockRejectedValue(new ApiError(409, 'INVALID_TRANSITION', 'อีเมลนี้ถูกบล็อกอยู่แล้ว'));
    block({ contact: EMAIL });
    await userEvent.type(reason(), 'x');
    await press('บล็อก');
    expect(onConflict).toHaveBeenCalledWith('อีเมลนี้ถูกบล็อกอยู่แล้ว');
    expect(onDone).not.toHaveBeenCalled();
  });

  it('without an answer looks in the list, and sends nothing again', async () => {
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    apiRequest.mockResolvedValueOnce(makePage([makeBlock()]));
    block({ contact: EMAIL });
    await userEvent.type(reason(), 'x');
    await press('บล็อก');
    expect(onDone).toHaveBeenCalled();
    expect(posts()).toHaveLength(1);
  });

  it('without an answer says when it is not in the list', async () => {
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    apiRequest.mockResolvedValueOnce(makePage([makeBlock({ value: 'other@example.test' })]));
    block({ contact: EMAIL });
    await userEvent.type(reason(), 'x');
    await press('บล็อก');
    expect(await screen.findByRole('alert')).toHaveTextContent('ยังไม่ได้บันทึก');
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('UnblockContactDialog (AC-53)', () => {
  it('needs a reason, and unblocks that entry', async () => {
    unblock();
    await press('ปลดบล็อก');
    expect(apiRequest).not.toHaveBeenCalled();
    await userEvent.type(reason(), 'คุยกันแล้ว');
    await press('ปลดบล็อก');
    expect(apiRequest).toHaveBeenCalledExactlyOnceWith(
      'POST',
      `/api/admin/blocklist/${uuid(801)}/unblock`,
      expect.objectContaining({ body: { reason: 'คุยกันแล้ว' } }),
    );
    expect(onDone).toHaveBeenCalledWith(`ปลดบล็อกอีเมล ${BOOKER.email} แล้ว`);
  });

  it('without an answer looks through all pages of what is still blocked', async () => {
    apiRequest.mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'x'));
    apiRequest.mockResolvedValueOnce({ items: [], page: 1, pageSize: 100, total: 101 });
    apiRequest.mockResolvedValueOnce({ items: [makeBlock()], page: 2, pageSize: 100, total: 101 });
    unblock();
    await userEvent.type(reason(), 'x');
    await press('ปลดบล็อก');
    expect(await screen.findByRole('alert')).toHaveTextContent('ยังไม่ได้บันทึก');
    expect(onDone).not.toHaveBeenCalled();
  });

  it('tells when it was unblocked before', async () => {
    apiRequest.mockRejectedValue(new ApiError(409, 'INVALID_TRANSITION', 'รายการนี้ถูกปลดบล็อกไปแล้ว'));
    unblock();
    await userEvent.type(reason(), 'x');
    await press('ปลดบล็อก');
    expect(onConflict).toHaveBeenCalledWith('รายการนี้ถูกปลดบล็อกไปแล้ว');
  });
});
