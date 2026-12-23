import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ServerApi from '@/lib/api/server';
import { makeRoomDetail } from '@/test/room-detail-fixtures';
import { makeRoom } from '@/test/room-fixtures';
import { makeSite } from '@/test/site-fixtures';

import RoomPage, { generateMetadata } from './page';

const api = vi.hoisted(() => ({ getRoom: vi.fn(), getSite: vi.fn(), getRoomSuggestions: vi.fn() }));
vi.mock('@/lib/api/server', async (importOriginal) => {
  const actual = await importOriginal<typeof ServerApi>();
  return { ...actual, ...api };
});
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const { ApiError } = await import('@/lib/api/server');

async function renderRoom(roomNumber = '301') {
  return render(await RoomPage({ params: Promise.resolve({ roomNumber }) }));
}

function jsonLd(container: HTMLElement): unknown[] {
  return [...container.querySelectorAll('script[type="application/ld+json"]')].map(
    (script) => JSON.parse(script.textContent ?? '') as unknown,
  );
}

beforeEach(() => {
  api.getRoom.mockReset().mockResolvedValue(makeRoomDetail());
  api.getSite.mockReset().mockResolvedValue(makeSite());
  api.getRoomSuggestions
    .mockReset()
    .mockResolvedValue([
      makeRoom({ number: '305' }),
      makeRoom({ number: '101', typeCode: 'fan', typeName: 'พัดลม' }),
    ]);
});

describe('/rooms/[roomNumber]', () => {
  it('does not call booking free once the dorm wants a deposit slip (AC-52, G20)', async () => {
    const { container, unmount } = await renderRoom();
    expect(container).toHaveTextContent('จองฟรี ยังไม่ต้องโอนเงิน');
    unmount();
    api.getSite.mockResolvedValue(
      makeSite({ features: { requireDepositSlip: true, visitsEnabled: false } }),
    );
    const { container: strict } = await renderRoom();
    expect(strict).not.toHaveTextContent('จองฟรี ยังไม่ต้องโอนเงิน');
  });

  it('shows pictures, size, amenities, rent, deposit and status (AC-3)', async () => {
    await renderRoom();
    expect(api.getRoom).toHaveBeenCalledWith('301');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ห้อง 301');
    expect(
      within(screen.getByRole('list', { name: 'รูปห้อง 301' })).getAllByRole('img'),
    ).toHaveLength(5);
    expect(screen.getByText('แอร์ · 24 ตร.ม. · ชั้น 3')).toBeVisible();
    expect(screen.getByRole('list', { name: 'สิ่งอำนวยความสะดวก' })).toBeVisible();
    const price = screen.getByRole('region', { name: 'ราคาและการจอง' });
    expect(price).toHaveTextContent('4,500 บาท/เดือน');
    expect(price).toHaveTextContent('เงินประกัน 9,000 บาท');
    expect(screen.getAllByText('ว่าง')[0]).toHaveAttribute('data-status', 'AVAILABLE');
  });

  it('has the move-in costs, rates, promises, floor plan, tour and nearby places (AC-42)', async () => {
    await renderRoom();
    expect(screen.getByRole('table', { name: 'ค่าใช้จ่ายวันเข้าอยู่' })).toHaveTextContent('14,000 บาท');
    expect(screen.getByText(/ค่าน้ำ 18 บาท\/หน่วย/)).toBeVisible();
    expect(screen.getByRole('list', { name: 'จองกับเรา' })).toBeVisible();
    expect(screen.getByRole('img', { name: 'แผนผังห้องแบบแอร์' })).toBeVisible();
    expect(screen.getByRole('link', { name: /ทัวร์ 360°/ })).toHaveAttribute(
      'href',
      'https://example.com/tour/air',
    );
    const nearby = screen.getByRole('region', { name: 'ทำเลและสถานที่ใกล้เคียง' });
    expect(nearby).toHaveTextContent('350 ม.');
    expect(within(nearby).getByRole('link', { name: /เปิดแผนที่/ })).toHaveAttribute(
      'href',
      'https://www.google.com/maps?q=13.816,100.56',
    );
  });

  it('offers booking twice for an available room: price card (desktop) and bottom bar (phone)', async () => {
    await renderRoom();
    const book = screen.getAllByRole('link', { name: 'จองห้องนี้' });
    expect(book).toHaveLength(2);
    for (const link of book) expect(link).toHaveAttribute('href', '/rooms/301/book');
  });

  it('offers a viewing beside each booking button, unless the dorm takes none (AC-57)', async () => {
    const { unmount } = await renderRoom();
    expect(screen.queryByRole('link', { name: 'นัดดูห้อง' })).not.toBeInTheDocument();
    unmount();
    api.getSite.mockResolvedValue(
      makeSite({ features: { requireDepositSlip: false, visitsEnabled: true } }),
    );
    const { unmount: close } = await renderRoom();
    const visit = screen.getAllByRole('link', { name: 'นัดดูห้อง' });
    expect(visit).toHaveLength(2);
    for (const link of visit) expect(link).toHaveAttribute('href', '/visit?room=301');
    close();
    api.getRoom.mockResolvedValue(makeRoomDetail({ status: 'RESERVED' }));
    await renderRoom();
    expect(screen.queryByRole('link', { name: 'นัดดูห้อง' })).not.toBeInTheDocument();
  });

  it.each(['RESERVED', 'OCCUPIED', 'MAINTENANCE'] as const)(
    'has no booking button anywhere for a %s room (AC-3)',
    async (status) => {
      api.getRoom.mockResolvedValue(makeRoomDetail({ status }));
      await renderRoom();
      expect(screen.queryByRole('link', { name: 'จองห้องนี้' })).not.toBeInTheDocument();
      expect(document.querySelector('.bg-cta')).toBeNull();
    },
  );

  it('leaves out the floor plan and tour when the room has none', async () => {
    api.getRoom.mockResolvedValue(makeRoomDetail({ floorPlan: null, tourUrl: null }));
    await renderRoom();
    expect(screen.queryByRole('heading', { name: 'แผนผังห้อง' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /ทัวร์ 360°/ })).not.toBeInTheDocument();
  });

  it('asks for 3 other free rooms, this type first, and does without them if that fails', async () => {
    await renderRoom();
    expect(api.getRoomSuggestions).toHaveBeenCalledWith({
      limit: 3,
      exclude: '301',
      type: 'air',
    });
    const others = screen.getByRole('region', { name: 'ห้องอื่นที่ยังว่าง' });
    expect(
      within(within(others).getByRole('list'))
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    ).toEqual(['/rooms/305', '/rooms/101']);

    api.getRoomSuggestions.mockRejectedValue(new ApiError(500, 'INTERNAL', 'เกิดข้อผิดพลาด'));
    document.body.innerHTML = '';
    await renderRoom();
    expect(screen.queryByRole('region', { name: 'ห้องอื่นที่ยังว่าง' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ห้อง 301');
  });

  it('has the bottom bar for phones, marked for the end-of-page padding in globals.css', async () => {
    await renderRoom();
    const bar = screen.getByRole('group', { name: 'จองและติดต่อ' });
    expect(bar).toHaveClass('lg:hidden');
    expect(bar).toHaveAttribute('data-sticky-action-bar');
  });

  it('is a 404 for a room the API does not know (unknown or archived)', async () => {
    api.getRoom.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการ'));
    await expect(RoomPage({ params: Promise.resolve({ roomNumber: '9999' }) })).rejects.toThrow(
      'NEXT_NOT_FOUND',
    );
  });

  it('lets any other API failure reach the error page', async () => {
    api.getRoom.mockRejectedValue(new ApiError(500, 'INTERNAL', 'เกิดข้อผิดพลาด'));
    await expect(RoomPage({ params: Promise.resolve({ roomNumber: '301' }) })).rejects.toThrow(
      'เกิดข้อผิดพลาด',
    );
  });
});

describe('/rooms/[roomNumber] SEO', () => {
  it('describes the room as a Product with an Offer in THB per month (AC-36)', async () => {
    const { container } = await renderRoom();
    expect(jsonLd(container)).toEqual([
      expect.objectContaining({
        '@type': 'Product',
        additionalType: 'https://schema.org/Room',
        name: 'ห้อง 301 แอร์',
        offers: expect.objectContaining({
          price: '4500.00',
          priceCurrency: 'THB',
          availability: 'https://schema.org/InStock',
          seller: { '@id': 'http://localhost:3000/#lodging' },
        }),
      }),
    ]);
  });

  it('still has its JSON-LD when the dorm profile cannot be loaded', async () => {
    api.getSite.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const { container } = await renderRoom();
    expect(jsonLd(container)).toHaveLength(1);
  });

  it('has the room, rent and dorm in the title, its own canonical and its cover as og:image (AC-34, AC-43)', async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ roomNumber: '301' }) });
    expect(metadata.title).toBe('ห้อง 301 แอร์ 24 ตร.ม. 4,500 บาท/เดือน | หอพักตัวอย่างฟ้าใส');
    expect(metadata.alternates?.canonical).toBe('/rooms/301');
    expect(metadata.openGraph?.images).toEqual([
      expect.objectContaining({ url: makeRoomDetail().ogImage, width: 1200, height: 630 }),
    ]);
  });

  it('uses the number the API returns, not the one in the URL: /rooms/a101 is room A101 (AC-18)', async () => {
    api.getRoom.mockResolvedValue(makeRoomDetail({ number: 'A101' }));
    const metadata = await generateMetadata({ params: Promise.resolve({ roomNumber: 'a101' }) });
    expect(metadata.title).toContain('ห้อง A101 ');
    expect(metadata.alternates?.canonical).toBe('/rooms/A101');
    expect(metadata.openGraph).toMatchObject({ url: '/rooms/A101' });

    const { container } = await renderRoom('a101');
    expect(jsonLd(container)).toEqual([
      expect.objectContaining({
        '@id': 'http://localhost:3000/rooms/A101#room',
        url: 'http://localhost:3000/rooms/A101',
        sku: 'A101',
      }),
    ]);
    expect(container.innerHTML).not.toContain('a101');
    for (const link of screen.getAllByRole('link', { name: 'จองห้องนี้' })) {
      expect(link).toHaveAttribute('href', '/rooms/A101/book');
    }
    expect(api.getRoomSuggestions).toHaveBeenCalledWith(
      expect.objectContaining({ exclude: 'A101' }),
    );
  });

  it('is a 404 in the metadata too for a room the API does not know', async () => {
    api.getRoom.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการ'));
    await expect(
      generateMetadata({ params: Promise.resolve({ roomNumber: '9999' }) }),
    ).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
