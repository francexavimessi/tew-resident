import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeSite } from '@/test/site-fixtures';

import PublicLayout, { generateMetadata } from './layout';

const getSite = vi.hoisted(() => vi.fn());
const connection = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@/lib/api/server', () => ({ getSite }));
vi.mock('next/server', () => ({ connection }));

beforeEach(() => {
  getSite.mockReset().mockResolvedValue(makeSite());
  connection.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('public layout', () => {
  it('wraps the page in the skip link, header, a focusable main and the footer', async () => {
    render(await PublicLayout({ children: <p>เนื้อหา</p> }));

    expect(screen.getAllByRole('link')[0]).toHaveTextContent('ข้ามไปยังเนื้อหาหลัก');
    expect(screen.getByRole('banner')).toHaveTextContent('หอพักตัวอย่างฟ้าใส');
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main-content');
    expect(main).toHaveAttribute('tabindex', '-1');
    expect(main).toHaveTextContent('เนื้อหา');
  });

  it('puts the address, phone and LINE of the dorm in the footer', async () => {
    render(await PublicLayout({ children: null }));
    const footer = screen.getByRole('contentinfo');
    expect(footer).toHaveTextContent('99/9 ซอยตัวอย่าง ลาดยาว จตุจักร กรุงเทพมหานคร 10900');
    expect(screen.getByRole('link', { name: 'โทร 020000000' })).toHaveAttribute(
      'href',
      'tel:020000000',
    );
    expect(screen.getByRole('link', { name: /^LINE/ })).toHaveAttribute(
      'href',
      'https://line.me/R/ti/p/%40example-dorm',
    );
  });

  it('still frames the page when the API is down, so the page can show its error state', async () => {
    getSite.mockRejectedValue(new Error('connect ECONNREFUSED'));
    render(await PublicLayout({ children: <p>เกิดข้อผิดพลาด</p> }));
    expect(screen.getByRole('banner')).toHaveTextContent('หอพัก');
    expect(screen.getByRole('main')).toHaveTextContent('เกิดข้อผิดพลาด');
  });
});

describe('public layout metadata (AC-34, AC-35)', () => {
  it('resolves relative URLs (canonical, og:url, og:image) on PUBLIC_SITE_URL', async () => {
    vi.stubEnv('PUBLIC_SITE_URL', 'https://dorm.example.com');
    const metadata = await generateMetadata();
    expect(String(metadata.metadataBase)).toBe('https://dorm.example.com/');
  });

  it('is rendered per request, never at build time when PUBLIC_SITE_URL may be unknown', async () => {
    await generateMetadata();
    expect(connection).toHaveBeenCalledOnce();
  });

  it('marks every public page noindex while the site is not indexable (the default)', async () => {
    getSite.mockResolvedValue(makeSite({ indexable: false }));
    expect((await generateMetadata()).robots).toEqual({ index: false, follow: false });
  });

  it('lets the public pages be indexed once the API says the site is indexable', async () => {
    getSite.mockResolvedValue(makeSite({ indexable: true }));
    expect((await generateMetadata()).robots).toBeUndefined();
  });

  it('stays noindex when the API cannot say (fails closed, R10)', async () => {
    getSite.mockRejectedValue(new Error('connect ECONNREFUSED'));
    expect((await generateMetadata()).robots).toEqual({ index: false, follow: false });
  });
});
