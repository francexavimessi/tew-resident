import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { makeRoom } from '@/test/room-fixtures';
import { makeSite } from '@/test/site-fixtures';

import HomePage, { generateMetadata } from './page';

const api = vi.hoisted(() => ({ getSite: vi.fn(), getRoomSuggestions: vi.fn() }));
vi.mock('@/lib/api/server', () => api);

beforeEach(() => {
  api.getSite.mockReset().mockResolvedValue(makeSite());
  api.getRoomSuggestions
    .mockReset()
    .mockResolvedValue([
      makeRoom({ number: '301' }),
      makeRoom({ number: '101', typeCode: 'fan', typeName: 'พัดลม', rentSatang: 300_000 }),
    ]);
});

function jsonLd(container: HTMLElement): unknown[] {
  return [...container.querySelectorAll('script[type="application/ld+json"]')].map(
    (script) => JSON.parse(script.textContent ?? '') as unknown,
  );
}

describe('home page /', () => {
  it('shows the dorm, its free rooms, highlights, nearby places and contacts', async () => {
    render(await HomePage());

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('หอพักตัวอย่างฟ้าใส');
    expect(screen.getByText('ว่าง 17 ห้อง จากทั้งหมด 50 ห้อง')).toBeVisible();
    expect(screen.getByRole('link', { name: 'ดูห้องว่าง' })).toHaveAttribute('href', '/rooms');
    expect(screen.getByRole('heading', { level: 2, name: 'จุดเด่น' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: 'ทำเลและสถานที่ใกล้เคียง' })).toBeVisible();
    expect(screen.getByRole('list', { name: 'สถานที่ใกล้เคียง' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: 'ที่ตั้งและติดต่อ' })).toBeVisible();
  });

  it('shows up to 6 free rooms as photo cards and the way to all rooms (AC-34)', async () => {
    render(await HomePage());
    expect(api.getRoomSuggestions).toHaveBeenCalledWith({ limit: 6 });

    const section = screen.getByRole('region', { name: 'ห้องว่างพร้อมจอง' });
    const cards = within(section).getAllByRole('article');
    expect(cards).toHaveLength(2);
    expect(cards[1]).toHaveTextContent('ห้อง 101 · พัดลม');
    expect(cards[1]).toHaveTextContent('3,000 บาท/เดือน');
    expect(within(cards[1]!).getByText('ว่าง')).toHaveAttribute('data-status', 'AVAILABLE');
    expect(within(section).getByRole('link', { name: 'ดูห้องทั้งหมด' })).toHaveAttribute(
      'href',
      '/rooms',
    );
  });

  it.each([
    ['no room is free', () => api.getRoomSuggestions.mockResolvedValue([])],
    [
      'the free rooms cannot be loaded',
      () => api.getRoomSuggestions.mockRejectedValue(new Error('connect ECONNREFUSED')),
    ],
  ])('leaves the rooms out, and nothing else, when %s', async (_, arrange) => {
    arrange();
    render(await HomePage());
    expect(screen.queryByRole('region', { name: 'ห้องว่างพร้อมจอง' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('หอพักตัวอย่างฟ้าใส');
    expect(screen.getByRole('link', { name: 'ดูห้องว่าง' })).toHaveAttribute('href', '/rooms');
    expect(screen.getByRole('heading', { level: 2, name: 'ที่ตั้งและติดต่อ' })).toBeVisible();
  });

  it('describes the dorm as a LodgingBusiness in JSON-LD (AC-36)', async () => {
    const { container } = render(await HomePage());
    expect(jsonLd(container)).toEqual([
      expect.objectContaining({
        '@type': 'LodgingBusiness',
        '@id': 'http://localhost:3000/#lodging',
        name: 'หอพักตัวอย่างฟ้าใส',
        priceRange: '฿3,000–฿6,500',
      }),
    ]);
  });

  it('has a title with the dorm, where it is and its lowest rent, and / as canonical (AC-34)', async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe('หอพักตัวอย่างฟ้าใส หอพักใกล้จตุจักร กรุงเทพมหานคร ค่าเช่าเริ่ม 3,000 บาท/เดือน');
    expect(metadata.alternates?.canonical).toBe('/');
    expect(metadata.openGraph).toMatchObject({ url: '/', locale: 'th_TH' });
  });
});
