import { readFileSync } from 'node:fs';
import path from 'node:path';

import { COLORS, cssColorVariables } from '@tew-resident/shared/design-tokens';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.join(import.meta.dirname, 'globals.css'), 'utf8');

function declarations(pattern: RegExp): [string, string][] {
  return [...css.matchAll(pattern)].map((m) => [m[1] ?? '', m[2] ?? '']);
}

describe('globals.css', () => {
  it('declares exactly the colour tokens of packages/shared design-tokens.ts', () => {
    const hexVars = declarations(/(--color-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{6})\s*;/g).map(
      ([name, value]) => [name, value.toUpperCase()],
    );
    expect(Object.fromEntries(hexVars)).toEqual(cssColorVariables());
    // no token declared twice
    expect(hexVars).toHaveLength(Object.keys(COLORS).length);
  });

  it("removes Tailwind's default palette, so every colour in use is a checked token", () => {
    expect(css).toMatch(/--color-\*\s*:\s*initial\s*;/);
  });

  it('points every colour alias at a token', () => {
    const aliases = declarations(/(--color-[a-z0-9-]+)\s*:\s*var\((--color-[a-z0-9-]+)\)\s*;/g);
    expect(aliases.length).toBeGreaterThan(0);
    const tokens = Object.keys(cssColorVariables());
    for (const [, target] of aliases) expect(tokens).toContain(target);
  });

  it('uses IBM Plex Sans Thai for text and Prompt for headings', () => {
    expect(css).toMatch(/--font-sans\s*:\s*var\(--font-plex-thai\)/);
    expect(css).toMatch(/--font-heading\s*:\s*var\(--font-prompt\)/);
  });

  it("keeps the end of a page, footer included, above the room page's fixed bottom bar", () => {
    // StickyActionBar is fixed below 1024px (lg); body pads its end by the bar's height + safe area.
    expect(css).toMatch(
      /@media \(width < 64rem\)\s*\{\s*body:has\(\[data-sticky-action-bar\]\)\s*\{\s*padding-bottom:\s*calc\([^;]*env\(safe-area-inset-bottom\)\);/,
    );
  });
});
