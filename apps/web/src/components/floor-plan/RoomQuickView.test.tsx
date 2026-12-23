import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { makeFloor, makeRooms } from '@/test/room-fixtures';

import { FloorPlan } from './FloorPlan';
import { RoomQuickView } from './RoomQuickView';

// 301 available, 302 reserved
const floors = [makeFloor(3, makeRooms(3, ['AVAILABLE', 'RESERVED']))];

function Plan() {
  return (
    <RoomQuickView floors={floors}>
      <FloorPlan floors={floors} emptyFloorText="ยังไม่มีห้องในชั้นนี้" />
    </RoomQuickView>
  );
}

// jsdom cannot navigate: stop link clicks at the window, after the app has seen them.
let lastClickPrevented: boolean | undefined;
function recordClick(event: MouseEvent) {
  lastClickPrevented = event.defaultPrevented;
  event.preventDefault();
}
beforeEach(() => {
  lastClickPrevented = undefined;
  window.addEventListener('click', recordClick);
});
afterEach(() => {
  window.removeEventListener('click', recordClick);
});

describe('RoomQuickView', () => {
  it('leaves the server HTML as plain links to the room pages (works without JavaScript)', () => {
    const html = renderToString(<Plan />);
    expect(html).toContain('href="/rooms/301"');
    expect(html).toContain('href="/rooms/302"');
    expect(html).not.toContain('role="dialog"');
  });

  it('opens a summary sheet when a room is tapped, instead of leaving the page', async () => {
    const user = userEvent.setup();
    render(<Plan />);

    await user.click(screen.getByRole('link', { name: /^ห้อง 301 / }));

    expect(lastClickPrevented).toBe(true);
    const sheet = screen.getByRole('dialog', { name: 'ห้อง 301' });
    expect(within(sheet).getByRole('img', { name: 'ห้อง 301 แอร์ 24 ตร.ม.' })).toBeVisible();
    expect(sheet).toHaveAccessibleDescription('แอร์ · 24 ตร.ม. · ชั้น 3');
    expect(sheet).toHaveTextContent('4,500 บาท/เดือน');
    expect(sheet).toHaveTextContent('เข้าอยู่วันแรก 14,000 บาท');
    expect(within(sheet).getByText('ว่าง')).toHaveAttribute('data-status', 'AVAILABLE');
  });

  it('offers the room page and, for an available room, booking (the only orange button)', async () => {
    const user = userEvent.setup();
    render(<Plan />);
    await user.click(screen.getByRole('link', { name: /^ห้อง 301 / }));
    const sheet = screen.getByRole('dialog', { name: 'ห้อง 301' });

    expect(within(sheet).getByRole('link', { name: 'ดูรายละเอียด' })).toHaveAttribute(
      'href',
      '/rooms/301',
    );
    const book = within(sheet).getByRole('link', { name: 'จองห้องนี้' });
    expect(book).toHaveAttribute('href', '/rooms/301/book');
    expect(book).toHaveClass('bg-cta');
    expect(sheet.querySelectorAll('.bg-cta')).toHaveLength(1);
  });

  it('has no booking button for a room that is not available (AC-3)', async () => {
    const user = userEvent.setup();
    render(<Plan />);
    await user.click(screen.getByRole('link', { name: /^ห้อง 302 / }));
    const sheet = screen.getByRole('dialog', { name: 'ห้อง 302' });

    expect(within(sheet).queryByRole('link', { name: 'จองห้องนี้' })).not.toBeInTheDocument();
    expect(sheet).toHaveTextContent('ห้องนี้จองไม่ได้ตอนนี้');
    expect(within(sheet).getByText('ติดจอง')).toHaveAttribute('data-status', 'RESERVED');
    expect(within(sheet).getByRole('link', { name: 'ดูรายละเอียด' })).toHaveClass('bg-primary');
    expect(sheet.querySelector('.bg-cta')).toBeNull();
  });

  it('closes with Escape and gives focus back to the room it came from', async () => {
    const user = userEvent.setup();
    render(<Plan />);
    const tile = screen.getByRole('link', { name: /^ห้อง 302 / });

    await user.click(tile);
    expect(screen.getByRole('dialog')).toBeVisible();
    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(tile).toHaveFocus();
  });

  it('opens from the keyboard and closes with its close button', async () => {
    const user = userEvent.setup();
    render(<Plan />);
    const tile = screen.getByRole('link', { name: /^ห้อง 301 / });
    tile.focus();

    await user.keyboard('{Enter}');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'ปิด' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(tile).toHaveFocus();
  });

  it("opens the sheet before the link's own click handler navigates (next/link in the app)", async () => {
    // In the app, next/link's onClick calls preventDefault() and navigates on the client
    // unless the click was already prevented. Stand in for it with a link that does the same.
    let navigatedTo: string | null = null;
    const user = userEvent.setup();
    render(
      <RoomQuickView floors={floors}>
        <a
          href="/rooms/301"
          onClick={(event) => {
            if (event.defaultPrevented) return;
            event.preventDefault();
            navigatedTo = '/rooms/301';
          }}
        >
          ห้อง 301
        </a>
      </RoomQuickView>,
    );

    await user.click(screen.getByRole('link', { name: 'ห้อง 301' }));

    expect(navigatedTo).toBeNull();
    expect(screen.getByRole('dialog', { name: 'ห้อง 301' })).toBeVisible();
  });

  it('lets a ctrl-click or a middle click open the room page as usual', () => {
    render(<Plan />);
    const tile = screen.getByRole('link', { name: /^ห้อง 301 / });

    fireEvent.click(tile, { ctrlKey: true });
    expect(lastClickPrevented).toBe(false);
    fireEvent.click(tile, { button: 1 });
    expect(lastClickPrevented).toBe(false);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
