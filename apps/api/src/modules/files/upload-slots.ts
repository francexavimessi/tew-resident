import type { FastifyRequest } from 'fastify';

import { DomainError } from '../../http/errors';
import { clientNetwork } from '../../security/ip';
import { UPLOAD_MESSAGES } from '../../storage/uploads';

/**
 * An upload is read into memory before anything can be asked about who sends it: up to 5 MB each,
 * for as long as the sender likes to take (REQUEST_TIMEOUT_MS in app.ts). So only a few requests
 * with an upload are handled at a time, and one network never gets all the places.
 *
 * Guests and booker sessions have places of their own. Admins need none, and wait for nobody.
 *
 * An upload that sends nothing for a while loses its place. There is no lowest speed: a phone can
 * be slow for a minute and still finish in time, and whoever wants to hold a place would announce a
 * small file and send it just fast enough. What limits them is the share of one network and the
 * time for the whole request.
 */
export interface UploadLimits {
  /** Requests at the same time in this process. */
  total: number;
  /** The same for one client: see clientNetwork. */
  perNetwork: number;
  /** How long the client may send nothing, in ms. Default: IDLE_MS. */
  idleMs?: number;
}

/** At most 24 × 5 MB. A phone network can put several people behind one address. */
export const GUEST_UPLOADS: UploadLimits = { total: 24, perNetwork: 4 };
/** At most 12 × 5 MB. Anybody with an email address can have a session. */
export const BOOKER_UPLOADS: UploadLimits = { total: 12, perNetwork: 4 };

const IDLE_MS = 15_000;
/** Seconds after which a refused client may try again. */
const RETRY_AFTER = 10;
/** Between two warnings that all places are taken. */
const WARN_EVERY_MS = 60_000;

/** Runs `task` in a free place, which it has until it ends in any way, or throws SERVER_BUSY. */
export type UploadSlots = <T>(request: FastifyRequest, task: () => Promise<T>) => Promise<T>;

/**
 * Ends the connection, with the answer that Node gives when a request takes too long, once no byte
 * has arrived for `idleMs`. Whoever reads the body then sees that the client has gone. Returns how
 * to stop watching; it also stops by itself when the whole request is here.
 *
 * It asks the connection how much was read, since a listener for the data would start the stream.
 * It looks five times in `idleMs`, and nothing may be new at any of them: when this process itself
 * was busy, it reads what has arrived between two looks.
 */
function endWhenIdle({ raw, log }: FastifyRequest, idleMs: number): () => void {
  const LOOKS = 5;
  let read = raw.socket.bytesRead;
  let quiet = 0;
  const timer = setInterval(() => {
    if (raw.complete) return clearInterval(timer);
    const { bytesRead } = raw.socket;
    quiet = bytesRead === read ? quiet + 1 : 0;
    read = bytesRead;
    if (quiet < LOOKS) return;
    clearInterval(timer);
    log.info({ idleMs }, 'the upload has stopped, so its connection is closed');
    raw.socket.write('HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n');
    raw.socket.destroy();
  }, idleMs / LOOKS);
  return () => clearInterval(timer);
}

export function createUploadSlots(limits: UploadLimits): UploadSlots {
  const { total, perNetwork, idleMs = IDLE_MS } = limits;
  let all = 0;
  const byNetwork = new Map<string, number>();
  let warnedAt = -Infinity;

  return async (request, task) => {
    const network = clientNetwork(request.ip);
    const own = byNetwork.get(network) ?? 0;
    if (all >= total && performance.now() - warnedAt >= WARN_EVERY_MS) {
      warnedAt = performance.now();
      request.log.warn({ places: total }, 'all places for uploads are taken');
    }
    if (all >= total || own >= perNetwork) {
      throw new DomainError('SERVER_BUSY', UPLOAD_MESSAGES.busy, { retryAfter: RETRY_AFTER });
    }
    all += 1;
    byNetwork.set(network, own + 1);
    const stopWatching = endWhenIdle(request, idleMs);
    try {
      return await task();
    } finally {
      stopWatching();
      all -= 1;
      const left = (byNetwork.get(network) ?? 1) - 1;
      if (left === 0) byNetwork.delete(network);
      else byNetwork.set(network, left);
    }
  };
}
