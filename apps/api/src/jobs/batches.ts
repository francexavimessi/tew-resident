/** Rows deleted in one short transaction, so nobody waits long for a lock or a connection. */
export const BATCH_SIZE = 500;

/**
 * Repeats `deleteBatch`, which returns how many rows it found, until it finds less than a whole
 * batch or `signal` is aborted. Returns the sum.
 */
export async function inBatches(
  signal: AbortSignal,
  size: number,
  deleteBatch: () => Promise<number>,
): Promise<number> {
  let total = 0;
  while (!signal.aborted) {
    const count = await deleteBatch();
    total += count;
    if (count < size) break;
  }
  return total;
}
