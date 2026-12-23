import { COLORS } from '@tew-resident/shared/design-tokens';
import type { PhotoCategory } from '@tew-resident/shared/photo-alt';
import sharp from 'sharp';

/**
 * Sample pictures for the seed (plan T4): simple illustrations drawn as SVG and rendered with
 * sharp, so the repo holds no binary files and no photo of a real place or person. They go through
 * the normal upload pipeline (files service), exactly like a photo an admin uploads.
 *
 * No text is drawn: the API container may not have fonts. `variant` changes the colours, so rooms
 * and types do not all look the same; the same scene and variant always give the same picture.
 */

export type SampleScene = PhotoCategory | 'FLOOR_PLAN' | 'BUILDING' | 'LOGO';

/** 4:3 like the cards, and as wide as the largest variant (w1600). */
const WIDTH = 1600;
const HEIGHT = 1200;
const LOGO_SIZE = 800;

const WALLS = ['#F4EBDD', '#E4F1FC', '#EAF4EC', '#F6ECE4', '#ECEAF6'];
const FLOORS = ['#C9A27E', '#B88E6A', '#D3B894', '#A98467', '#CDB49A'];
const ACCENTS = [COLORS.primary, '#D1431A', '#1E9E5A', '#5B3A8C', '#C07A12'];
const SKY_TOP = '#9FD3FA';
const SKY_BOTTOM = '#E8F5FF';

function pick<T>(list: readonly T[], variant: number): T {
  const item = list[Math.abs(Math.trunc(variant)) % list.length];
  if (item === undefined) throw new Error('empty palette');
  return item;
}

function svg(width: number, height: number, body: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}">${body}</svg>`
  );
}

const skyGradient =
  `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">` +
  `<stop offset="0" stop-color="${SKY_TOP}"/><stop offset="1" stop-color="${SKY_BOTTOM}"/>` +
  `</linearGradient>`;

function room(variant: number): string {
  const wall = pick(WALLS, variant);
  const floor = pick(FLOORS, variant);
  const accent = pick(ACCENTS, variant);
  return svg(
    WIDTH,
    HEIGHT,
    `<defs>${skyGradient}</defs>` +
      `<rect width="1600" height="1200" fill="${wall}"/>` +
      // floor in perspective, with boards
      `<polygon points="0,1200 1600,1200 1600,820 0,820" fill="${floor}"/>` +
      Array.from(
        { length: 9 },
        (_, i) =>
          `<line x1="${i * 200}" y1="820" x2="${i * 200 - 120}" y2="1200" stroke="#00000014" stroke-width="4"/>`,
      ).join('') +
      // window with curtains
      `<rect x="560" y="150" width="480" height="420" rx="8" fill="url(#sky)" stroke="#FFFFFF" stroke-width="18"/>` +
      `<line x1="800" y1="150" x2="800" y2="570" stroke="#FFFFFF" stroke-width="12"/>` +
      `<rect x="500" y="120" width="90" height="500" rx="20" fill="${accent}" opacity="0.35"/>` +
      `<rect x="1010" y="120" width="90" height="500" rx="20" fill="${accent}" opacity="0.35"/>` +
      // bed
      `<rect x="160" y="560" width="560" height="120" rx="24" fill="#8B6A4E"/>` +
      `<rect x="140" y="660" width="660" height="230" rx="30" fill="#FFFFFF"/>` +
      `<rect x="140" y="750" width="660" height="150" rx="30" fill="${accent}" opacity="0.85"/>` +
      `<rect x="190" y="680" width="200" height="70" rx="30" fill="#F3F8FD"/>` +
      `<rect x="420" y="680" width="200" height="70" rx="30" fill="#F3F8FD"/>` +
      // desk and lamp
      `<rect x="1130" y="640" width="360" height="30" rx="8" fill="#8B6A4E"/>` +
      `<rect x="1150" y="670" width="24" height="200" fill="#8B6A4E"/>` +
      `<rect x="1446" y="670" width="24" height="200" fill="#8B6A4E"/>` +
      `<line x1="1400" y1="640" x2="1380" y2="520" stroke="#17253D" stroke-width="10"/>` +
      `<path d="M1330 520 L1430 520 L1400 470 L1360 470 Z" fill="${accent}"/>` +
      // rug and plant
      `<ellipse cx="900" cy="1030" rx="300" ry="70" fill="${accent}" opacity="0.25"/>` +
      `<rect x="1480" y="900" width="70" height="90" rx="10" fill="#C07A12"/>` +
      `<circle cx="1515" cy="860" r="70" fill="#1E9E5A"/>`,
  );
}

function bathroom(variant: number): string {
  const accent = pick(ACCENTS, variant);
  const tiles: string[] = [];
  for (let x = 0; x < 1600; x += 100) {
    for (let y = 0; y < 900; y += 100) {
      tiles.push(
        `<rect x="${x + 3}" y="${y + 3}" width="94" height="94" fill="${(x + y) % 200 === 0 ? '#F4F8FB' : '#E9F1F7'}"/>`,
      );
    }
  }
  return svg(
    WIDTH,
    HEIGHT,
    `<rect width="1600" height="1200" fill="#D5E2EC"/>${tiles.join('')}` +
      `<rect x="0" y="900" width="1600" height="300" fill="#B7C6D3"/>` +
      // mirror and basin
      `<rect x="250" y="160" width="380" height="460" rx="190" fill="#CFE8F8" stroke="#FFFFFF" stroke-width="16"/>` +
      `<rect x="200" y="640" width="480" height="60" rx="20" fill="#FFFFFF"/>` +
      `<path d="M240 700 L640 700 L600 860 L280 860 Z" fill="#FFFFFF"/>` +
      `<rect x="430" y="600" width="20" height="50" fill="#9AA8B5"/>` +
      // shower with glass panel
      `<rect x="1050" y="120" width="20" height="200" fill="#9AA8B5"/>` +
      `<rect x="1000" y="300" width="160" height="30" rx="15" fill="#9AA8B5"/>` +
      Array.from(
        { length: 6 },
        (_, i) =>
          `<line x1="${1015 + i * 25}" y1="340" x2="${1000 + i * 30}" y2="520" stroke="#9FD3FA" stroke-width="6"/>`,
      ).join('') +
      `<rect x="880" y="200" width="560" height="760" fill="#BFE3FF" opacity="0.35" stroke="#FFFFFF" stroke-width="10"/>` +
      // towel and water heater
      `<rect x="1460" y="320" width="100" height="300" rx="14" fill="${accent}"/>` +
      `<rect x="1180" y="420" width="140" height="200" rx="20" fill="#FFFFFF"/>` +
      `<circle cx="1250" cy="480" r="16" fill="${accent}"/>`,
  );
}

function view(variant: number): string {
  const accent = pick(ACCENTS, variant);
  const buildings: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    const height = 260 + ((i * 97 + variant * 53) % 330);
    const x = i * 140 - 20;
    const shade = ['#8DA9C4', '#7C98B4', '#A3BBD2'][i % 3] ?? '#8DA9C4';
    buildings.push(
      `<rect x="${x}" y="${820 - height}" width="120" height="${height}" fill="${shade}"/>`,
    );
    for (let y = 840 - height; y < 790; y += 50) {
      buildings.push(
        `<rect x="${x + 20}" y="${y}" width="24" height="26" fill="#E8F5FF" opacity="0.8"/>`,
        `<rect x="${x + 70}" y="${y}" width="24" height="26" fill="#E8F5FF" opacity="0.8"/>`,
      );
    }
  }
  const trees = Array.from(
    { length: 10 },
    (_, i) =>
      `<circle cx="${i * 170 + 60}" cy="${900 + (i % 2) * 30}" r="${90 + (i % 3) * 20}" fill="${i % 2 ? '#1E9E5A' : '#2DB36B'}"/>`,
  ).join('');
  return svg(
    WIDTH,
    HEIGHT,
    `<defs>${skyGradient}</defs><rect width="1600" height="1200" fill="url(#sky)"/>` +
      `<circle cx="1300" cy="220" r="90" fill="#FFE7A3"/>` +
      `<ellipse cx="380" cy="200" rx="160" ry="50" fill="#FFFFFF" opacity="0.9"/>` +
      `<ellipse cx="900" cy="140" rx="120" ry="40" fill="#FFFFFF" opacity="0.8"/>` +
      buildings.join('') +
      `<rect x="0" y="820" width="1600" height="380" fill="#6FBF73"/>` +
      trees +
      // balcony railing in the foreground
      `<rect x="0" y="1040" width="1600" height="24" fill="${accent}"/>` +
      Array.from(
        { length: 17 },
        (_, i) => `<rect x="${i * 100}" y="1040" width="14" height="160" fill="${accent}"/>`,
      ).join(''),
  );
}

function commonArea(variant: number): string {
  const wall = pick(WALLS, variant + 2);
  const accent = pick(ACCENTS, variant);
  const mailboxes: string[] = [];
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 5; column += 1) {
      mailboxes.push(
        `<rect x="${1080 + column * 84}" y="${300 + row * 70}" width="74" height="60" rx="6" fill="#DDE7F1" stroke="#9AA8B5" stroke-width="3"/>`,
      );
    }
  }
  return svg(
    WIDTH,
    HEIGHT,
    `<rect width="1600" height="1200" fill="${wall}"/>` +
      `<rect x="0" y="860" width="1600" height="340" fill="#CFC6BB"/>` +
      Array.from(
        { length: 4 },
        (_, i) => `<ellipse cx="${250 + i * 370}" cy="40" rx="110" ry="26" fill="#FFF7E8"/>`,
      ).join('') +
      // sofa and table
      `<rect x="120" y="620" width="640" height="120" rx="40" fill="${accent}"/>` +
      `<rect x="100" y="700" width="680" height="170" rx="40" fill="${accent}" opacity="0.85"/>` +
      `<rect x="300" y="900" width="300" height="30" rx="10" fill="#8B6A4E"/>` +
      `<rect x="330" y="930" width="20" height="120" fill="#8B6A4E"/>` +
      `<rect x="550" y="930" width="20" height="120" fill="#8B6A4E"/>` +
      // plants
      `<rect x="860" y="760" width="90" height="110" rx="12" fill="#C07A12"/>` +
      `<circle cx="905" cy="700" r="90" fill="#1E9E5A"/>` +
      `<circle cx="860" cy="640" r="60" fill="#2DB36B"/>` +
      mailboxes.join(''),
  );
}

function floorPlan(variant: number): string {
  const accent = pick(ACCENTS, variant);
  const ink = COLORS.ink;
  const grid: string[] = [];
  for (let x = 0; x <= 1600; x += 80) {
    grid.push(`<line x1="${x}" y1="0" x2="${x}" y2="1200" stroke="#E4F1FC" stroke-width="2"/>`);
  }
  for (let y = 0; y <= 1200; y += 80) {
    grid.push(`<line x1="0" y1="${y}" x2="1600" y2="${y}" stroke="#E4F1FC" stroke-width="2"/>`);
  }
  return svg(
    WIDTH,
    HEIGHT,
    `<rect width="1600" height="1200" fill="#FFFFFF"/>${grid.join('')}` +
      // outer walls, bathroom and balcony
      `<rect x="200" y="160" width="1200" height="880" fill="none" stroke="${ink}" stroke-width="24"/>` +
      `<rect x="200" y="160" width="420" height="360" fill="#F3F8FD" stroke="${ink}" stroke-width="16"/>` +
      `<rect x="200" y="1040" width="1200" height="120" fill="none" stroke="${ink}" stroke-width="8" stroke-dasharray="20 14"/>` +
      // doors
      `<path d="M620 400 A 120 120 0 0 1 500 520" fill="none" stroke="${ink}" stroke-width="6"/>` +
      `<path d="M1400 300 A 140 140 0 0 0 1260 160" fill="none" stroke="${ink}" stroke-width="6"/>` +
      // furniture outlines
      `<rect x="760" y="600" width="520" height="380" rx="16" fill="${accent}" opacity="0.18" stroke="${accent}" stroke-width="6"/>` +
      `<rect x="780" y="620" width="200" height="90" rx="12" fill="none" stroke="${accent}" stroke-width="6"/>` +
      `<rect x="1060" y="620" width="200" height="90" rx="12" fill="none" stroke="${accent}" stroke-width="6"/>` +
      `<rect x="240" y="720" width="360" height="110" fill="none" stroke="${ink}" stroke-width="6"/>` +
      `<circle cx="300" cy="260" r="50" fill="none" stroke="${ink}" stroke-width="6"/>` +
      `<rect x="460" y="220" width="120" height="180" rx="40" fill="none" stroke="${ink}" stroke-width="6"/>`,
  );
}

function building(variant: number): string {
  const accent = pick(ACCENTS, variant);
  const windows: string[] = [];
  for (let floor = 0; floor < 5; floor += 1) {
    for (let column = 0; column < 6; column += 1) {
      const x = 470 + column * 112;
      const y = 250 + floor * 130;
      windows.push(
        `<rect x="${x}" y="${y}" width="80" height="80" rx="6" fill="${(floor + column) % 3 === 0 ? '#FFF7E8' : '#CFE8F8'}"/>`,
        `<rect x="${x - 6}" y="${y + 84}" width="92" height="12" fill="${accent}" opacity="0.8"/>`,
      );
    }
  }
  const trees = [140, 300, 1300, 1460]
    .map(
      (x, i) =>
        `<rect x="${x - 14}" y="900" width="28" height="140" fill="#8B6A4E"/>` +
        `<circle cx="${x}" cy="${860 - (i % 2) * 30}" r="${110 + (i % 2) * 20}" fill="${i % 2 ? '#1E9E5A' : '#2DB36B'}"/>`,
    )
    .join('');
  return svg(
    WIDTH,
    HEIGHT,
    `<defs>${skyGradient}</defs><rect width="1600" height="1200" fill="url(#sky)"/>` +
      `<ellipse cx="300" cy="150" rx="170" ry="50" fill="#FFFFFF" opacity="0.9"/>` +
      `<ellipse cx="1250" cy="110" rx="130" ry="40" fill="#FFFFFF" opacity="0.8"/>` +
      `<rect x="420" y="180" width="760" height="860" fill="#F3F8FD"/>` +
      `<rect x="400" y="150" width="800" height="50" fill="${COLORS['primary-hover']}"/>` +
      windows.join('') +
      `<rect x="740" y="900" width="120" height="140" rx="10" fill="${COLORS['primary-hover']}"/>` +
      `<rect x="0" y="1040" width="1600" height="160" fill="#8FBF7F"/>` +
      `<rect x="640" y="1040" width="320" height="160" fill="#DDE7F1"/>` +
      trees,
  );
}

function logo(variant: number): string {
  const accent = pick(ACCENTS, variant);
  return svg(
    LOGO_SIZE,
    LOGO_SIZE,
    `<rect x="40" y="40" width="720" height="720" rx="160" fill="${COLORS.primary}"/>` +
      `<path d="M400 170 L640 360 L590 360 L590 620 L210 620 L210 360 L160 360 Z" fill="#FFFFFF"/>` +
      `<rect x="350" y="470" width="100" height="150" rx="12" fill="${accent}"/>` +
      `<rect x="260" y="400" width="70" height="60" rx="8" fill="${COLORS['primary-tint']}"/>` +
      `<rect x="470" y="400" width="70" height="60" rx="8" fill="${COLORS['primary-tint']}"/>`,
  );
}

const SCENES: Record<SampleScene, (variant: number) => string> = {
  ROOM: room,
  BATHROOM: bathroom,
  VIEW: view,
  COMMON_AREA: commonArea,
  FLOOR_PLAN: floorPlan,
  BUILDING: building,
  LOGO: logo,
};

/** The SVG source of a sample picture (exported for tests). */
export function samplePictureSvg(scene: SampleScene, variant = 0): string {
  return SCENES[scene](variant);
}

/**
 * A sample picture as the bytes an admin would upload: JPEG for photos, PNG (transparent corners)
 * for the logo.
 */
export async function renderSamplePicture(scene: SampleScene, variant = 0): Promise<Buffer> {
  const picture = sharp(Buffer.from(samplePictureSvg(scene, variant)));
  return scene === 'LOGO'
    ? picture.png().toBuffer()
    : picture.flatten({ background: '#FFFFFF' }).jpeg({ quality: 88 }).toBuffer();
}
