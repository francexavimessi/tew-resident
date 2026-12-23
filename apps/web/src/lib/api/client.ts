import { dataEnvelope } from '@tew-resident/shared/schemas/public';
import type { z } from 'zod';

import { ApiError, readApiError } from './error';

/**
 * The API as the browser calls it: same origin, so the cookies and the Origin header it checks go
 * along by themselves (A4). For Client Components; pages use lib/api/server.ts.
 */

const TIMEOUT_MS = 30_000;

export interface ApiRequestOptions<Schema extends z.ZodType> {
  /** Sent as JSON; a FormData (a form with a file) is sent as it is. */
  body?: unknown;
  /** What `data` of the answer must be, from packages/shared. */
  schema: Schema;
  timeoutMs?: number;
}

const networkError = () =>
  new ApiError(0, 'NETWORK', 'เชื่อมต่อกับระบบไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');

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
  let response: Response;
  let answer: unknown;
  try {
    response = await fetch(path, {
      method,
      headers: {
        accept: 'application/json',
        ...(isJson && { 'content-type': 'application/json' }),
      },
      body: isJson ? JSON.stringify(body) : body,
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    answer = parseJson(text);
  } catch {
    throw networkError();
  }
  if (!response.ok) throw readApiError(response.status, answer);
  const parsed = dataEnvelope(schema).safeParse(answer);
  if (!parsed.success) throw readApiError(response.status, undefined);
  // The cast only names the type zod cannot infer for a generic schema.
  return (parsed.data as { data: z.output<Schema> }).data;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
