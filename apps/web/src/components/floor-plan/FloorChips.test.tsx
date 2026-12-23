import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { FloorChips } from './FloorChips';

const floors = [5, 4, 3].map((n) => ({ number: n, label: `ชั้น ${n}` }));
const hrefFor = (floor: number | null) =>
  floor === null ? '/rooms?view=plan' : `/rooms?view=plan&floor=${floor}`;

describe('FloorChips', () => {
  it('is a labelled navigation of links: "ทั้งหมด" first, then each floor', () => {
    render(<FloorChips floors={floors} selected={null} hrefFor={hrefFor} />);
    const nav = screen.getByRole('navigation', { name: 'เลือกชั้น' });
    const links = within(nav).getAllByRole('link');

    expect(links.map((a) => a.textContent)).toEqual(['ทั้งหมด', 'ชั้น 5', 'ชั้น 4', 'ชั้น 3']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/rooms?view=plan',
      '/rooms?view=plan&floor=5',
      '/rooms?view=plan&floor=4',
      '/rooms?view=plan&floor=3',
    ]);
  });

  it('marks "ทั้งหมด" as current when no floor is selected', () => {
    render(<FloorChips floors={floors} selected={null} hrefFor={hrefFor} />);
    expect(screen.getByRole('link', { name: 'ทั้งหมด' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'ชั้น 4' })).not.toHaveAttribute('aria-current');
  });

  it('marks the selected floor as current', () => {
    render(<FloorChips floors={floors} selected={4} hrefFor={hrefFor} />);
    expect(screen.getByRole('link', { name: 'ชั้น 4' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'ทั้งหมด' })).not.toHaveAttribute('aria-current');
  });

  it('has touch targets at least 44px high', () => {
    render(<FloorChips floors={floors} selected={null} hrefFor={hrefFor} />);
    for (const link of screen.getAllByRole('link')) expect(link).toHaveClass('min-h-11');
  });

  it('scrolls sideways inside its own box instead of widening the page', () => {
    render(<FloorChips floors={floors} selected={null} hrefFor={hrefFor} />);
    expect(screen.getByRole('list')).toHaveClass('overflow-x-auto');
  });
});
