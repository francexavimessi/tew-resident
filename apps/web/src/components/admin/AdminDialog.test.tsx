import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

describe('a dialog with a form', () => {
  const warning = () => screen.queryByRole('group', { name: 'มีข้อมูลที่ยังไม่ได้บันทึก' });
  /** Like BulkRoomGenerator: what is typed becomes the default. */
  function Fields() {
    const [typed, setTyped] = useState('1');
    const [chosen, setChosen] = useState('b');
    return (
      <>
        <input aria-label="ค้นหานอกฟอร์ม" />
        <form>
          <AdminDialogTitle>แก้ไขห้อง</AdminDialogTitle>
          <input aria-label="ชื่อ" defaultValue="สมชาย" />
          <input
            aria-label="ห้องแรก"
            defaultValue={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          <input type="checkbox" aria-label="แอร์" defaultChecked />
          <select aria-label="ชั้น" value={chosen} onChange={(e) => setChosen(e.target.value)}>
            <option value="a">ชั้น 1</option>
            <option value="b">ชั้น 2</option>
          </select>
          <textarea aria-label="หมายเหตุ" defaultValue="" />
          <input type="file" aria-label="รูป" />
        </form>
      </>
    );
  }
  const open = (isOpen = true) => (
    <AdminDialog isOpen={isOpen} onClose={onClose}>
      <Fields />
    </AdminDialog>
  );
  beforeEach(() => onClose.mockReset());

  it('closes at once when nothing was changed, or was changed back', async () => {
    const user = userEvent.setup();
    render(open());
    await user.type(screen.getByLabelText('ชื่อ'), 'x{Backspace}');
    await user.click(screen.getByLabelText('แอร์'));
    await user.click(screen.getByLabelText('แอร์'));
    await user.type(screen.getByLabelText('ค้นหานอกฟอร์ม'), '301');
    await user.keyboard('{Escape}');
    expect(warning()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (user: ReturnType<typeof userEvent.setup>) => Promise<void>]>([
    ['ชื่อ', (user) => user.type(screen.getByLabelText('ชื่อ'), 'x')],
    ['ห้องแรก', (user) => user.type(screen.getByLabelText('ห้องแรก'), '2')],
    ['แอร์', (user) => user.click(screen.getByLabelText('แอร์'))],
    ['ชั้น', (user) => user.selectOptions(screen.getByLabelText('ชั้น'), 'a')],
    ['หมายเหตุ', (user) => user.type(screen.getByLabelText('หมายเหตุ'), 'x')],
    ['รูป', (user) => user.upload(screen.getByLabelText('รูป'), new File(['x'], 'a.jpg'))],
  ])('asks before it throws away a change of %s', async (_, change) => {
    const user = userEvent.setup();
    render(open());
    await change(user);
    await user.keyboard('{Escape}');
    expect(warning()).toHaveFocus();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'ทำต่อ' }));
    expect(warning()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'ปิด' }));
    await user.click(screen.getByRole('button', { name: 'ปิดเลย' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asks before the browser closes the page', async () => {
    const leave = () => fireEvent(window, new Event('beforeunload', { cancelable: true }));
    render(open());
    expect(leave()).toBe(true);
    await userEvent.type(screen.getByLabelText('ชื่อ'), 'x');
    expect(leave()).toBe(false);
  });

  describe('and Back', () => {
    const router = vi.fn();
    beforeEach(() => {
      router.mockReset();
      window.history.replaceState(null, '', '/admin/bookings?id=1');
      window.addEventListener('popstate', router);
    });
    afterEach(() => {
      window.removeEventListener('popstate', router);
      vi.restoreAllMocks();
    });
    /** As the browser does it: the address is the other page's before anybody is told. */
    const goBack = (to: string) => {
      window.history.replaceState(null, '', to);
      act(() => void window.dispatchEvent(new PopStateEvent('popstate')));
    };

    it.each(['/admin/bookings', '/admin/rooms'])('asks before Back leads to %s', async (to) => {
      const user = userEvent.setup();
      render(open());
      await user.type(screen.getByLabelText('ชื่อ'), 'x');
      goBack(to);
      expect(router).not.toHaveBeenCalled();
      expect(window.location.search).toBe('?id=1');
      expect(warning()).toBeVisible();
      await user.click(screen.getByRole('button', { name: 'ทำต่อ' }));
      expect(screen.getByLabelText('ชื่อ')).toHaveValue('สมชายx');

      const back = vi.spyOn(window.history, 'back').mockReturnValue();
      goBack(to);
      await user.click(screen.getByRole('button', { name: /^(ปิดเลย|ออกจากหน้านี้)$/ }));
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(back).toHaveBeenCalledTimes(1);
      goBack(to);
      expect(router).toHaveBeenCalledTimes(1);
    });

    it('lets Back go when nothing was changed, and once the dialog is closed', async () => {
      const { rerender } = render(open());
      goBack('/admin/rooms');
      expect(router).toHaveBeenCalledTimes(1);
      await userEvent.type(screen.getByLabelText('ชื่อ'), 'x');
      rerender(open(false));
      goBack('/admin');
      expect(router).toHaveBeenCalledTimes(2);
    });

    it('asks while work is going on, such as photos that are being sent', () => {
      render(<Example />);
      goBack('/admin/rooms');
      expect(router).not.toHaveBeenCalled();
      expect(question()).toHaveTextContent('รูปที่ยังรออยู่จะไม่ถูกส่ง');
    });
  });
});

it('keeps its name and its close button in view while the content scrolls', () => {
  render(open());
  function open() {
    return (
      <AdminDialog isOpen onClose={onClose}>
        <AdminDialogTitle>รูป</AdminDialogTitle>
      </AdminDialog>
    );
  }
  expect(screen.getByRole('heading', { name: 'รูป' })).toHaveClass('sticky', '-top-2.5');
  expect(screen.getByRole('button', { name: 'ปิด' })).toHaveClass('sticky');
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
