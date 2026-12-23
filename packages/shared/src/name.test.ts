import { expect, it } from 'vitest';

import { maskName } from './name';

it.each([
  ['สมชาย ใจดีมาก', 'สม*** ใจ***'],
  ['ปิ่นโต', 'ปิ่น***'],
  ['Ann  Lee-Brown', 'A*** Le***'],
  ['ก', '***'],
])('%s is shown as %s', (name, masked) => {
  expect(maskName(name)).toBe(masked);
});
