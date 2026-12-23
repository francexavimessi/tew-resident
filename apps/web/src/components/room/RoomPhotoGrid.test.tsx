import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makeFloor, makeRooms } from '@/test/room-fixtures';

import { RoomPhotoGrid } from './RoomPhotoGrid';

const EMPTY = 'ยังไม่มีห้องว่างในชั้นนี้';

describe('RoomPhotoGrid', () => {
  it('uses the same floor sections and counts as the floor plan, in the order given', () => {
    const floors = [
      makeFloor(5, makeRooms(5, ['AVAILABLE', 'OCCUPIED', 'AVAILABLE']), { totalCount: 10 }),
      makeFloor(4, makeRooms(4, ['RESERVED'])),
    ];
    render(<RoomPhotoGrid floors={floors} emptyFloorText={EMPTY} />);

    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'ชั้น 5 · ว่าง 2/10 ห้อง',
      'ชั้น 4 · ว่าง 0/1 ห้อง',
    ]);
    expect(screen.getByRole('region', { name: 'ชั้น 5 · ว่าง 2/10 ห้อง' })).toHaveAttribute(
      'aria-labelledby',
      'floor-5',
    );
  });

  it('shows available rooms as photo cards', () => {
    render(
      <RoomPhotoGrid
        floors={[makeFloor(5, makeRooms(5, ['AVAILABLE', 'OCCUPIED', 'AVAILABLE']))]}
        emptyFloorText={EMPTY}
      />,
    );
    const cards = screen.getAllByRole('article');
    expect(cards.map((c) => within(c).getByRole('heading', { level: 3 }).textContent)).toEqual([
      'ห้อง 501 · แอร์',
      'ห้อง 503 · แอร์',
    ]);
  });

  it('collapses every other room to one line that still shows number, type, rent and status', () => {
    render(
      <RoomPhotoGrid
        floors={[makeFloor(5, makeRooms(5, ['AVAILABLE', 'RESERVED', 'OCCUPIED', 'MAINTENANCE']))]}
        emptyFloorText={EMPTY}
      />,
    );
    const others = screen.getByRole('list', { name: /จองไม่ได้ตอนนี้/ });
    const rows = within(others).getAllByRole('link');
    expect(rows.map((a) => a.getAttribute('href'))).toEqual([
      '/rooms/502',
      '/rooms/503',
      '/rooms/504',
    ]);
    expect(rows[0]).toHaveAccessibleName('ห้อง 502 แอร์ 4,500 บาท/เดือน ติดจอง');
    expect(rows[2]).toHaveTextContent('ห้อง 504');
    expect(rows[2]).toHaveTextContent('แอร์');
    expect(rows[2]).toHaveTextContent('4,500 บาท');
    expect(rows[2]).toHaveTextContent('ปิดปรับปรุง');
    expect(within(others).queryByRole('img')).not.toBeInTheDocument();
  });

  it('has no collapsed list when every room shown is available', () => {
    render(
      <RoomPhotoGrid floors={[makeFloor(5, makeRooms(5, ['AVAILABLE']))]} emptyFloorText={EMPTY} />,
    );
    expect(screen.queryByRole('list', { name: /จองไม่ได้ตอนนี้/ })).not.toBeInTheDocument();
  });

  it('preloads only the first cover on the page and lazy-loads the rest', () => {
    render(
      <RoomPhotoGrid
        floors={[
          makeFloor(5, makeRooms(5, ['OCCUPIED', 'AVAILABLE', 'AVAILABLE'])),
          makeFloor(4, makeRooms(4, ['AVAILABLE'])),
        ]}
        emptyFloorText={EMPTY}
      />,
    );
    const loading = screen.getAllByRole('img').map((img) => img.getAttribute('loading'));
    expect(loading.filter((l) => l !== 'lazy')).toHaveLength(1);
    expect(screen.getAllByRole('img')[0]).not.toHaveAttribute('loading', 'lazy');
  });

  it('shows the empty text for a floor with no rooms to show', () => {
    render(
      <RoomPhotoGrid
        floors={[makeFloor(3, [], { availableCount: 0, totalCount: 10 })]}
        emptyFloorText={EMPTY}
      />,
    );
    expect(within(screen.getByRole('region')).getByText(EMPTY)).toBeVisible();
  });
});
