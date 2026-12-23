/**
 * Design tokens for the "ฟ้าใส สบายตา" palette (spec §7, plan A5).
 *
 * Each key is a Tailwind colour name: `primary-tint` is `--color-primary-tint` in
 * apps/web/src/app/globals.css and classes such as `bg-primary-tint`. A web test checks that
 * globals.css declares exactly these values.
 *
 * The spec's "muted" text colour is `ink-muted` here, so it cannot be confused with shadcn/ui's
 * `muted`, which is a background colour.
 */

import type { RoomStatus } from './room-status';

export const COLORS = {
  white: '#FFFFFF',
  /** Overlays and scrims only, never text. */
  black: '#000000',

  primary: '#0B6FBF',
  'primary-hover': '#095A9C',
  'primary-tint': '#E4F1FC',
  /** Booking buttons and the one main action on a screen, with white text. Never text on `ground`. */
  cta: '#D1431A',

  ground: '#F3F8FD',
  surface: '#FFFFFF',
  /** Decorative dividers and card borders. */
  line: '#DDE7F1',
  /**
   * Borders of form controls (inputs, selects, checkboxes): at least 3:1 on surface, ground and
   * primary-tint (WCAG 1.4.11). The prototype's #BFCDDC is about 1.6:1, too faint.
   */
  'control-border': '#76889F',

  ink: '#17253D',
  'ink-muted': '#52627A',

  'tip-bg': '#FFF7E8',
  'tip-ink': '#5A3A00',
  /** Decorative border of the tip box (from the approved prototype). */
  'tip-line': '#F1DDB4',

  sidebar: '#0D3B66',

  'status-available-ink': '#0B6B3A',
  'status-available-bg': '#F2FBF6',
  'status-available-border': '#1E9E5A',
  'status-reserved-ink': '#8A4B00',
  'status-reserved-bg': '#FFF4DB',
  'status-reserved-border': '#F3C969',
  'status-occupied-ink': '#4A5870',
  'status-occupied-bg': '#EEF1F5',
  'status-maintenance-ink': '#5B3A8C',
  'status-maintenance-bg': '#F1ECFB',
  'status-maintenance-border': '#A58BC9',
} as const;

export type ColorToken = keyof typeof COLORS;

export interface RoomStatusToken {
  /** Text and icon colour. */
  ink: string;
  bg: string;
  /** Decorative: the status is always given by the icon and the Thai word as well. */
  border: { color: string; width: 1 | 2; style: 'solid' | 'dashed' } | null;
}

export const ROOM_STATUS_TOKENS = {
  AVAILABLE: {
    ink: COLORS['status-available-ink'],
    bg: COLORS['status-available-bg'],
    border: { color: COLORS['status-available-border'], width: 2, style: 'solid' },
  },
  RESERVED: {
    ink: COLORS['status-reserved-ink'],
    bg: COLORS['status-reserved-bg'],
    border: { color: COLORS['status-reserved-border'], width: 1, style: 'solid' },
  },
  OCCUPIED: {
    ink: COLORS['status-occupied-ink'],
    bg: COLORS['status-occupied-bg'],
    border: null,
  },
  MAINTENANCE: {
    ink: COLORS['status-maintenance-ink'],
    bg: COLORS['status-maintenance-bg'],
    border: { color: COLORS['status-maintenance-border'], width: 1, style: 'dashed' },
  },
} as const satisfies Record<RoomStatus, RoomStatusToken>;

/** WCAG 2.1 SC 1.4.3, normal-size text. */
export const MIN_TEXT_CONTRAST = 4.5;
/** WCAG 2.1 SC 1.4.11, icons and focus indicators. */
export const MIN_GRAPHIC_CONTRAST = 3;

export interface ContrastPair {
  fg: ColorToken;
  bg: ColorToken;
  kind: 'text' | 'graphic';
  use: string;
}

/**
 * Every foreground/background pair the UI is allowed to use. Text pairs must reach 4.5:1 and
 * graphic pairs 3:1 (design-tokens.test.ts). Add a pair here before using a new combination.
 */
export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  { fg: 'white', bg: 'primary', kind: 'text', use: 'ปุ่มสีฟ้า ชิปที่เลือก' },
  { fg: 'white', bg: 'primary-hover', kind: 'text', use: 'ปุ่มสีฟ้าตอน hover' },
  { fg: 'primary', bg: 'primary-tint', kind: 'text', use: 'ลิงก์และปุ่มรองบนแถบหัวข้อ' },
  { fg: 'primary', bg: 'surface', kind: 'text', use: 'ลิงก์และปุ่มรองบนการ์ด' },
  { fg: 'primary', bg: 'ground', kind: 'text', use: 'ลิงก์บนพื้นหน้า' },
  { fg: 'white', bg: 'cta', kind: 'text', use: 'ปุ่มจอง, badge เกินกำหนด' },
  { fg: 'tip-ink', bg: 'tip-bg', kind: 'text', use: 'กล่องคำแนะนำ' },
  { fg: 'ink', bg: 'surface', kind: 'text', use: 'ตัวอักษรหลักบนการ์ด' },
  { fg: 'ink', bg: 'ground', kind: 'text', use: 'ตัวอักษรหลักบนพื้นหน้า' },
  { fg: 'ink', bg: 'primary-tint', kind: 'text', use: 'หัวข้อบนแถบหัวข้อ' },
  { fg: 'ink-muted', bg: 'surface', kind: 'text', use: 'ตัวอักษรรองบนการ์ด' },
  { fg: 'ink-muted', bg: 'ground', kind: 'text', use: 'ตัวอักษรรองบนพื้นหน้า' },
  { fg: 'ink-muted', bg: 'primary-tint', kind: 'text', use: 'ตัวอักษรรองบนแถบหัวข้อ' },
  { fg: 'white', bg: 'sidebar', kind: 'text', use: 'เมนูหลังบ้าน' },
  { fg: 'primary-tint', bg: 'sidebar', kind: 'text', use: 'เมนูหลังบ้านที่เลือก' },

  { fg: 'status-available-ink', bg: 'status-available-bg', kind: 'text', use: 'ป้าย "ว่าง"' },
  { fg: 'status-reserved-ink', bg: 'status-reserved-bg', kind: 'text', use: 'ป้าย "ติดจอง"' },
  { fg: 'status-occupied-ink', bg: 'status-occupied-bg', kind: 'text', use: 'ป้าย "ไม่ว่าง"' },
  {
    fg: 'status-maintenance-ink',
    bg: 'status-maintenance-bg',
    kind: 'text',
    use: 'ป้าย "ปิดปรับปรุง"',
  },
  // Floor-plan tiles take the status background; the room number, type and price are ink.
  { fg: 'ink', bg: 'status-available-bg', kind: 'text', use: 'ช่องห้องว่างในผังชั้น' },
  { fg: 'ink', bg: 'status-reserved-bg', kind: 'text', use: 'ช่องห้องติดจองในผังชั้น' },
  { fg: 'ink', bg: 'status-occupied-bg', kind: 'text', use: 'ช่องห้องไม่ว่างในผังชั้น' },
  { fg: 'ink', bg: 'status-maintenance-bg', kind: 'text', use: 'ช่องห้องปิดปรับปรุงในผังชั้น' },
  // The "ว่าง X/Y ห้อง" count in a floor heading.
  { fg: 'status-available-ink', bg: 'ground', kind: 'text', use: 'ตัวนับห้องว่างบนพื้นหน้า' },
  { fg: 'status-available-ink', bg: 'surface', kind: 'text', use: 'ตัวนับห้องว่างบนการ์ด' },

  // Status icons are drawn in the status text colour.
  {
    fg: 'status-available-ink',
    bg: 'status-available-bg',
    kind: 'graphic',
    use: 'ไอคอน CircleCheck',
  },
  { fg: 'status-reserved-ink', bg: 'status-reserved-bg', kind: 'graphic', use: 'ไอคอน Clock' },
  { fg: 'status-occupied-ink', bg: 'status-occupied-bg', kind: 'graphic', use: 'ไอคอน CircleX' },
  {
    fg: 'status-maintenance-ink',
    bg: 'status-maintenance-bg',
    kind: 'graphic',
    use: 'ไอคอน Wrench',
  },
  { fg: 'primary', bg: 'ground', kind: 'graphic', use: 'focus ring บนพื้นหน้า' },
  { fg: 'primary', bg: 'surface', kind: 'graphic', use: 'focus ring บนการ์ด' },
  { fg: 'primary', bg: 'primary-tint', kind: 'graphic', use: 'focus ring บนแถบหัวข้อ' },
  { fg: 'cta', bg: 'surface', kind: 'graphic', use: 'ไอคอนของ error state' },
  // A field in error: the message is ink text; the icon and the 2px border are CTA orange.
  { fg: 'cta', bg: 'primary-tint', kind: 'graphic', use: 'ไอคอนและขอบช่องที่ผิดบนแถบตัวกรอง' },
  { fg: 'cta', bg: 'ground', kind: 'graphic', use: 'ไอคอนและขอบช่องที่ผิดบนพื้นหน้า' },
  // Form controls on a card, on the page and on the filter band of /rooms.
  { fg: 'control-border', bg: 'surface', kind: 'graphic', use: 'ขอบช่องกรอกบนการ์ด' },
  { fg: 'control-border', bg: 'ground', kind: 'graphic', use: 'ขอบช่องกรอกบนพื้นหน้า' },
  { fg: 'control-border', bg: 'primary-tint', kind: 'graphic', use: 'ขอบช่องกรอกบนแถบตัวกรอง' },
];

/** `{ '--color-primary': '#0B6FBF', … }`, as globals.css declares them. */
export function cssColorVariables(): Record<`--color-${ColorToken}`, string> {
  return Object.fromEntries(
    Object.entries(COLORS).map(([name, value]) => [`--color-${name}`, value]),
  ) as Record<`--color-${ColorToken}`, string>;
}

const HEX_COLOR = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i;

function relativeLuminance(hex: string): number {
  const match = HEX_COLOR.exec(hex);
  if (!match) throw new Error(`expected a 6-digit hex colour such as #0B6FBF, got "${hex}"`);
  const [r, g, b] = match.slice(1).map((pair) => {
    const channel = Number.parseInt(pair, 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast ratio between two opaque colours, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (lighter + 0.05) / (darker + 0.05);
}
