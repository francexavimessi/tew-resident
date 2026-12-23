import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';
import { BOOKER, makeBlock, makePage } from '@/test/admin-booking-fixtures';
import { uuid } from '@/test/admin-fixtures';
import { refresh } from '@/test/fake-navigation';

import { BlocklistTable } from './BlocklistTable';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn<(m: string) => Promise<unknown>>() }));
vi.mock('@/lib/api/client', () => ({ apiRequest }));
vi.mock('next/navigation', () => import('@/test/fake-navigation'));

const unblock = () =>
  userEvent.click(screen.getByRole('button', { name: `ปลดบล็อก อีเมล ${BOOKER.email}` }));

beforeEach(() => {
  refresh.mockReset();
  apiRequest.mockReset().mockResolvedValue(makeBlock());
});

describe('BlocklistTable (AC-53)', () => {
  it('shows what is blocked, by whom and why, and unblocks it', async () => {
    render(<BlocklistTable list={makePage([makeBlock()])} status="ACTIVE" />);
    const item = screen.getByRole('listitem', { name: BOOKER.email });
    expect(item).toHaveTextContent('จองแล้วไม่มา');
    expect(item).toHaveTextContent('แอดมินทดสอบ');
    await unblock();
    await userEvent.type(screen.getByRole('textbox', { name: 'เหตุผล' }), 'คุยแล้ว');
    await userEvent.click(screen.getByRole('button', { name: 'ปลดบล็อก' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByText(`ปลดบล็อกอีเมล ${BOOKER.email} แล้ว`)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('keeps the history: who unblocked it, when and why', () => {
    render(
      <BlocklistTable
        list={makePage([
          makeBlock({
            removedAt: '2026-12-22T03:00:00.000Z',
            removedBy: { id: uuid(902), fullName: 'แอดมินอีกคน' },
            removeReason: 'เข้าใจผิด',
          }),
        ])}
        status="REMOVED"
      />,
    );
    const item = screen.getByRole('listitem', { name: BOOKER.email });
    for (const text of ['จองแล้วไม่มา', '22 ธ.ค. 2569', 'แอดมินอีกคน', 'เข้าใจผิด']) {
      expect(item).toHaveTextContent(text);
    }
    expect(screen.queryByRole('button', { name: /^ปลดบล็อก/ })).toBeNull();
  });

  it('adds one by hand', async () => {
    render(<BlocklistTable list={makePage([])} status="ACTIVE" />);
    expect(screen.getByText('ไม่มีผู้ติดต่อที่ถูกบล็อก')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'บล็อกผู้ติดต่อ' }));
    await userEvent.click(screen.getByRole('radio', { name: 'อีเมล' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'อีเมล' }), BOOKER.email);
    await userEvent.type(screen.getByRole('textbox', { name: 'เหตุผล' }), 'ก่อกวน');
    await userEvent.click(screen.getByRole('button', { name: 'บล็อก' }));
    expect(await screen.findByText(`บล็อกอีเมล ${BOOKER.email} แล้ว`)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('says so, and reads the list again, when somebody else was first', async () => {
    apiRequest.mockRejectedValue(new ApiError(409, 'INVALID_TRANSITION', 'รายการนี้ถูกปลดบล็อกไปแล้ว'));
    render(<BlocklistTable list={makePage([makeBlock()])} status="ACTIVE" />);
    await unblock();
    await userEvent.type(screen.getByRole('textbox', { name: 'เหตุผล' }), 'x');
    await userEvent.click(screen.getByRole('button', { name: 'ปลดบล็อก' }));
    expect(await screen.findByText('รายการนี้ถูกปลดบล็อกไปแล้ว')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(refresh).toHaveBeenCalled();
  });
});
