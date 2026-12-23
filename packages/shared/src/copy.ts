/**
 * Fixed wording that states a booking rule. Change it together with the rule it describes
 * (spec A5, G20): booking is free while no deposit slip is required, and a booker can cancel while
 * the booking is PENDING.
 */

/** "Booking is free": hidden once the admin requires a deposit slip (AC-52, P2). */
export const COPY_FREE_BOOKING = 'จองฟรี ยังไม่ต้องโอนเงิน';

/** A booker can cancel a PENDING booking. */
export const COPY_CANCEL_BEFORE_CONFIRM = 'ยกเลิกได้ก่อนแอดมินยืนยัน';

/** Visits are arranged over LINE in P1; `link` becomes a link to the dorm's LINE. */
export const COPY_VISIT_VIA_LINE = { lead: 'นัดดูห้องจริงได้', link: 'ทักมาทาง LINE' } as const;
