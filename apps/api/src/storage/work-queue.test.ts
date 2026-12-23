import { describe, expect, it } from 'vitest';

import { createWorkQueue } from './work-queue';

const refuse = () => new Error('full');

describe('createWorkQueue', () => {
  it('runs a limited number of tasks at once, in order, and refuses when the queue is full', async () => {
    const run = createWorkQueue({ concurrency: 2, maxWaiting: 2, refuse });
    const started: number[] = [];
    const finish: (() => void)[] = [];
    const task = (id: number) =>
      run(async () => {
        started.push(id);
        await new Promise<void>((resolve) => finish.push(resolve));
        return id;
      });

    const accepted = [1, 2, 3, 4].map(task);
    await expect(task(5)).rejects.toThrow('full');
    expect(started).toEqual([1, 2]);

    finish[1]?.();
    await expect(accepted[1]).resolves.toBe(2);
    await expect.poll(() => started).toEqual([1, 2, 3]);

    finish[0]?.();
    finish[2]?.();
    await expect.poll(() => started).toEqual([1, 2, 3, 4]);
    finish[3]?.();
    await expect(Promise.all(accepted)).resolves.toEqual([1, 2, 3, 4]);
  });

  it('goes on after a task that failed, also one that threw at once', async () => {
    const run = createWorkQueue({ concurrency: 1, maxWaiting: 2, refuse });
    const results = await Promise.allSettled([
      run(() => Promise.reject(new Error('rejected'))),
      run(() => {
        throw new Error('thrown');
      }),
      run(() => Promise.resolve('done')),
    ]);
    expect(results.map(({ status }) => status)).toEqual(['rejected', 'rejected', 'fulfilled']);
    await expect(run(() => Promise.resolve('again'))).resolves.toBe('again');
  });
});
