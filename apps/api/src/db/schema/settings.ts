import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  numeric,
  pgTable,
  smallint,
  text,
  uuid,
} from 'drizzle-orm/pg-core';

import { timestamps } from './columns';
import { files } from './files';

/**
 * The single settings row (id = 1): dorm profile, booking, bill and notification settings.
 * Migration 0000 inserts the row with the defaults below; migration 0002 added the payment,
 * anti-spam and viewing columns. Every column has a default or is nullable, so `INSERT INTO
 * settings (id) VALUES (1)` always recreates the default row.
 */
export const settings = pgTable(
  'settings',
  {
    id: smallint('id').primaryKey().default(1),

    // Dorm profile
    dormName: text('dorm_name').notNull().default(''),
    tagline: text('tagline'),
    description: text('description'),
    logoFileId: uuid('logo_file_id').references(() => files.id, { onDelete: 'set null' }),
    addressLine: text('address_line'),
    subdistrict: text('subdistrict'),
    district: text('district'),
    province: text('province'),
    postalCode: text('postal_code'),
    mapUrl: text('map_url'),
    geoLat: numeric('geo_lat', { precision: 9, scale: 6, mode: 'number' }),
    geoLng: numeric('geo_lng', { precision: 9, scale: 6, mode: 'number' }),
    contactPhone: text('contact_phone'),
    lineId: text('line_id'),
    contactEmail: text('contact_email'),

    // Booking
    holdHours: integer('hold_hours').notNull().default(48),
    depositInstructions: text('deposit_instructions'),

    // Bills (rates in satang per unit)
    waterRateSatang: integer('water_rate_satang').notNull().default(1800),
    electricRateSatang: integer('electric_rate_satang').notNull().default(800),
    billIssueDay: smallint('bill_issue_day').notNull().default(25),
    billDueDay: smallint('bill_due_day').notNull().default(5),

    // Notifications
    adminNotifyEmail: text('admin_notify_email'),

    // Payment details shown to residents and verified bookers (AC-44). All NULL: not set up yet.
    paymentAccountName: text('payment_account_name'),
    paymentBankName: text('payment_bank_name'),
    paymentAccountNumber: text('payment_account_number'),
    /** Digits only: phone number (10), national or tax id (13) or e-wallet id (15). */
    promptpayId: text('promptpay_id'),
    paymentQrFileId: uuid('payment_qr_file_id').references(() => files.id, {
      onDelete: 'set null',
    }),

    // Anti-spam (AC-51, AC-52)
    requireDepositSlip: boolean('require_deposit_slip').notNull().default(false),
    /** Per email and per IP address, in 24 hours. */
    bookingRequestsPerDay: integer('booking_requests_per_day').notNull().default(3),

    // Viewings (AC-54)
    visitsEnabled: boolean('visits_enabled').notNull().default(false),
    visitSlotMinutes: integer('visit_slot_minutes').notNull().default(30),
    visitCapacityPerSlot: integer('visit_capacity_per_slot').notNull().default(2),
    visitHorizonDays: integer('visit_horizon_days').notNull().default(14),

    ...timestamps(),
  },
  (t) => [
    check('settings_singleton_ck', sql`${t.id} = 1`),
    check('settings_hold_hours_ck', sql`${t.holdHours} BETWEEN 1 AND 168`),
    check('settings_water_rate_satang_ck', sql`${t.waterRateSatang} >= 0`),
    check('settings_electric_rate_satang_ck', sql`${t.electricRateSatang} >= 0`),
    check('settings_bill_issue_day_ck', sql`${t.billIssueDay} BETWEEN 1 AND 28`),
    check('settings_bill_due_day_ck', sql`${t.billDueDay} BETWEEN 1 AND 28`),
    check('settings_geo_lat_ck', sql`${t.geoLat} BETWEEN -90 AND 90`),
    check('settings_geo_lng_ck', sql`${t.geoLng} BETWEEN -180 AND 180`),
    check('settings_map_url_ck', sql`${t.mapUrl} ~ '^https://'`),
    check('settings_payment_account_number_ck', sql`${t.paymentAccountNumber} ~ '^[0-9-]{6,20}$'`),
    check('settings_promptpay_id_ck', sql`${t.promptpayId} ~ '^(0[0-9]{9}|[0-9]{13}|[0-9]{15})$'`),
    check('settings_booking_requests_per_day_ck', sql`${t.bookingRequestsPerDay} BETWEEN 1 AND 20`),
    check('settings_visit_slot_minutes_ck', sql`${t.visitSlotMinutes} BETWEEN 15 AND 180`),
    check('settings_visit_capacity_per_slot_ck', sql`${t.visitCapacityPerSlot} BETWEEN 1 AND 20`),
    check('settings_visit_horizon_days_ck', sql`${t.visitHorizonDays} BETWEEN 1 AND 60`),
  ],
);
