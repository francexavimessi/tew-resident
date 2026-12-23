import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { makeSite } from '@/test/site-fixtures';

import PrivacyPage, { generateMetadata } from './page';

const getSite = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/server', () => ({ getSite }));

beforeEach(() => {
  getSite.mockReset().mockResolvedValue(makeSite());
});

function section(name: string): HTMLElement {
  return screen.getByRole('region', { name });
}

describe('/privacy (draft until Q9 is answered)', () => {
  it('says plainly, before anything else, that the text is a draft', async () => {
    render(await PrivacyPage());
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('ประกาศความเป็นส่วนตัว');
    const notice = screen.getByRole('note');
    expect(notice).toHaveTextContent('ร่าง — รอยืนยันข้อความ');
    expect(notice).toBeVisible();
    // The notice comes before the first section, so nobody reads the text as final.
    const firstSection = screen.getAllByRole('region')[0];
    expect(firstSection).toBeDefined();
    expect(
      notice.compareDocumentPosition(firstSection as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('names the dorm from the settings', async () => {
    render(await PrivacyPage());
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('หอพักตัวอย่างฟ้าใส');
  });

  it('says what the forms collect, and what stays in the browser', async () => {
    render(await PrivacyPage());
    const collected = section('ข้อมูลที่เราเก็บ');
    expect(collected).toHaveTextContent('จองห้องหรือค้นหาการจอง');
    expect(collected).toHaveTextContent('ไม่เกิน 2 ชั่วโมง');
    for (const item of ['ชื่อ', 'เบอร์โทรศัพท์', 'อีเมล', 'สลิปการโอนเงิน']) {
      expect(collected).toHaveTextContent(item);
    }
  });

  it('says why it is collected, how long it is kept, and who processes it', async () => {
    render(await PrivacyPage());
    expect(section('เหตุผลที่เก็บข้อมูล')).toHaveTextContent('ยืนยันการจอง');
    expect(section('ระยะเวลาที่เก็บข้อมูล')).toHaveTextContent('จะกำหนดก่อนเปิดใช้งานจริง');
    expect(section('การเปิดเผยข้อมูล')).toHaveTextContent('Cloudflare Turnstile');
  });

  it('gives the dorm’s phone, LINE and address for data requests', async () => {
    render(await PrivacyPage());
    const contact = section('สิทธิของคุณและช่องทางติดต่อ');
    expect(within(contact).getByRole('link', { name: 'โทร 020000000' })).toHaveAttribute(
      'href',
      'tel:020000000',
    );
    expect(within(contact).getByRole('link', { name: /^LINE @example-dorm/ })).toHaveAttribute(
      'href',
      'https://line.me/R/ti/p/%40example-dorm',
    );
    expect(contact).toHaveTextContent('99/9 ซอยตัวอย่าง ลาดยาว จตุจักร กรุงเทพมหานคร 10900');
  });

  it('still shows the notice when the dorm profile cannot be loaded', async () => {
    getSite.mockRejectedValue(new Error('connect ECONNREFUSED'));
    render(await PrivacyPage());
    expect(screen.getByRole('note')).toHaveTextContent('ร่าง — รอยืนยันข้อความ');
    expect(section('สิทธิของคุณและช่องทางติดต่อ')).toHaveTextContent('ติดต่อหอพัก');
  });

  it('has its own title, description and canonical (AC-34)', async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe('ประกาศความเป็นส่วนตัว | หอพักตัวอย่างฟ้าใส');
    expect(metadata.alternates?.canonical).toBe('/privacy');
    expect(metadata.description).toContain('ร่าง');
  });
});
