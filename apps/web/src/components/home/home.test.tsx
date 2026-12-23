import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { makeSite } from '@/test/site-fixtures';

import { ContactCard } from './ContactCard';
import { Hero } from './Hero';
import { Highlights } from './Highlights';
import { NearbyPlaces } from './NearbyPlaces';

describe('Hero', () => {
  it('names the dorm in the page heading, with its tagline', () => {
    render(<Hero site={makeSite()} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('หอพักตัวอย่างฟ้าใส');
    expect(screen.getByText('ห้องสะอาด สว่าง เดินทางสะดวก')).toBeVisible();
  });

  it('shows the first hero picture right away: it is the likely LCP picture', () => {
    render(<Hero site={makeSite()} />);
    const img = screen.getByRole('img', { name: 'อาคารหอพักด้านหน้า' });
    expect(img).not.toHaveAttribute('loading', 'lazy');
    expect(img.getAttribute('src')).toMatch(/^\/media\/hero-1\/w\d+$/);
  });

  it('falls back to the branded placeholder when there is no hero picture', () => {
    render(<Hero site={makeSite({ heroImages: [] })} />);
    expect(screen.getByRole('img', { name: 'หอพักตัวอย่างฟ้าใส' }).getAttribute('src')).toMatch(
      /^\/media\/placeholder\/w\d+$/,
    );
  });

  it('says how many rooms are free now and links to them in primary blue', () => {
    render(<Hero site={makeSite({ rooms: { availableCount: 12, totalCount: 50 } })} />);
    expect(screen.getByText(/ว่าง 12 ห้อง/)).toHaveTextContent('ว่าง 12 ห้อง จากทั้งหมด 50 ห้อง');
    const cta = screen.getByRole('link', { name: 'ดูห้องว่าง' });
    expect(cta).toHaveAttribute('href', '/rooms');
    expect(cta).toHaveClass('bg-primary');
    expect(cta).not.toHaveClass('bg-cta');
  });
});

describe('Highlights', () => {
  it('lists the facts a room hunter compares, in whole baht', () => {
    render(<Highlights site={makeSite()} />);
    const list = screen.getByRole('list', { name: 'จุดเด่นของหอพัก' });
    const text = within(list)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(text).toEqual([
      'ค่าเช่า3,000–6,500 บาท/เดือน',
      'ห้องว่างตอนนี้17 จาก 50 ห้อง',
      'ค่าน้ำ ค่าไฟน้ำ 18 บาท/หน่วย · ไฟ 8 บาท/หน่วย',
    ]);
  });

  it('shows one price when every room costs the same, and none when there are no rooms', () => {
    const { unmount } = render(
      <Highlights
        site={makeSite({ priceRange: { minRentSatang: 450_000, maxRentSatang: 450_000 } })}
      />,
    );
    expect(screen.getByText('4,500 บาท/เดือน')).toBeVisible();
    unmount();

    render(<Highlights site={makeSite({ priceRange: null })} />);
    expect(screen.queryByText(/ค่าเช่า/)).not.toBeInTheDocument();
  });

  it("shows the dorm's description", () => {
    render(<Highlights site={makeSite()} />);
    expect(screen.getByText('หอพัก 5 ชั้น ใกล้รถไฟฟ้าและร้านสะดวกซื้อ')).toBeVisible();
  });
});

describe('NearbyPlaces', () => {
  it('lists each place with its walking distance as people say it', () => {
    render(<NearbyPlaces places={makeSite().nearbyPlaces} />);
    const items = within(screen.getByRole('list', { name: 'สถานที่ใกล้เคียง' })).getAllByRole(
      'listitem',
    );
    expect(items).toHaveLength(3);
    expect(items[1]).toHaveTextContent('สถานีรถไฟฟ้า');
    expect(items[1]).toHaveTextContent('350 ม.');
    expect(items[1]).toHaveTextContent('เดิน 5 นาที');
    expect(items[2]).toHaveTextContent('1.2 กม.');
  });

  it('renders nothing without places', () => {
    const { container } = render(<NearbyPlaces places={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('ContactCard', () => {
  it('shows the address and the ways to reach the dorm', () => {
    render(<ContactCard site={makeSite()} />);
    expect(screen.getByText('99/9 ซอยตัวอย่าง ลาดยาว จตุจักร กรุงเทพมหานคร 10900')).toBeVisible();
    expect(screen.getByRole('link', { name: /โทร 020000000/ })).toHaveAttribute(
      'href',
      'tel:020000000',
    );
    const line = screen.getByRole('link', { name: /LINE @example-dorm/ });
    expect(line).toHaveAttribute('href', 'https://line.me/R/ti/p/%40example-dorm');
    expect(line).toHaveAttribute('rel', 'noopener noreferrer');
    const map = screen.getByRole('link', { name: /ดูแผนที่/ });
    expect(map).toHaveAttribute('href', 'https://www.google.com/maps?q=13.816,100.56');
    expect(map).toHaveAttribute('target', '_blank');
    expect(map).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('leaves out what the dorm has not set, and any map link that is not https', () => {
    render(
      <ContactCard
        site={makeSite({ phone: null, lineId: null, mapUrl: 'http://maps.example.com' })}
      />,
    );
    expect(screen.queryByRole('link', { name: /โทร/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /LINE/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /ดูแผนที่/ })).not.toBeInTheDocument();
  });
});
