import pg from 'pg';
import { afterEach, vi } from 'vitest';

/** The SQL of every query sent while `run` runs, on any connection, without parameters. */
export async function queriesOf<T>(
  run: () => Promise<T>,
): Promise<{ result: T; queries: string[] }> {
  const queries: string[] = [];
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called below with the right `this`
  const original = pg.Client.prototype.query as (...args: unknown[]) => unknown;
  const spy = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (
    this: pg.Client,
    ...args: unknown[]
  ) {
    const [query] = args as [string | { text: string }];
    queries.push(typeof query === 'string' ? query : query.text);
    return original.apply(this, args);
  });
  try {
    return { result: await run(), queries };
  } finally {
    spy.mockRestore();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});
