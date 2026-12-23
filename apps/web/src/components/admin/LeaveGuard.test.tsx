import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LeaveGuard } from './LeaveGuard';

const followed = vi.fn();
const page = (isActive: boolean) => (
  <>
    <a
      href="/admin/rooms"
      onClick={(event) => {
        event.preventDefault();
        followed();
      }}
    >
      ห้อง
    </a>
    <a
      href="/admin/settings?tab=bills"
      onClick={(event) => {
        event.preventDefault();
        followed();
      }}
    >
      แท็บ
    </a>
    <a href="/" target="_blank" onClick={() => void followed()}>
      แท็บใหม่
    </a>
    <LeaveGuard isActive={isActive} />
  </>
);
const press = (name: string) => userEvent.click(screen.getByRole('link', { name }));
const question = () => screen.queryByRole('dialog', { name: 'มีข้อมูลที่ยังไม่ได้บันทึก' });
const unload = () => fireEvent(window, new Event('beforeunload', { cancelable: true }));

beforeEach(() => {
  followed.mockReset();
  window.history.replaceState(null, '', '/admin/settings');
});

describe('LeaveGuard', () => {
  it('asks before a link leaves the page, and stays when told to', async () => {
    render(page(true));
    await press('ห้อง');
    expect(followed).not.toHaveBeenCalled();
    expect(question()).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'อยู่หน้านี้ต่อ' }));
    expect(question()).toBeNull();
    expect(window.location.pathname).toBe('/admin/settings');
  });

  it('lets links inside the page and links to a new tab through', async () => {
    render(page(true));
    await press('แท็บ');
    await press('แท็บใหม่');
    expect(followed).toHaveBeenCalledTimes(2);
    expect(question()).toBeNull();
  });

  it('asks before Back leaves the page, and puts the address back', async () => {
    render(page(true));
    const onPop = vi.fn();
    window.addEventListener('popstate', onPop);
    // What the browser does for Back.
    window.history.replaceState(null, '', '/admin/rooms');
    fireEvent(window, new PopStateEvent('popstate'));
    window.removeEventListener('popstate', onPop);
    expect(onPop).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/admin/settings');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('has the browser ask before the page is closed', () => {
    render(page(true));
    expect(unload()).toBe(false);
  });

  it('does nothing while everything is saved', async () => {
    render(page(false));
    await press('ห้อง');
    expect(followed).toHaveBeenCalledOnce();
    expect(question()).toBeNull();
    expect(unload()).toBe(true);
  });
});
