export interface WorkQueueOptions {
  /** Tasks that run at the same time. */
  concurrency: number;
  /** Tasks that may wait for their turn; one more is refused. */
  maxWaiting: number;
  /** The error a refused task fails with. */
  refuse: () => Error;
}

/**
 * Runs tasks a few at a time, in the order they came, and refuses new ones at once when too many
 * are waiting. The limits hold for this process only.
 */
export function createWorkQueue({ concurrency, maxWaiting, refuse }: WorkQueueOptions) {
  let running = 0;
  const waiting: (() => void)[] = [];

  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (running < concurrency) {
      running += 1;
    } else {
      if (waiting.length >= maxWaiting) throw refuse();
      // The task that finishes hands its place over, so `running` does not change here.
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}
