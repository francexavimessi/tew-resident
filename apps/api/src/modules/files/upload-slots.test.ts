import type { FastifyRequest } from 'fastify';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createUploadSlots } from './upload-slots';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('warns when all places are taken, at most once a minute, and without an address', async () => {
  const warn = vi.fn();
  const from = (ip: string) =>
    ({ ip, raw: { complete: true, socket: {} }, log: { warn } }) as unknown as FastifyRequest;
  const slots = createUploadSlots({ total: 2, perNetwork: 1 });
  let finish = () => undefined as void;
  const working = new Promise<void>((resolve) => (finish = resolve));
  const first = slots(from('192.0.2.1'), () => working);
  const refused = (ip: string) =>
    expect(slots(from(ip), () => working)).rejects.toMatchObject({ code: 'SERVER_BUSY' });

  await refused('192.0.2.1');
  expect(warn).not.toHaveBeenCalled(); // one network has its share, and others go on

  const second = slots(from('192.0.2.2'), () => working);
  await refused('192.0.2.3');
  await refused('192.0.2.4');
  expect(warn).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(warn.mock.calls)).not.toContain('192.0.2');

  vi.advanceTimersByTime(59_000);
  await refused('192.0.2.3');
  expect(warn).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1_000);
  await refused('192.0.2.3');
  expect(warn).toHaveBeenCalledTimes(2);

  finish();
  await Promise.all([first, second]);
});
