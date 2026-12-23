import { describe, expect, it } from 'vitest';

import { waitText } from './wait-text';

describe('waitText', () => {
  it.each([
    [1, '1 วินาที'],
    [59.2, '1 นาที'],
    [60, '1 นาที'],
    [61, '2 นาที'],
    [3600, '1 ชั่วโมง'],
    [5400, '1 ชั่วโมง 30 นาที'],
    [86_400, '24 ชั่วโมง'],
  ])('says %s seconds as %s', (seconds, text) => {
    expect(waitText(seconds)).toBe(text);
  });
});
