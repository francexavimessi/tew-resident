import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PublicRooms } from '@/lib/api/public-types';
import type * as ServerApi from '@/lib/api/server';
import { makeFloor, makeRooms } from '@/test/room-fixtures';
import { makeSite } from '@/test/site-fixtures';

import RoomsPage, { generateMetadata } from './page';

const api = vi.hoisted(() => ({
  getRooms: vi.fn(),
  getRoomTypes: vi.fn(),
  getSite: vi.fn(),
}));

vi.mock('@/lib/api/server', async (importOriginal) => {
  const actual = await importOriginal<typeof ServerApi>();
  return {
    ...actual,
    getRooms: api.getRooms,
    getRoomTypes: api.getRoomTypes,
    getSite: api.getSite,
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));

const { ApiError } = await import('@/lib/api/server');

function roomsData(overrides: Partial<PublicRooms> = {}): PublicRooms {
  const floors = [
    makeFloor(5, makeRooms(5, ['AVAILABLE', 'OCCUPIED', 'AVAILABLE'])),
    makeFloor(4, makeRooms(4, ['RESERVED', 'MAINTENANCE'])),
  ];
  return {
    floors,
    summary: { availableCount: 2, totalCount: 5 },
    floorOptions: floors.map(({ number, label }) => ({ number, label })),
    ...overrides,
  };
}

async function renderPage(params: Record<string, string | string[]> = {}) {
  render(await RoomsPage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  api.getSite.mockReset().mockResolvedValue(makeSite());
  api.getRooms.mockReset().mockResolvedValue(roomsData());
  api.getRoomTypes.mockReset().mockResolvedValue([
    { code: 'fan', name: 'พัดลม' },
    { code: 'air', name: 'แอร์' },
  ]);
});

describe('/rooms', () => {
  it('heads the page with the free rooms out of all rooms (AC-1)', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ห้องว่าง 2 ห้อง');
    expect(screen.getByText('จากทั้งหมด 5 ห้อง')).toBeVisible();
  });

  it('opens on the photo cards when the URL has no view (AC-41)', async () => {
    await renderPage();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'รูปห้อง' })).toHaveAttribute('aria-current', 'page');
  });

  it('shows the floor plan for view=plan, one tile per room in each floor (AC-1)', async () => {
    await renderPage({ view: 'plan' });
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    const floor5 = screen.getByRole('region', { name: 'ชั้น 5 · ว่าง 2/3 ห้อง' });
    expect(
      within(floor5)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href')),
    ).toEqual(['/rooms/501', '/rooms/502', '/rooms/503']);
    expect(screen.getByRole('link', { name: 'ผังชั้น' })).toHaveAttribute('aria-current', 'page');
  });

  it('lists the floors top first, as the API sends them', async () => {
    await renderPage({ view: 'plan' });
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      'ชั้น 5 · ว่าง 2/3 ห้อง',
      'ชั้น 4 · ว่าง 0/2 ห้อง',
    ]);
  });

  it('asks the API with the filters of the URL and keeps them in the chips (AC-2)', async () => {
    await renderPage({ view: 'plan', floor: '5', type: 'air', available: '1', utm: 'x' });
    expect(api.getRooms).toHaveBeenCalledWith({ floor: '5', type: 'air', available: '1' });

    const chips = screen.getByRole('navigation', { name: 'เลือกชั้น' });
    expect(within(chips).getByRole('link', { name: 'ทั้งหมด' })).toHaveAttribute(
      'href',
      '/rooms?view=plan&type=air&available=1',
    );
    expect(within(chips).getByRole('link', { name: 'ชั้น 4' })).toHaveAttribute(
      'href',
      '/rooms?view=plan&floor=4&type=air&available=1',
    );
    expect(within(chips).getByRole('link', { name: 'ชั้น 5' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('says why a floor is empty in words that fit the filters', async () => {
    api.getRooms.mockResolvedValue(
      roomsData({ floors: [makeFloor(4, [], { availableCount: 0, totalCount: 2 })] }),
    );
    await renderPage({ available: '1' });
    expect(screen.getByText('ยังไม่มีห้องว่างในชั้นนี้')).toBeVisible();
  });

  it('shows an empty state with a way back when nothing matches', async () => {
    api.getRooms.mockResolvedValue(
      roomsData({ floors: [], summary: { availableCount: 0, totalCount: 0 } }),
    );
    await renderPage({ floor: '99', view: 'plan' });
    expect(screen.getByText('ไม่มีห้องที่ตรงกับตัวกรอง')).toBeVisible();
    expect(screen.getByRole('link', { name: 'ดูห้องทั้งหมด' })).toHaveAttribute(
      'href',
      '/rooms?view=plan',
    );
  });

  it("shows the API's Thai message for a bad filter instead of failing (QA-P1-PUB-11)", async () => {
    api.getRooms.mockRejectedValue(
      new ApiError(400, 'VALIDATION', 'ข้อมูลไม่ถูกต้อง', {
        min: 'ราคาต้องเป็นจำนวนเต็มบาท ไม่เกิน 21,474,836 บาท',
      }),
    );
    await renderPage({ min: 'abc' });

    expect(screen.getByRole('spinbutton', { name: 'ราคาต่ำสุด (บาท)' })).toHaveAccessibleDescription(
      'ราคาต้องเป็นจำนวนเต็มบาท ไม่เกิน 21,474,836 บาท',
    );
    expect(screen.getByText('ตัวกรองไม่ถูกต้อง')).toBeVisible();
    expect(screen.getByRole('link', { name: 'ล้างตัวกรอง' })).toHaveAttribute('href', '/rooms');
  });

  it('lets any other API failure reach the error page', async () => {
    api.getRooms.mockRejectedValue(new ApiError(500, 'INTERNAL', 'เกิดข้อผิดพลาด'));
    await expect(RoomsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow();
  });
});

describe('/rooms metadata (AC-34)', () => {
  it('has the free rooms of the whole dorm in the title and /rooms as canonical', async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe('ห้องว่าง 17 ห้อง | หอพักตัวอย่างฟ้าใส');
    expect(metadata.alternates?.canonical).toBe('/rooms');
    expect(metadata.openGraph).toMatchObject({ url: '/rooms', images: [expect.anything()] });
  });

  it('still has a title when the dorm profile cannot be loaded', async () => {
    api.getSite.mockRejectedValue(new Error('connect ECONNREFUSED'));
    expect((await generateMetadata()).title).toBe('ห้องว่าง');
  });
});
