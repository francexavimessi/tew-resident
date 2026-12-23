import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makeRoomDetail } from '@/test/room-detail-fixtures';

import { RoomGallery } from './RoomGallery';

const room = makeRoomDetail();

describe('RoomGallery', () => {
  it('lists every picture in a strip that swipes with CSS alone (no JavaScript)', () => {
    render(<RoomGallery roomNumber="301" items={room.gallery} />);
    const strip = screen.getByRole('list', { name: 'รูปห้อง 301' });
    expect(within(strip).getAllByRole('listitem')).toHaveLength(5);
    expect(strip).toHaveClass('overflow-x-auto', 'snap-x', 'snap-mandatory');
  });

  it('loads the first picture eagerly and the rest lazily, each with its Thai alt', () => {
    render(<RoomGallery roomNumber="301" items={room.gallery} />);
    const images = within(screen.getByRole('list', { name: 'รูปห้อง 301' })).getAllByRole('img');
    expect(images.map((img) => img.getAttribute('alt'))).toEqual(room.gallery.map((g) => g.alt));
    expect(images[0]).not.toHaveAttribute('loading', 'lazy');
    for (const img of images.slice(1)) expect(img).toHaveAttribute('loading', 'lazy');
    for (const img of images) expect(img.getAttribute('alt')).toMatch(/[ก-๙]/);
  });

  it('links each picture to its full size, which the lightbox opens instead when JS runs', () => {
    render(<RoomGallery roomNumber="301" items={room.gallery} />);
    const links = within(screen.getByRole('list', { name: 'รูปห้อง 301' })).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual(
      room.gallery.map((g) => `${g.src}/w1600`),
    );
    expect(links.map((a) => a.getAttribute('data-gallery-index'))).toEqual([
      '0',
      '1',
      '2',
      '3',
      '4',
    ]);
    expect(links[1]).toHaveAccessibleName('ดูรูปเต็มจอ: ห้อง 301 แอร์ 24 ตร.ม. มุมโต๊ะ (รูปที่ 2 จาก 5)');
  });

  it('jumps to each category of pictures (ห้อง / ห้องน้ำ / วิว / ส่วนกลาง) with a count', () => {
    render(<RoomGallery roomNumber="301" items={room.gallery} />);
    const nav = screen.getByRole('navigation', { name: 'หมวดรูป' });
    const chips = within(nav).getAllByRole('link');
    expect(chips.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['ห้อง 2', '#gallery-photo-1'],
      ['ห้องน้ำ 1', '#gallery-photo-3'],
      ['วิว 1', '#gallery-photo-4'],
      ['ส่วนกลาง 1', '#gallery-photo-5'],
    ]);
    expect(document.getElementById('gallery-photo-3')).toContainElement(
      screen.getByRole('img', { name: 'ห้อง 301 แอร์ 24 ตร.ม. – ห้องน้ำ' }),
    );
  });

  it('shows captions, and no category chips for one picture without a category', () => {
    const { unmount } = render(<RoomGallery roomNumber="301" items={room.gallery} />);
    expect(screen.getByText('วิวสวน')).toBeVisible();
    unmount();

    render(
      <RoomGallery
        roomNumber="101"
        items={[{ src: '/media/placeholder', alt: 'หอพักตัวอย่าง', category: null, caption: null }]}
      />,
    );
    expect(screen.queryByRole('navigation', { name: 'หมวดรูป' })).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'หอพักตัวอย่าง' }).getAttribute('src')).toMatch(
      /^\/media\/placeholder\/w\d+$/,
    );
  });
});
