import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makeRoom } from '@/test/room-fixtures';

import { RoomPhotoCard } from './RoomPhotoCard';

describe('RoomPhotoCard', () => {
  it('shows the cover picture with its Thai alt text, served from the /media variants', () => {
    render(
      <RoomPhotoCard
        room={makeRoom({ cover: { src: '/media/f1', alt: 'ห้อง 301 แอร์ 24 ตร.ม.' } })}
      />,
    );
    const img = screen.getByRole('img', { name: 'ห้อง 301 แอร์ 24 ตร.ม.' });
    expect(img.getAttribute('src')).toMatch(/^\/media\/f1\/w(480|960|1600)$/);
    expect(img.getAttribute('srcset')).toBe(
      '/media/f1/w480 480w, /media/f1/w960 960w, /media/f1/w1600 1600w',
    );
    expect(img).toHaveAttribute('sizes');
  });

  it('works with the branded placeholder cover', () => {
    render(
      <RoomPhotoCard room={makeRoom({ cover: { src: '/media/placeholder', alt: 'หอพักเทวา' } })} />,
    );
    expect(screen.getByRole('img', { name: 'หอพักเทวา' }).getAttribute('src')).toMatch(
      /^\/media\/placeholder\/w\d+$/,
    );
  });

  it('lazy-loads the picture unless it is the first one on the page', () => {
    const { unmount } = render(<RoomPhotoCard room={makeRoom()} />);
    expect(screen.getByRole('img')).toHaveAttribute('loading', 'lazy');
    unmount();

    render(<RoomPhotoCard room={makeRoom()} preload />);
    expect(screen.getByRole('img')).not.toHaveAttribute('loading', 'lazy');
  });

  it('shows the room number, type, size and monthly rent in whole baht', () => {
    render(
      <RoomPhotoCard
        room={makeRoom({ number: '503', typeName: 'แอร์', sizeSqm: 24.5, rentSatang: 420_000 })}
      />,
    );
    const card = screen.getByRole('article');
    expect(within(card).getByRole('heading', { level: 3 })).toHaveTextContent('ห้อง 503 · แอร์');
    expect(card).toHaveTextContent('24.5 ตร.ม.');
    expect(card).toHaveTextContent('4,200 บาท/เดือน');
  });

  it('shows at most 3 highlight tags', () => {
    render(
      <RoomPhotoCard
        room={makeRoom({ tags: ['ห้องมุม', 'วิวสวน', 'ปรับปรุงใหม่', 'ใกล้ลิฟต์', 'แดดเช้า'] })}
      />,
    );
    const tags = screen.getByRole('list', { name: 'จุดเด่น' });
    expect(
      within(tags)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['ห้องมุม', 'วิวสวน', 'ปรับปรุงใหม่']);
  });

  it('shows no tag list when the room has no tags', () => {
    render(<RoomPhotoCard room={makeRoom({ tags: [] })} />);
    expect(screen.queryByRole('list', { name: 'จุดเด่น' })).not.toBeInTheDocument();
  });

  it('lists the amenities from the API with their icons, in the order given (spec §7)', () => {
    render(
      <RoomPhotoCard
        room={makeRoom({
          amenities: [
            { code: 'air', label: 'แอร์', icon: 'AirVent' },
            { code: 'heater', label: 'เครื่องทำน้ำอุ่น', icon: 'ShowerHead' },
            { code: 'wifi', label: 'Wi-Fi ฟรี', icon: 'Wifi' },
            { code: 'odd', label: 'ตู้เย็น', icon: 'Check' },
          ],
        })}
      />,
    );
    const list = screen.getByRole('list', { name: 'สิ่งอำนวยความสะดวก' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual(['แอร์', 'เครื่องทำน้ำอุ่น', 'Wi-Fi ฟรี', 'ตู้เย็น']);
    expect(items[0]?.querySelector('svg')).toHaveClass('lucide-air-vent');
    expect(items[0]?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(items[3]?.querySelector('svg')).toHaveClass('lucide-check');
  });

  it('shows no amenity list when the room has none', () => {
    render(<RoomPhotoCard room={makeRoom({ amenities: [] })} />);
    expect(screen.queryByRole('list', { name: 'สิ่งอำนวยความสะดวก' })).not.toBeInTheDocument();
  });

  it('shows what moving in costs on the first day, in whole baht', () => {
    render(<RoomPhotoCard room={makeRoom({ moveInTotalSatang: 1_260_000 })} />);
    expect(screen.getByRole('article')).toHaveTextContent('เข้าอยู่วันแรก 12,600 บาท');
  });

  it.each([
    ['AVAILABLE', 'ว่าง', 'lucide-circle-check'],
    ['RESERVED', 'ติดจอง', 'lucide-clock'],
  ] as const)('shows the %s status badge with its icon and word', (status, word, icon) => {
    render(<RoomPhotoCard room={makeRoom({ status })} />);
    const badge = screen.getByText(word);
    expect(badge).toHaveAttribute('data-status', status);
    expect(badge.querySelector('svg')).toHaveClass(icon);
  });

  it('is one link to the room page with the full accessible name', () => {
    render(<RoomPhotoCard room={makeRoom({ number: '503', rentSatang: 420_000 })} />);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/rooms/503');
    expect(links[0]).toHaveAccessibleName('ห้อง 503 แอร์ 4,200 บาทต่อเดือน สถานะ ว่าง');
  });

  it('does not use the orange booking colour: viewing a room is not booking it', () => {
    const { container } = render(<RoomPhotoCard room={makeRoom()} />);
    expect(container.querySelector('.bg-cta')).toBeNull();
    expect(screen.getByText('ดูห้อง')).toHaveClass('bg-primary');
  });
});
