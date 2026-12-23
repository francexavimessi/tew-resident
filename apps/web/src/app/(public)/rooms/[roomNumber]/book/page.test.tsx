import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ServerApi from '@/lib/api/server';
import { makeRoomDetail } from '@/test/room-detail-fixtures';
import { makeSite } from '@/test/site-fixtures';

import BookPage, { generateMetadata } from './page';

const api = vi.hoisted(() => ({ getRoom: vi.fn(), getSite: vi.fn() }));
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
const params = (roomNumber = '301') => ({ params: Promise.resolve({ roomNumber }) });

beforeEach(() => {
  api.getRoom.mockReset().mockResolvedValue(makeRoomDetail());
  api.getSite.mockReset().mockResolvedValue(makeSite());
});

describe('/rooms/[roomNumber]/book (P1 placeholder)', () => {
  it('says online booking is coming soon and how to book now', async () => {
    render(await BookPage(params()));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('จองห้อง 301');
    expect(screen.getByText('เปิดจองออนไลน์เร็ว ๆ นี้')).toBeVisible();
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toHaveAttribute(
      'href',
      'tel:020000000',
    );
    expect(screen.getByRole('link', { name: /^LINE/ })).toHaveAttribute(
      'href',
      'https://line.me/R/ti/p/%40example-dorm',
    );
    expect(screen.getByRole('link', { name: 'กลับไปที่ห้อง 301' })).toHaveAttribute(
      'href',
      '/rooms/301',
    );
  });

  it('is kept out of search engines', async () => {
    expect(await generateMetadata(params())).toMatchObject({
      robots: { index: false, follow: false },
    });
  });

  it('uses the number the API returns, not the one in the URL (AC-18)', async () => {
    api.getRoom.mockResolvedValue(makeRoomDetail({ number: 'A101' }));
    expect(await generateMetadata(params('a101'))).toMatchObject({
      title: 'จองห้อง A101',
      alternates: { canonical: '/rooms/A101/book' },
    });

    const { container } = render(await BookPage(params('a101')));
    expect(screen.getByRole('link', { name: 'กลับไปที่ห้อง A101' })).toHaveAttribute(
      'href',
      '/rooms/A101',
    );
    expect(container.innerHTML).not.toContain('a101');
  });

  it('is a 404 for an unknown room, in the metadata too', async () => {
    api.getRoom.mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'ไม่พบข้อมูลที่ต้องการ'));
    await expect(BookPage(params('9999'))).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(generateMetadata(params('9999'))).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
