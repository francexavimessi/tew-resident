import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makeAdminFloor, makeAdminRoom } from '@/test/admin-fixtures';
import { makeFloor, makeRoom, makeRooms } from '@/test/room-fixtures';

import { FloorPlan } from './FloorPlan';

const EMPTY = 'ยังไม่มีห้องว่างในชั้นนี้';

function floorHeadings() {
  return screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
}

describe('FloorPlan', () => {
  it('renders the floors in the order it is given (top floor first from the API)', () => {
    render(
      <FloorPlan
        floors={[5, 4, 3, 2, 1].map((n) => makeFloor(n, makeRooms(n, ['AVAILABLE'])))}
        emptyFloorText={EMPTY}
      />,
    );
    expect(floorHeadings()).toEqual([
      'ชั้น 5 · ว่าง 1/1 ห้อง',
      'ชั้น 4 · ว่าง 1/1 ห้อง',
      'ชั้น 3 · ว่าง 1/1 ห้อง',
      'ชั้น 2 · ว่าง 1/1 ห้อง',
      'ชั้น 1 · ว่าง 1/1 ห้อง',
    ]);
  });

  it('does not re-sort floors itself', () => {
    render(
      <FloorPlan
        floors={[1, 2].map((n) => makeFloor(n, makeRooms(n, ['OCCUPIED'])))}
        emptyFloorText={EMPTY}
      />,
    );
    expect(floorHeadings()).toEqual(['ชั้น 1 · ว่าง 0/1 ห้อง', 'ชั้น 2 · ว่าง 0/1 ห้อง']);
  });

  it('heads each floor with "ว่าง X/Y ห้อง" from the API counts, not from the rooms shown', () => {
    // "available only" hides 6 rooms, but X/Y still counts every room that passed type and price
    const floor = makeFloor(3, makeRooms(3, ['AVAILABLE', 'AVAILABLE', 'AVAILABLE', 'AVAILABLE']), {
      availableCount: 4,
      totalCount: 10,
    });
    render(<FloorPlan floors={[floor]} emptyFloorText={EMPTY} />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/^ชั้น 3 · ว่าง 4\/10 ห้อง$/);
  });

  it('labels each floor section by its heading', () => {
    render(
      <FloorPlan floors={[makeFloor(3, makeRooms(3, ['RESERVED']))]} emptyFloorText={EMPTY} />,
    );
    const section = screen.getByRole('region', { name: 'ชั้น 3 · ว่าง 0/1 ห้อง' });
    expect(section.tagName).toBe('SECTION');
    expect(section).toHaveAttribute('aria-labelledby', 'floor-3');
    expect(section.querySelector('#floor-3')?.tagName).toBe('H2');
  });

  it('shows every room of a floor with 12 rooms (no 10-rooms-per-floor assumption)', () => {
    const rooms = makeRooms(
      6,
      Array.from({ length: 12 }, () => 'AVAILABLE' as const),
    );
    render(<FloorPlan floors={[makeFloor(6, rooms)]} emptyFloorText={EMPTY} />);

    const list = within(screen.getByRole('region')).getByRole('list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(12);
    expect(within(list).getByRole('link', { name: /^ห้อง 612 / })).toBeInTheDocument();
  });

  it('lays rooms out in 3 columns on a phone, 5 on a tablet and 10 on a desktop', () => {
    render(
      <FloorPlan floors={[makeFloor(3, makeRooms(3, ['AVAILABLE']))]} emptyFloorText={EMPTY} />,
    );
    expect(screen.getByRole('list')).toHaveClass(
      'grid-cols-3',
      'sm:grid-cols-5',
      'lg:grid-cols-10',
    );
  });

  it('shows number, type, monthly rent and status (icon + word) for every room', () => {
    const floor = makeFloor(3, [
      makeRoom({ number: '301', typeName: 'แอร์', rentSatang: 450_000, status: 'AVAILABLE' }),
      makeRoom({ number: '302', typeName: 'พัดลม', rentSatang: 300_000, status: 'MAINTENANCE' }),
    ]);
    render(<FloorPlan floors={[floor]} emptyFloorText={EMPTY} />);

    const room302 = screen.getByRole('link', { name: /^ห้อง 302 / });
    expect(room302).toHaveTextContent('302');
    expect(room302).toHaveTextContent('พัดลม');
    expect(room302).toHaveTextContent('3,000 บาท');
    expect(room302).toHaveTextContent('ปิดปรับปรุง');
    expect(room302.querySelector('svg.lucide-wrench')).toHaveAttribute('aria-hidden', 'true');
  });

  it('links every room to its page by default, including rooms that are not available', () => {
    const floor = makeFloor(3, makeRooms(3, ['AVAILABLE', 'OCCUPIED']));
    render(<FloorPlan floors={[floor]} emptyFloorText={EMPTY} />);
    expect(screen.getByRole('link', { name: /^ห้อง 301 / })).toHaveAttribute('href', '/rooms/301');
    expect(screen.getByRole('link', { name: /^ห้อง 302 / })).toHaveAttribute('href', '/rooms/302');
  });

  it('shows the empty text for a floor with no rooms to show', () => {
    const floors = [
      makeFloor(4, [], { availableCount: 0, totalCount: 10 }),
      makeFloor(3, makeRooms(3, ['AVAILABLE'])),
    ];
    render(<FloorPlan floors={floors} emptyFloorText={EMPTY} />);

    const floor4 = screen.getByRole('region', { name: /^ชั้น 4/ });
    expect(within(floor4).getByText(EMPTY)).toBeVisible();
    expect(within(floor4).queryByRole('list')).not.toBeInTheDocument();
    const floor3 = screen.getByRole('region', { name: /^ชั้น 3/ });
    expect(within(floor3).queryByText(EMPTY)).not.toBeInTheDocument();
  });

  it('lets the admin plan render its own room control with the admin fields', () => {
    const adminFloor = makeAdminFloor(3, [
      makeAdminRoom({ status: 'OCCUPIED', unpaidBillCount: 2 }),
    ]);
    render(
      <FloorPlan
        floors={[adminFloor]}
        emptyFloorText={EMPTY}
        renderFloorActions={(floor) => <button type="button">จัดการ {floor.id}</button>}
        renderRoom={(room) => (
          <button type="button">
            {room.number} บิลค้าง {room.unpaidBillCount}
          </button>
        )}
      />,
    );
    expect(screen.getByRole('button', { name: '301 บิลค้าง 2' })).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `จัดการ ${adminFloor.id}` })).toBeInTheDocument();
    // The actions are beside the heading, not part of the floor's name.
    expect(screen.getByRole('region', { name: 'ชั้น 3 · ว่าง 0/1 ห้อง' })).toBeInTheDocument();
  });
});
