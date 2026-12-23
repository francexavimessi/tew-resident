import type { z } from 'zod';

import { networkError, readAnswer } from './answer';

/**
 * The API as the browser calls it: same origin, so the cookies and the Origin header it checks go
 * along by themselves (A4). For Client Components; pages use lib/api/server.ts.
 */

const TIMEOUT_MS = 30_000;

export interface ApiRequestOptions<Schema extends z.ZodType> {
  /** Sent as JSON; a FormData is sent as it is. For a file see lib/api/upload.ts. */
  body?: unknown;
  /** What `data` of the answer must be, from packages/shared. */
  schema: Schema;
  timeoutMs?: number;
}

/**
 * Calls the API and returns `data`. Every failure is an ApiError with a Thai message:
 *
 *   VALIDATION                  `fields` holds a message per field
 *   RATE_LIMITED, SERVER_BUSY   `retryAfter` holds the seconds to wait
 *   UNAUTHENTICATED             the session has ended (or, at login, the password is wrong)
 *   PASSWORD_CHANGE_REQUIRED    a 403 that /change-password solves; FORBIDDEN is final
 *   NETWORK                     no answer. The request may have been carried out all the same, so
 *                               read the state again before repeating something that must not
 *                               happen twice
 *   INTERNAL                    anything else, a proxy's 502 or 503 page included
 *
 * It never repeats a request and never navigates: useApiForm and FormError show what to do.
 */
export async function apiRequest<Schema extends z.ZodType>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: `/api/${string}`,
  { body, schema, timeoutMs = TIMEOUT_MS }: ApiRequestOptions<Schema>,
): Promise<z.output<Schema>> {
  // No content type without a body: the API refuses JSON that is empty.
  const isJson = body !== undefined && !(body instanceof FormData);
  let status: number;
  let text: string;
  try {
    const response = await fetch(path, {
      method,
      headers: {
        accept: 'application/json',
        ...(isJson && { 'content-type': 'application/json' }),
      },
      body: isJson ? JSON.stringify(body) : body,
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = response.status;
    text = await response.text();
  } catch {
    throw networkError();
  }
  return readAnswer(status, text, schema);
}
