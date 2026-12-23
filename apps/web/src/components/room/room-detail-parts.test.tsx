import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makeRoomDetail } from '@/test/room-detail-fixtures';
import { makeRoom } from '@/test/room-fixtures';

import { AmenityList } from './AmenityList';
import { FloorPlanImage } from './FloorPlanImage';
import { OtherAvailableRooms } from './OtherAvailableRooms';
import { RoomActions } from './RoomActions';
import { RoomFacts } from './RoomFacts';
import { TourLink } from './TourLink';
import { UtilityRates } from './UtilityRates';

const room = makeRoomDetail();
const LINE = 'https://line.me/R/ti/p/%40example-dorm';

describe('RoomFacts', () => {
  it('heads the page with the room, its status in words, type, size and floor (AC-3)', () => {
    render(<RoomFacts room={room} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ห้อง 301');
    expect(screen.getByText('ว่าง')).toHaveAttribute('data-status', 'AVAILABLE');
    expect(screen.getByText('แอร์ · 24 ตร.ม. · ชั้น 3')).toBeVisible();
    expect(screen.getByText('ห้องแอร์ เฟอร์นิเจอร์ครบ')).toBeVisible();
  });

  it('never shows the internal note of the room (spec §2)', () => {
    const withNote = { ...room, note: 'หมายเหตุภายใน' };
    render(<RoomFacts room={withNote} />);
    expect(screen.queryByText('หมายเหตุภายใน')).not.toBeInTheDocument();
  });

  it('shows every highlight tag, not only the first three of a card', () => {
    render(<RoomFacts room={room} />);
    const tags = within(screen.getByRole('list', { name: 'จุดเด่น' })).getAllByRole('listitem');
    expect(tags.map((tag) => tag.textContent)).toEqual(room.tags);
  });
});

describe('AmenityList', () => {
  it('lists every amenity with its icon', () => {
    render(<AmenityList amenities={room.amenities} />);
    const items = within(screen.getByRole('list', { name: 'สิ่งอำนวยความสะดวก' })).getAllByRole(
      'listitem',
    );
    expect(items.map((li) => li.textContent)).toEqual(room.amenities.map((a) => a.label));
    expect(items[0]?.querySelector('svg.lucide-air-vent')).toHaveAttribute('aria-hidden', 'true');
    expect(items[4]?.querySelector('svg.lucide-refrigerator')).not.toBeNull();
  });

  it('renders nothing without amenities', () => {
    const { container } = render(<AmenityList amenities={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('UtilityRates', () => {
  it('states water and electricity per unit in baht', () => {
    render(<UtilityRates rates={room.rates} />);
    expect(screen.getByText(/ค่าน้ำ/).closest('p')).toHaveTextContent(
      'ค่าน้ำ 18 บาท/หน่วย · ค่าไฟ 8 บาท/หน่วย',
    );
  });

  it('keeps satang when a rate has them', () => {
    render(<UtilityRates rates={{ waterSatangPerUnit: 1850, electricSatangPerUnit: 750 }} />);
    expect(screen.getByText(/ค่าน้ำ/).closest('p')).toHaveTextContent(
      'ค่าน้ำ 18.50 บาท/หน่วย · ค่าไฟ 7.50 บาท/หน่วย',
    );
  });
});

describe('FloorPlanImage', () => {
  it('shows the floor plan lazily, linked to its full size', () => {
    render(<FloorPlanImage plan={room.floorPlan!} typeName="แอร์" />);
    const img = screen.getByRole('img', { name: 'แผนผังห้องแบบแอร์' });
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img.closest('a')).toHaveAttribute('href', `${room.floorPlan?.src}/w1600`);
    expect(screen.getByText('แผนผังห้องแบบแอร์ (ใช้ร่วมทุกห้องประเภทนี้)')).toBeVisible();
  });
});

describe('TourLink', () => {
  it('opens the video or 360° tour in a new tab, without giving it this page', () => {
    render(<TourLink url="https://example.com/tour/air" />);
    const link = screen.getByRole('link', { name: /ดูวิดีโอหรือทัวร์ 360° ของห้อง/ });
    expect(link).toHaveAttribute('href', 'https://example.com/tour/air');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it.each([null, 'http://example.com/tour', 'javascript:alert(1)'])(
    'renders nothing for %s (https only)',
    (url) => {
      const { container } = render(<TourLink url={url} />);
      expect(container).toBeEmptyDOMElement();
    },
  );
});

describe('RoomActions (the price card beside the page from 1024px)', () => {
  it('offers booking, a call and LINE for an available room', () => {
    render(
      <RoomActions
        roomNumber="301"
        status="AVAILABLE"
        phone="020000000"
        lineUrl={LINE}
        visitsEnabled
      />,
    );
    const visit = screen.getByRole('link', { name: 'นัดดูห้อง' });
    expect(visit).toHaveAttribute('href', '/visit?room=301');
    expect(visit).not.toHaveClass('bg-cta');
    const book = screen.getByRole('link', { name: 'จองห้องนี้' });
    expect(book).toHaveAttribute('href', '/rooms/301/book');
    expect(book).toHaveClass('bg-cta');
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toHaveAttribute(
      'href',
      'tel:020000000',
    );
    expect(screen.getByRole('link', { name: /^LINE/ })).toHaveAttribute(
      'rel',
      'noopener noreferrer',
    );
  });

  it('has no booking button for a room that is not available, and is hidden on phones', () => {
    const { container } = render(
      <RoomActions
        roomNumber="302"
        status="RESERVED"
        phone="020000000"
        lineUrl={null}
        visitsEnabled
      />,
    );
    expect(screen.queryByRole('link', { name: 'นัดดูห้อง' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'จองห้องนี้' })).not.toBeInTheDocument();
    expect(screen.getByText('ห้องนี้จองไม่ได้ตอนนี้')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'ดูห้องว่างอื่น' })).toHaveAttribute(
      'href',
      '/rooms?available=1',
    );
    expect(container.firstElementChild).toHaveClass('hidden', 'lg:flex');
  });
});

describe('OtherAvailableRooms', () => {
  const rooms = [
    makeRoom({ number: '305' }),
    makeRoom({ number: '306' }),
    makeRoom({ number: '101', typeCode: 'fan', typeName: 'พัดลม' }),
  ];

  it('links each room with its cover, type and rent, and the list of all free rooms', () => {
    render(<OtherAvailableRooms rooms={rooms} />);
    const section = screen.getByRole('region', { name: 'ห้องอื่นที่ยังว่าง' });
    expect(within(section).getByRole('link', { name: 'ดูห้องว่างทั้งหมด' })).toHaveAttribute(
      'href',
      '/rooms?available=1',
    );
    const links = within(within(section).getByRole('list')).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/rooms/305',
      '/rooms/306',
      '/rooms/101',
    ]);
    expect(links[0]).toHaveTextContent('ห้อง 305 · แอร์');
    expect(links[0]).toHaveTextContent('4,500 บาท/เดือน');
    expect(within(links[0]!).getByRole('img')).toHaveAttribute('loading', 'lazy');
  });

  it('renders nothing when no other room is free', () => {
    const { container } = render(<OtherAvailableRooms rooms={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
