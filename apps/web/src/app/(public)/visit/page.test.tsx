import { render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as ServerApi from '@/lib/api/server';
import { fakeTurnstile } from '@/test/fake-turnstile';
import { makeFloor, makeRoom } from '@/test/room-fixtures';
import { makeSite } from '@/test/site-fixtures';
import { makeOptions } from '@/test/visit-fixtures';

import VisitPage, { metadata } from './page';

const api = vi.hoisted(() => ({ getRooms: vi.fn(), getSite: vi.fn(), getVisitSlots: vi.fn() }));
vi.mock('@/lib/api/server', async (importOriginal) => {
  const actual = await importOriginal<typeof ServerApi>();
  return { ...actual, ...api };
});

const open = { features: { requireDepositSlip: false, visitsEnabled: true } };
const page = (room?: string | string[]) =>
  VisitPage({ searchParams: Promise.resolve(room === undefined ? {} : { room }) });

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  fakeTurnstile();
  api.getSite.mockReset().mockResolvedValue(makeSite(open));
  api.getVisitSlots.mockReset().mockResolvedValue(makeOptions().slots);
  api.getRooms.mockReset().mockResolvedValue({
    floors: [makeFloor(3, [makeRoom({ number: '301' }), makeRoom({ number: 'A302' })])],
    summary: { availableCount: 2, totalCount: 2 },
    floorOptions: [],
  });
});
afterEach(() => {
  delete window.turnstile;
});

describe('/visit', () => {
  it('has the form in the HTML of the server, with only the free rooms', async () => {
    const html = renderToString(await page());
    expect(html).toContain('name="contactEmail"');
    expect(html).toContain('นัดดูห้องไม่ล็อกห้อง');
    expect(api.getRooms).toHaveBeenCalledWith({ available: '1' });
  });

  it('chooses the room of ?room=, in any letter case', async () => {
    render(await page('a302'));
    expect(screen.getByRole('checkbox', { name: /^A302/ })).toBeChecked();
  });

  it('never repeats a ?room= that cannot be a room number', async () => {
    const { container } = render(await page(['โทร 1234 รับส่วนลด', '301']));
    expect(container).not.toHaveTextContent('ส่วนลด');
  });

  it('shows how to reach the dorm while viewings are off', async () => {
    api.getSite.mockResolvedValue(makeSite());
    api.getVisitSlots.mockResolvedValue([]);
    render(await page('301'));
    expect(screen.getByRole('heading', { name: 'ยังไม่เปิดรับนัดดูห้องทางเว็บ' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toBeVisible();
  });

  it('works without the profile of the dorm', async () => {
    api.getSite.mockRejectedValue(new Error('down'));
    render(await page());
    expect(screen.getByLabelText('อีเมล')).toBeVisible();
  });

  it('is kept out of search engines', () => {
    expect(metadata).toMatchObject({ title: 'นัดดูห้อง', robots: { index: false, follow: false } });
  });
});
