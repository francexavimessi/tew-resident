import { describe, expect, it } from 'vitest';

import {
  COLORS,
  CONTRAST_PAIRS,
  contrastRatio,
  cssColorVariables,
  MIN_GRAPHIC_CONTRAST,
  MIN_TEXT_CONTRAST,
  ROOM_STATUS_TOKENS,
} from './design-tokens';
import { ROOM_STATUSES } from './room-status';

const round2 = (value: number) => Math.round(value * 100) / 100;

describe('contrastRatio (WCAG 2.1)', () => {
  it('gives 21:1 for black on white, in either order', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 10);
    expect(contrastRatio('#FFFFFF', '#000000')).toBeCloseTo(21, 10);
  });

  it('gives 1:1 for the same colour', () => {
    expect(contrastRatio('#52627A', '#52627a')).toBe(1);
  });

  it('matches a well-known reference value', () => {
    // #767676 is the lightest grey that passes AA on white.
    expect(round2(contrastRatio('#767676', '#FFFFFF'))).toBe(4.54);
  });

  it('rejects anything that is not a 6-digit hex colour', () => {
    expect(() => contrastRatio('#FFF', '#000000')).toThrow(/hex/);
    expect(() => contrastRatio('blue', '#000000')).toThrow(/hex/);
  });
});

describe('palette "ฟ้าใส สบายตา"', () => {
  it('uses the values from the spec', () => {
    expect(COLORS).toMatchObject({
      primary: '#0B6FBF',
      'primary-hover': '#095A9C',
      'primary-tint': '#E4F1FC',
      cta: '#D1431A',
      ground: '#F3F8FD',
      surface: '#FFFFFF',
      line: '#DDE7F1',
      ink: '#17253D',
      'ink-muted': '#52627A',
      'tip-bg': '#FFF7E8',
      'tip-ink': '#5A3A00',
      sidebar: '#0D3B66',
    });
  });

  it('has 4 room-status token sets with the spec colours and borders', () => {
    expect(ROOM_STATUS_TOKENS).toEqual({
      AVAILABLE: {
        ink: '#0B6B3A',
        bg: '#F2FBF6',
        border: { color: '#1E9E5A', width: 2, style: 'solid' },
      },
      RESERVED: {
        ink: '#8A4B00',
        bg: '#FFF4DB',
        border: { color: '#F3C969', width: 1, style: 'solid' },
      },
      OCCUPIED: { ink: '#4A5870', bg: '#EEF1F5', border: null },
      MAINTENANCE: {
        ink: '#5B3A8C',
        bg: '#F1ECFB',
        border: { color: '#A58BC9', width: 1, style: 'dashed' },
      },
    });
    expect(Object.keys(ROOM_STATUS_TOKENS).sort()).toEqual([...ROOM_STATUSES].sort());
  });

  // The "contrast ที่ตรวจแล้ว" column of plan A5, to 2 decimals.
  it.each([
    ['white', 'primary', 5.2],
    ['white', 'primary-hover', 7.11],
    ['primary', 'primary-tint', 4.53],
    ['primary', 'surface', 5.2],
    ['primary', 'ground', 4.87],
    ['white', 'cta', 4.64],
    ['tip-ink', 'tip-bg', 9.67],
    ['ink', 'surface', 15.35],
    ['ink', 'ground', 14.36],
    ['ink-muted', 'surface', 6.2],
    ['ink-muted', 'ground', 5.8],
    ['white', 'sidebar', 11.45],
    ['primary-tint', 'sidebar', 9.97],
    ['status-available-ink', 'status-available-bg', 6.26],
    ['status-reserved-ink', 'status-reserved-bg', 6.22],
    ['status-occupied-ink', 'status-occupied-bg', 6.35],
    ['status-maintenance-ink', 'status-maintenance-bg', 7.47],
  ] as const)('%s on %s is %s:1 as published in the plan', (fg, bg, expected) => {
    expect(round2(contrastRatio(COLORS[fg], COLORS[bg]))).toBe(expected);
  });
});

describe('every colour pair the UI uses', () => {
  const textPairs = CONTRAST_PAIRS.filter((pair) => pair.kind === 'text');
  const graphicPairs = CONTRAST_PAIRS.filter((pair) => pair.kind === 'graphic');

  it('lists the plan pairs, the CTA, the tip box, the sidebar and all 4 statuses', () => {
    const listed = textPairs.map((pair) => `${pair.fg} on ${pair.bg}`);
    expect(listed).toEqual(
      expect.arrayContaining([
        'white on primary',
        'white on primary-hover',
        'primary on primary-tint',
        'primary on surface',
        'primary on ground',
        'white on cta',
        'tip-ink on tip-bg',
        'ink on surface',
        'ink on ground',
        'ink-muted on surface',
        'ink-muted on ground',
        'white on sidebar',
        'primary-tint on sidebar',
        ...ROOM_STATUSES.map((s) => {
          const key = s.toLowerCase();
          return `status-${key}-ink on status-${key}-bg`;
        }),
      ]),
    );
  });

  it.each(textPairs.map((pair) => [pair.fg, pair.bg, pair.use] as const))(
    'text %s on %s (%s) reaches 4.5:1',
    (fg, bg) => {
      expect(contrastRatio(COLORS[fg], COLORS[bg])).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    },
  );

  it.each(graphicPairs.map((pair) => [pair.fg, pair.bg, pair.use] as const))(
    'graphic %s on %s (%s) reaches 3:1',
    (fg, bg) => {
      expect(contrastRatio(COLORS[fg], COLORS[bg])).toBeGreaterThanOrEqual(MIN_GRAPHIC_CONTRAST);
    },
  );

  it.each(ROOM_STATUSES)('the %s icon (drawn in the text colour) reaches 3:1', (status) => {
    const { ink, bg } = ROOM_STATUS_TOKENS[status];
    expect(contrastRatio(ink, bg)).toBeGreaterThanOrEqual(MIN_GRAPHIC_CONTRAST);
    expect(graphicPairs).toContainEqual(
      expect.objectContaining({
        fg: `status-${status.toLowerCase()}-ink`,
        bg: `status-${status.toLowerCase()}-bg`,
      }),
    );
  });

  it('gives form controls a border of at least 3:1 on every background they sit on (WCAG 1.4.11)', () => {
    // The prototype's #BFCDDC is about 1.6:1 on white, too faint to find an input by.
    expect(COLORS['control-border']).not.toBe('#BFCDDC');
    for (const bg of ['surface', 'ground', 'primary-tint'] as const) {
      expect(graphicPairs).toContainEqual(expect.objectContaining({ fg: 'control-border', bg }));
      expect(contrastRatio(COLORS['control-border'], COLORS[bg])).toBeGreaterThanOrEqual(
        MIN_GRAPHIC_CONTRAST,
      );
    }
  });

  it('fails when a colour drifts below 4.5:1', () => {
    // primary on primary-tint passes by 0.03; a slightly lighter blue must fail.
    expect(contrastRatio('#0D74C6', COLORS['primary-tint'])).toBeLessThan(MIN_TEXT_CONTRAST);
  });
});

describe('cssColorVariables', () => {
  it('maps every token to a Tailwind --color-* variable with the same value', () => {
    const vars = cssColorVariables();
    expect(vars['--color-primary-tint']).toBe('#E4F1FC');
    expect(vars['--color-status-maintenance-border']).toBe('#A58BC9');
    expect(Object.keys(vars)).toHaveLength(Object.keys(COLORS).length);
  });
});
