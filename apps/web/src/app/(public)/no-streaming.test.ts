import { readdirSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const PUBLIC_DIR = import.meta.dirname;

describe('public routes (AC-34)', () => {
  it('have no loading.tsx: it would stream the page behind a skeleton that JS has to swap out', () => {
    // A loading.tsx is a Suspense boundary: Next sends the skeleton first and the page later, in a
    // hidden element that an inline script moves into place. With JavaScript off the skeleton
    // stays and the rooms, prices and filter form never show (e2e/no-js.spec.ts).
    const files = readdirSync(PUBLIC_DIR, { recursive: true, encoding: 'utf8' });
    expect(files.filter((file) => /(^|\/)loading\.(tsx|jsx|ts|js)$/.test(file))).toEqual([]);
  });
});
