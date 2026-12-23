import { z } from 'zod';

import { emailSchema } from '../email';
import { phoneSchema } from '../phone';
import { ROOM_STATUSES } from '../room-status';
import { addDays } from '../visit-slots';
import { fullNameSchema } from './auth';
import { VISIT_STATUSES } from './booker';
import { ACTOR_KINDS, daySchema, reasonRequestSchema, roomNumberSchema } from './booking';
import {
  adminRefSchema,
  bookerEmailSchema,
  contactSchema,
  contactStandingSchema,
} from './contacts';
import {
  bodySchema,
  changesSchema,
  choiceSchema,
  clearable,
  idSchema,
  lineSchema,
  switchSchema,
  textSchema,
  wholeNumberSchema,
} from './fields';
import { turnstileTokenSchema } from './verification';

/** Contract of viewings (plan A4, T23). The slots are in visit-slots.ts, those of bookers in booker.ts. */

export const MAX_VISIT_ROOMS = 5;
export const MAX_VISIT_NOTE_LENGTH = 500;

const INVALID_SLOT = 'กรุณาเลือกรอบนัด';
/** The start of a slot, with any offset; the output is in UTC. */
const slotStartSchema = z.iso
  .datetime({ offset: true, error: INVALID_SLOT })
  .transform((typed) => new Date(typed).toISOString());

const ROOM_COUNT = `กรุณาเลือกห้อง 1–${MAX_VISIT_ROOMS} ห้อง`;

const visitDetailsShape = {
  contactName: fullNameSchema,
  contactPhone: phoneSchema,
  /** For the dorm, such as how many people come. */
  note: clearable(textSchema(MAX_VISIT_NOTE_LENGTH)).default(null),
};

/** The `payload` of a VISIT verification: the form as it waits for the email to be proven. */
export const storedVisitSchema = z.object({
  slotStartsAt: slotStartSchema,
  roomIds: z.array(idSchema).min(1).max(MAX_VISIT_ROOMS),
  ...visitDetailsShape,
});

const visitorFormShape = {
  slotStartsAt: slotStartSchema,
  roomNumbers: z
    .array(roomNumberSchema, { error: ROOM_COUNT })
    .min(1, ROOM_COUNT)
    .max(MAX_VISIT_ROOMS, ROOM_COUNT)
    .refine(
      (numbers) => new Set(numbers.map((number) => number.toLowerCase())).size === numbers.length,
      'เลือกห้องซ้ำกัน',
    ),
  ...visitDetailsShape,
  /** The ticked box about personal data (AC-48). */
  consent: z.literal(true, { error: 'กรุณายินยอมให้หอพักใช้ข้อมูลเพื่อดำเนินการนัดดูห้อง' }),
};

/** POST /api/public/visit-requests, as JSON */
export const visitRequestSchema = bodySchema({
  ...visitorFormShape,
  contactEmail: emailSchema,
  turnstileToken: turnstileTokenSchema,
});

/** POST /api/booker/visits. The email is the proven one of the session. */
export const directVisitSchema = bodySchema(visitorFormShape);

/** GET /api/public/visit-slots. Days in Bangkok, both included; without them the whole horizon. */
export const visitSlotsQuerySchema = z.object({
  from: daySchema.optional(),
  to: daySchema.optional(),
});

// ---------------------------------------------------------------------------------------------
// The schedule (AC-54)
// ---------------------------------------------------------------------------------------------

export const VISIT_SLOT_MINUTES = { min: 15, max: 180 } as const;
export const VISIT_CAPACITY = { min: 1, max: 20 } as const;
export const VISIT_HORIZON_DAYS = { min: 1, max: 60 } as const;
const MAX_RANGES = 70;
const MAX_CLOSURES = 400;

const INVALID_TIME = 'กรุณากรอกเวลาเป็น ชั่วโมง:นาที เช่น 10:00';
const timeSchema = z
  .string({ error: INVALID_TIME })
  .regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, INVALID_TIME);

const hoursSchema = z
  .array(
    bodySchema({
      /** 0 is Sunday. */
      weekday: wholeNumberSchema(0, 6),
      startTime: timeSchema,
      endTime: timeSchema,
    }).refine(({ startTime, endTime }) => endTime > startTime, {
      path: ['endTime'],
      message: 'เวลาสิ้นสุดต้องอยู่หลังเวลาเริ่ม',
    }),
  )
  .max(MAX_RANGES, `กำหนดได้ไม่เกิน ${MAX_RANGES} ช่วง`)
  .superRefine((ranges, context) => {
    const inOrder = ranges
      .map((range, index) => ({ ...range, index }))
      .sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
    inOrder.forEach((range, position) => {
      const before = inOrder[position - 1];
      if (before?.weekday !== range.weekday || range.startTime >= before.endTime) return;
      context.addIssue({
        code: 'custom',
        path: [range.index],
        message: `ช่วง ${range.startTime}–${range.endTime} ทับกับช่วง ${before.startTime}–${before.endTime} ของวันเดียวกัน`,
      });
    });
  });

const closuresSchema = z
  .array(bodySchema({ date: daySchema, note: clearable(lineSchema(100)).default(null) }))
  .max(MAX_CLOSURES, `กำหนดวันหยุดได้ไม่เกิน ${MAX_CLOSURES} วัน`)
  .superRefine((closures, context) => {
    closures.forEach(({ date }, index) => {
      if (closures.findIndex((other) => other.date === date) === index) return;
      context.addIssue({ code: 'custom', path: [index, 'date'], message: 'มีวันหยุดนี้อยู่แล้ว' });
    });
  });

/**
 * PUT /api/admin/settings/visit-schedule: only the fields that are sent change. `hours` and
 * `closures` are replaced as a whole.
 */
export const visitScheduleChangesSchema = changesSchema({
  visitsEnabled: switchSchema,
  slotMinutes: wholeNumberSchema(VISIT_SLOT_MINUTES.min, VISIT_SLOT_MINUTES.max, 'นาที'),
  capacityPerSlot: wholeNumberSchema(VISIT_CAPACITY.min, VISIT_CAPACITY.max, 'นัด'),
  horizonDays: wholeNumberSchema(VISIT_HORIZON_DAYS.min, VISIT_HORIZON_DAYS.max, 'วัน'),
  hours: hoursSchema,
  closures: closuresSchema,
});

/**
 * Why an upcoming visit no longer fits the schedule. It stays as it is until an admin moves or
 * cancels it. The first that applies, in this order.
 */
export const SCHEDULE_ISSUES = [
  'VISITS_OFF',
  'CLOSED_DAY',
  'OUTSIDE_HOURS',
  /** More visits at the same time than allowed now. Every one of them has this issue. */
  'OVER_CAPACITY',
] as const;
const scheduleIssueSchema = z.enum(SCHEDULE_ISSUES);

const visitTimesShape = {
  id: z.uuid(),
  status: z.enum(VISIT_STATUSES),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
};

/** GET and PUT /api/admin/settings/visit-schedule: as it is saved now. */
export const adminVisitScheduleSchema = z
  .object({
    visitsEnabled: z.boolean(),
    slotMinutes: z.int(),
    capacityPerSlot: z.int(),
    horizonDays: z.int(),
    /** By weekday and time. */
    hours: z.array(
      z.object({ weekday: z.int(), startTime: z.string(), endTime: z.string() }).strict(),
    ),
    /** By date, past ones too. */
    closures: z.array(z.object({ date: z.iso.date(), note: z.string().nullable() }).strict()),
    /** Upcoming visits that no longer fit, by time. They are kept; the admin decides. */
    affectedVisits: z.array(
      z
        .object({ ...visitTimesShape, contactName: z.string(), issue: scheduleIssueSchema })
        .strict(),
    ),
  })
  .strict();

// ---------------------------------------------------------------------------------------------
// The back office (AC-56)
// ---------------------------------------------------------------------------------------------

export const MAX_VISIT_LIST_DAYS = 62;

/** GET /api/admin/visits. Days in Bangkok, both included. Default: a week from today. */
export const visitsQuerySchema = z
  .object({
    from: daySchema.optional(),
    to: daySchema.optional(),
    status: choiceSchema(VISIT_STATUSES, 'สถานะนัดไม่ถูกต้อง'),
  })
  .superRefine(({ from, to }, context) => {
    if (from === undefined || to === undefined) return;
    const issue = (message: string) => context.addIssue({ code: 'custom', path: ['to'], message });
    if (to < from) issue('วันสิ้นสุดต้องไม่อยู่ก่อนวันเริ่ม');
    else if (to >= addDays(from, MAX_VISIT_LIST_DAYS)) {
      issue(`เลือกช่วงวันได้ไม่เกิน ${MAX_VISIT_LIST_DAYS} วัน`);
    }
  });

const adminVisitShape = {
  ...visitTimesShape,
  contact: contactSchema,
  roomNumbers: z.array(z.string()),
  createdAt: z.iso.datetime(),
  /** Null: it fits, or it is over or has a result. */
  scheduleIssue: scheduleIssueSchema.nullable(),
};

export const adminVisitItemSchema = z.object(adminVisitShape).strict();
/** By time. */
export const adminVisitsSchema = z.object({ visits: z.array(adminVisitItemSchema) }).strict();

const instant = z.iso.datetime().nullable();

/** GET /api/admin/visits/:id, and the answer of every action but `book`. */
export const adminVisitDetailSchema = z
  .object({
    ...adminVisitShape,
    /** By the clock of the server: ATTENDED and NO_SHOW are possible from now on. */
    hasStarted: z.boolean(),
    /** The start it had before it was last moved. */
    rescheduledFrom: instant,
    /** By number, as they are now. */
    rooms: z.array(
      z
        .object({
          id: z.uuid(),
          number: z.string(),
          roomTypeName: z.string(),
          /** Only AVAILABLE ones can be booked. Null: archived since. */
          status: z.enum(ROOM_STATUSES).nullable(),
        })
        .strict(),
    ),
    /** From the visitor. */
    note: z.string().nullable(),
    consentAt: z.iso.datetime(),
    emailVerifiedAt: z.iso.datetime(),
    /** Who confirmed or last moved it, and when. */
    decidedBy: adminRefSchema.nullable(),
    decidedAt: instant,
    cancelReason: z.string().nullable(),
    cancelledBy: z.enum(ACTOR_KINDS).nullable(),
    cancelledAt: instant,
    /** Who recorded ATTENDED or NO_SHOW, and when. */
    outcomeMarkedBy: adminRefSchema.nullable(),
    outcomeMarkedAt: instant,
    /** The latest booking made from it. */
    bookingId: z.uuid().nullable(),
    standing: contactStandingSchema,
    /** Null: there was nothing to tell the visitor yet. */
    bookerEmail: bookerEmailSchema.nullable(),
  })
  .strict();

/** POST /api/admin/visits/:id/reschedule: the start of one of GET /api/public/visit-slots. */
export const rescheduleRequestSchema = bodySchema({ slotStartsAt: slotStartSchema });

/** POST /api/admin/visits/:id/cancel */
export const visitCancelRequestSchema = reasonRequestSchema;

/** POST /api/admin/visits/:id/book */
export const bookFromVisitSchema = bodySchema({
  /** One of the rooms of the visit. */
  roomId: idSchema,
  moveInDate: daySchema,
  /** Send true after CONTACT_BLOCKED, once the admin has confirmed. */
  confirmBlocked: switchSchema.optional(),
});

export type StoredVisit = z.input<typeof storedVisitSchema>;
export type VisitRequestForm = z.output<typeof visitRequestSchema>;
export type DirectVisitForm = z.output<typeof directVisitSchema>;
export type VisitScheduleChanges = z.output<typeof visitScheduleChangesSchema>;
export type ScheduleIssue = z.output<typeof scheduleIssueSchema>;
export type AdminVisitSchedule = z.output<typeof adminVisitScheduleSchema>;
export type VisitsQuery = z.output<typeof visitsQuerySchema>;
export type AdminVisitItem = z.output<typeof adminVisitItemSchema>;
export type AdminVisitDetail = z.output<typeof adminVisitDetailSchema>;
