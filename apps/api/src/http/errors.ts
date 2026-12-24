/**
 * Error codes and their HTTP status, from the API response contract (plan A4).
 * Every error response is `{ error: { code, message, fields?, retryAfter? } }` with a Thai message.
 */
export const ERROR_STATUS = {
  VALIDATION: 400,
  CAPTCHA_FAILED: 400,
  CODE_INVALID: 400,
  CODE_EXPIRED: 400,
  CODE_LOCKED: 400,
  DEPOSIT_SLIP_REQUIRED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  PASSWORD_CHANGE_REQUIRED: 403,
  NOT_FOUND: 404,
  ROOM_NOT_AVAILABLE: 409,
  ACTIVE_BOOKING_EXISTS: 409,
  BOOKING_COOLDOWN: 409,
  CONTACT_BLOCKED: 409,
  ACTIVE_VISIT_EXISTS: 409,
  SLOT_FULL: 409,
  EMAIL_IS_ADMIN: 409,
  /** Another account has this email. */
  EMAIL_ALREADY_EXISTS: 409,
  /** Admins cannot close or reset their own account. */
  OWN_ACCOUNT: 409,
  /** Nobody could open the back office any more. */
  LAST_ADMIN: 409,
  /** The person still lives here, so the account stays open. */
  ACTIVE_TENANCY_EXISTS: 409,
  /** The code of a room type or amenity is taken. */
  DUPLICATE_CODE: 409,
  /** A new order does not hold exactly the items of the list; load it again. */
  LIST_CHANGED: 409,
  DUPLICATE_ROOM_NUMBER: 409,
  /** Another floor that is not archived has this number. */
  DUPLICATE_FLOOR_NUMBER: 409,
  ROOM_IN_USE: 409,
  INVALID_TRANSITION: 409,
  HOLD_EXPIRED: 409,
  BILL_ALREADY_EXISTS: 409,
  LINK_EXPIRED: 410,
  FILE_TOO_LARGE: 413,
  UNSUPPORTED_FILE_TYPE: 415,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  CAPTCHA_UNAVAILABLE: 503,
  /** Too much work at once (pictures being sent or processed); try again after `retryAfter`. */
  SERVER_BUSY: 503,
} as const satisfies Record<string, number>;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** Field path (dot separated, `root` for the whole object) → Thai message. */
export type FieldErrors = Record<string, string>;

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    fields?: FieldErrors;
    /** Seconds; also sent as the Retry-After header. */
    retryAfter?: number;
  };
}

/** Messages for errors the API raises itself rather than through a DomainError. */
export const GENERIC_MESSAGES = {
  VALIDATION: 'ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่',
  NOT_FOUND: 'ไม่พบข้อมูลที่ต้องการ',
  FILE_TOO_LARGE: 'ข้อมูลหรือไฟล์ที่ส่งมีขนาดใหญ่เกินกำหนด',
  UNSUPPORTED_FILE_TYPE: 'ไม่รองรับรูปแบบข้อมูลหรือไฟล์ที่ส่งมา',
  INTERNAL: 'เกิดข้อผิดพลาด กรุณาลองใหม่',
} as const satisfies Partial<Record<ErrorCode, string>>;

export interface DomainErrorOptions {
  fields?: FieldErrors;
  retryAfter?: number;
  cause?: unknown;
}

/**
 * An expected failure that the client should see. `message` is shown to people, so write it in Thai
 * and never include internal detail.
 */
export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly fields: FieldErrors | undefined;
  readonly retryAfter: number | undefined;

  constructor(code: ErrorCode, message: string, options: DomainErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'DomainError';
    this.code = code;
    this.status = ERROR_STATUS[code];
    this.fields = options.fields;
    this.retryAfter = options.retryAfter;
  }
}

/**
 * The row a query found, or 404. Ownership belongs in that query (`user_id = …`, `ownBookings`), so
 * someone else's item gets the same answer as one that does not exist.
 */
export function orNotFound<T>(row: T | null | undefined): T {
  if (row === null || row === undefined) {
    throw new DomainError('NOT_FOUND', GENERIC_MESSAGES.NOT_FOUND);
  }
  return row;
}
