import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { ViewToggle } from './ViewToggle';

describe('ViewToggle', () => {
  it('is a labelled navigation with one link per view, photos first', () => {
    render(<ViewToggle current="photos" filters={{}} />);
    const nav = screen.getByRole('navigation', { name: 'มุมมอง' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['รูปห้อง', 'ผังชั้น']);
  });

  it('switches the view in the URL and keeps every filter (AC-41)', () => {
    render(
      <ViewToggle
        current="photos"
        filters={{ floor: '3', type: 'air', min: '3000', max: '5000', available: '1' }}
      />,
    );
    expect(screen.getByRole('link', { name: 'ผังชั้น' })).toHaveAttribute(
      'href',
      '/rooms?view=plan&floor=3&type=air&min=3000&max=5000&available=1',
    );
    expect(screen.getByRole('link', { name: 'รูปห้อง' })).toHaveAttribute(
      'href',
      '/rooms?view=photos&floor=3&type=air&min=3000&max=5000&available=1',
    );
  });

  it.each([
    ['photos', 'รูปห้อง', 'ผังชั้น'],
    ['plan', 'ผังชั้น', 'รูปห้อง'],
  ] as const)('marks the %s view as current', (view, current, other) => {
    render(<ViewToggle current={view} filters={{}} />);
    expect(screen.getByRole('link', { name: current })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: other })).not.toHaveAttribute('aria-current');
  });

  it('draws its icons for sighted users only', () => {
    render(<ViewToggle current="plan" filters={{}} />);
    for (const link of screen.getAllByRole('link')) {
      expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
  });
});
