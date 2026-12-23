import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api/error';

import { AdminDialog } from './AdminDialog';
import { ReasonDialog } from './ReasonDialog';

const onSubmit = vi.fn<(reason: string) => Promise<void>>();
const onBack = vi.fn();
const onClose = vi.fn();

function open() {
  render(
    <AdminDialog isOpen onClose={onClose}>
      <ReasonDialog
        title="ปฏิเสธการจองห้อง 301"
        submitLabel="ปฏิเสธการจอง"
        hint="ผู้จองจะเห็นเหตุผลนี้"
        onSubmit={onSubmit}
        onBack={onBack}
      >
        <p>ห้องจะกลับเป็นว่าง</p>
      </ReasonDialog>
    </AdminDialog>,
  );
}
const field = () => screen.getByRole('textbox', { name: 'เหตุผล' });
const submit = () => userEvent.click(screen.getByRole('button', { name: 'ปฏิเสธการจอง' }));

beforeEach(() => {
  onSubmit.mockReset().mockResolvedValue();
  onBack.mockReset();
  onClose.mockReset();
});

describe('ReasonDialog', () => {
  it.each(['', '   '])('does not send the reason "%s"', async (typed) => {
    open();
    if (typed) await userEvent.type(field(), typed);
    await submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(field()).toHaveFocus();
    expect(field()).toHaveAccessibleDescription(/กรุณากรอก/);
  });

  it('sends the reason, trimmed, and says who reads it', async () => {
    open();
    expect(field()).toHaveAccessibleDescription('ผู้จองจะเห็นเหตุผลนี้');
    await userEvent.type(field(), '  ห้องต้องซ่อม ');
    await submit();
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith('ห้องต้องซ่อม');
  });

  it('is sent once, however often it is pressed, and asks before it closes meanwhile', async () => {
    let finish = () => undefined as void;
    onSubmit.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    open();
    await userEvent.type(field(), 'ซ่อม');
    const button = screen.getByRole('button', { name: 'ปฏิเสธการจอง' });
    await userEvent.dblClick(button);
    await userEvent.click(button);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    // The step before still shows the item as it was.
    await userEvent.click(screen.getByRole('button', { name: 'กลับ' }));
    expect(onBack).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('group', { name: 'งานยังไม่เสร็จ' })).toBeInTheDocument();
    finish();
  });

  it('keeps what was typed after an error', async () => {
    onSubmit.mockRejectedValue(new ApiError(0, 'NETWORK', 'ระบบไม่ตอบกลับ'));
    open();
    await userEvent.type(field(), 'ซ่อม');
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('ระบบไม่ตอบกลับ');
    expect(field()).toHaveValue('ซ่อม');
  });

  it('goes back without sending anything', async () => {
    open();
    await userEvent.click(screen.getByRole('button', { name: 'กลับ' }));
    expect(onBack).toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
