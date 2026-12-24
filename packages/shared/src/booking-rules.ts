/**
 * Fixed limits of booking, viewing and email verification (spec AC-46, AC-47, AC-51, AC-15). The
 * API enforces them and the web and the emails state them, so change a rule here only.
 */

/** The code in a verification email. */
export const VERIFICATION_CODE_LENGTH = 6;
export const VERIFICATION_CODE_MINUTES = 15;
/** The link in a verification email. */
export const VERIFICATION_LINK_HOURS = 24;
/** Wrong codes until a new one must be requested. */
export const VERIFICATION_MAX_ATTEMPTS = 5;
/** Wrong codes of one email in 24 hours, over all its requests, until only links work for it. */
export const VERIFICATION_WRONG_CODES_PER_DAY = 20;
export const VERIFICATION_RESEND_SECONDS = 60;
/** New codes per email address in 24 hours, not counting the first one of a request. */
export const VERIFICATION_RESENDS_PER_DAY = 5;

/** How long someone who cancelled their own booking waits before booking again. */
export const BOOKING_COOLDOWN_MINUTES = 60;

/** Links to set the first password and to reset it. */
export const SET_PASSWORD_HOURS = 72;
export const RESET_PASSWORD_MINUTES = 30;

/** How far back bookers see their own bookings and visits, and what a lookup counts (G21). */
export const BOOKER_HISTORY_DAYS = 180;

/** Lookups at /my/bookings in one hour, per IP address and per email address. */
export const LOOKUPS_PER_HOUR = 5;

/** How far ahead someone can move in. Also stops a year typed in the Buddhist Era (2570). */
export const MOVE_IN_WITHIN_YEARS = 1;

/** Deposit slips a booker can send for one booking in 24 hours: each costs seconds of CPU. */
export const SLIP_UPLOADS_PER_DAY = 10;
