import { describe, expect, it } from 'vitest';

import { runsOutboxInApi } from './runtime';

describe('runsOutboxInApi', () => {
  it('is true in development only: production has a worker, tests dispatch themselves', () => {
    expect(runsOutboxInApi('development')).toBe(true);
    expect(runsOutboxInApi('test')).toBe(false);
    expect(runsOutboxInApi('production')).toBe(false);
  });
});
