import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { MAIN_CONTENT_ID } from '@/components/layout/SkipLink';

import { AdminDialog, AdminDialogTitle, useCloseGuard, useKeepEscape } from './AdminDialog';

const onClose = vi.fn();
function Guarded({ isBusy }: { isBusy: boolean }) {
  useCloseGuard(isBusy ? 'รูปที่ยังรออยู่จะไม่ถูกส่ง' : null);
  return <input aria-label="ช่องกรอก" />;
}
function Example({ isBusy = true }: { isBusy?: boolean }) {
  const [isOpen, setOpen] = useState(true);
  return (
    <AdminDialog
      isOpen={isOpen}
      onClose={() => {
        onClose();
        setOpen(false);
      }}
    >
      <AdminDialogTitle>รูป</AdminDialogTitle>
      <Guarded isBusy={isBusy} />
    </AdminDialog>
  );
}
const question = () => screen.queryByRole('group', { name: 'งานยังไม่เสร็จ' });

describe('a dialog with work going on', () => {
  it('asks before it closes, says what will happen, and keeps its content', async () => {
    onClose.mockReset();
    const user = userEvent.setup();
    render(<Example />);
    await user.type(screen.getByRole('textbox'), 'พิมพ์แล้ว');
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(question()).toHaveTextContent('รูปที่ยังรออยู่จะไม่ถูกส่ง');
    expect(question()).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'ทำต่อ' }));
    expect(question()).toBeNull();
    expect(screen.getByRole('dialog')).toHaveFocus();
    expect(screen.getByRole('textbox')).toHaveValue('พิมพ์แล้ว');

    await user.click(screen.getByRole('button', { name: 'ปิด' }));
    await user.click(screen.getByRole('button', { name: 'ปิดเลย' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('has nothing to ask any more once the work is done', async () => {
    onClose.mockReset();
    const { rerender } = render(<Example />);
    await userEvent.keyboard('{Escape}');
    expect(question()).not.toBeNull();
    rerender(<Example isBusy={false} />);
    expect(question()).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

it('leaves Escape to what uses it, such as a photo being moved', async () => {
  onClose.mockReset();
  function Moving() {
    const keepEscape = useKeepEscape();
    return (
      <button type="button" onClick={() => keepEscape(true)} onBlur={() => keepEscape(false)}>
        ย้าย
      </button>
    );
  }
  render(
    <AdminDialog isOpen onClose={onClose}>
      <AdminDialogTitle>รูป</AdminDialogTitle>
      <Moving />
    </AdminDialog>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'ย้าย' }));
  await userEvent.keyboard('{Escape}');
  expect(onClose).not.toHaveBeenCalled();
  await userEvent.tab();
  await userEvent.keyboard('{Escape}');
  expect(onClose).toHaveBeenCalledTimes(1);
});

it.each([
  ['the opener', false],
  ['the main content when the opener takes no focus any more', true],
])('gives the focus back to %s', async (_, isGone) => {
  function Page() {
    const [isOpen, setOpen] = useState(false);
    const [wasOpen, setWasOpen] = useState(false);
    const open = () => {
      setOpen(true);
      setWasOpen(true);
    };
    return (
      <main id={MAIN_CONTENT_ID} tabIndex={-1}>
        <button type="button" disabled={wasOpen && isGone} onClick={open}>
          เปิด
        </button>
        <AdminDialog isOpen={isOpen} onClose={() => setOpen(false)}>
          <AdminDialogTitle>รูป</AdminDialogTitle>
          <button type="button" onClick={() => setOpen(false)}>
            เสร็จ
          </button>
        </AdminDialog>
      </main>
    );
  }
  // Disabled stands for hidden, as in a menu that has closed: jsdom gives that the focus.
  render(<Page />);
  const opener = screen.getByRole('button', { name: 'เปิด' });
  await userEvent.click(opener);
  await userEvent.click(screen.getByRole('button', { name: 'เสร็จ' }));
  if (!isGone) expect(opener).toHaveFocus();
  else expect(document.getElementById(MAIN_CONTENT_ID)).toHaveFocus();
});
