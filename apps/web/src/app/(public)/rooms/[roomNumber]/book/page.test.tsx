import { render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ServerApi from '@/lib/api/server';
import { fakeTurnstile } from '@/test/fake-turnstile';
import { makeRoomDetail } from '@/test/room-detail-fixtures';
import { makeRoom } from '@/test/room-fixtures';
import { makeSite } from '@/test/site-fixtures';

import BookPage, { generateMetadata } from './page';

const api = vi.hoisted(() => ({
  getRoom: vi.fn(),
  getSite: vi.fn(),
  getRoomSuggestions: vi.fn(),
}));
vi.mock('@/lib/api/server', async (importOriginal) => {
  const actual = await importOriginal<typeof ServerApi>();
  return { ...actual, ...api };
});
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const { ApiError } = await import('@/lib/api/server');
const params = (roomNumber = '301') => ({ params: Promise.resolve({ roomNumber }) });

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  fakeTurnstile();
  api.getRoom.mockReset().mockResolvedValue(makeRoomDetail());
  api.getSite.mockReset().mockResolvedValue(makeSite());
  api.getRoomSuggestions.mockReset().mockResolvedValue([makeRoom({ number: '302' })]);
});
afterEach(() => {
  delete window.turnstile;
});

describe('/rooms/[roomNumber]/book', () => {
  it('has the form in the HTML of the server, with the costs of the move', async () => {
    const html = renderToString(await BookPage(params()));
    expect(html).toContain('จองห้อง 301');
    expect(html).toContain('name="contactEmail"');
    expect(html).toContain('14,000');
    expect(html).toContain('จองฟรี ยังไม่ต้องโอนเงิน');
  });

  it('asks for a slip, and does not call it free, once the dorm wants one (AC-52)', async () => {
    api.getSite.mockResolvedValue(
      makeSite({ features: { requireDepositSlip: true, visitsEnabled: false } }),
    );
    const { container } = render(await BookPage(params()));
    expect(container).not.toHaveTextContent('ยังไม่ต้องโอนเงิน');
    expect(container).toHaveTextContent('ต้องแนบสลิปมัดจำ');
  });

  it('offers free rooms instead of a form for a room that is not free', async () => {
    api.getRoom.mockResolvedValue(makeRoomDetail({ status: 'RESERVED' }));
    render(await BookPage(params()));
    expect(screen.queryByLabelText('อีเมล')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /302/ })).toHaveAttribute('href', '/rooms/302/book');
    expect(screen.getByRole('link', { name: 'ดูการจองของฉัน' })).toHaveAttribute(
      'href',
      '/my/bookings',
    );
  });

  it('works when neither the profile nor the suggestions can be loaded', async () => {
    api.getSite.mockRejectedValue(new Error('down'));
    api.getRoomSuggestions.mockRejectedValue(new Error('down'));
    render(await BookPage(params()));
    expect(screen.getByLabelText('อีเมล')).toBeVisible();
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
