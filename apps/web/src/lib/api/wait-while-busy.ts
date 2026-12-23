import { ApiError } from './error';

const MAX_TRIES = 6;
const DEFAULT_WAIT_SECONDS = 10;

export interface WaitWhileBusyOptions {
  /** Refused for now; it is sent again after the time the server gave. */
  onBusy: () => void;
  /** Asked before it is sent again. */
  isWanted?: () => boolean;
}

/**
 * Sends a picture, and sends it again while the server is busy with others (503 SERVER_BUSY, which
 * promises that nothing was done). Undefined when it is not wanted any more; the last error after a
 * minute or so.
 */
export async function waitWhileBusy<Result>(
  send: () => Promise<Result>,
  { onBusy, isWanted = () => true }: WaitWhileBusyOptions,
): Promise<Result | undefined> {
  for (let tries = 1; ; tries += 1) {
    try {
      return await send();
    } catch (error) {
      const isBusy = error instanceof ApiError && error.code === 'SERVER_BUSY';
      if (!isBusy || tries >= MAX_TRIES) throw error;
      onBusy();
      const seconds = error.retryAfter ?? DEFAULT_WAIT_SECONDS;
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      if (!isWanted()) return undefined;
    }
  }
}
