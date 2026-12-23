import { z } from 'zod';

/**
 * A failed call of the API, `{ error: { code, message, fields?, retryAfter? } }` (A4), or no answer
 * at all: status 0, code NETWORK. `message` is Thai and always fit to show.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  /** Thai message per query or body field, for VALIDATION. */
  readonly fields: Readonly<Record<string, string>> | undefined;
  /** Seconds, for RATE_LIMITED and SERVER_BUSY. */
  readonly retryAfter: number | undefined;

  constructor(
    status: number,
    code: string,
    message: string,
    fields?: Readonly<Record<string, string>>,
    retryAfter?: number,
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
    this.retryAfter = retryAfter;
  }
}

export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

/** The session has ended, or there never was one. */
export function isUnauthenticated(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}

const errorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    fields: z.record(z.string(), z.string()).optional(),
    retryAfter: z.number().optional(),
  }),
});

/** The error of a non-2xx answer. Anything but the API's own body, such as a proxy's HTML page
 * while the API restarts, is a general message. */
export function readApiError(status: number, body: unknown): ApiError {
  const parsed = errorBodySchema.safeParse(body);
  if (parsed.success) {
    const { code, message, fields, retryAfter } = parsed.data.error;
    return new ApiError(status, code, message, fields, retryAfter);
  }
  const message =
    status >= 502 && status <= 504
      ? 'ระบบยังไม่พร้อมใช้งานชั่วคราว กรุณาลองใหม่อีกครั้ง'
      : 'เกิดข้อผิดพลาด กรุณาลองใหม่';
  return new ApiError(status, 'INTERNAL', message);
}

/** What to show for a failure: an ApiError as it is, and a general message for anything else. */
export const toApiError = (error: unknown): ApiError =>
  error instanceof ApiError ? error : readApiError(500, undefined);
