CREATE TYPE "public"."block_kind" AS ENUM('EMAIL', 'PHONE');--> statement-breakpoint
CREATE TYPE "public"."booker_scope" AS ENUM('EMAIL', 'ITEM');--> statement-breakpoint
CREATE TYPE "public"."delivery_status" AS ENUM('PENDING', 'SENT', 'FAILED', 'SKIPPED');--> statement-breakpoint
CREATE TYPE "public"."notification_event_type" AS ENUM('BOOKING_CREATED', 'BOOKING_CANCELLED_BY_BOOKER', 'DEPOSIT_SLIP_UPLOADED', 'VISIT_CREATED', 'VISIT_CANCELLED_BY_BOOKER', 'MAIL_CAP_REACHED', 'BILL_SLIP_UPLOADED', 'MAINTENANCE_CREATED', 'BOOKING_APPROVED', 'BOOKING_REJECTED', 'BOOKING_CANCELLED_BY_ADMIN', 'BOOKING_EXPIRED', 'VISIT_CONFIRMED', 'VISIT_RESCHEDULED', 'VISIT_CANCELLED_BY_ADMIN', 'EMAIL_VERIFICATION_REQUESTED', 'PASSWORD_RESET_REQUESTED', 'RESIDENT_ACCOUNT_READY');--> statement-breakpoint
CREATE TYPE "public"."password_token_purpose" AS ENUM('SET', 'RESET');--> statement-breakpoint
CREATE TYPE "public"."rate_kind" AS ENUM('LOGIN_FAIL', 'RESET_REQUEST', 'BOOKING_REQUEST', 'VISIT_REQUEST', 'LOOKUP_REQUEST', 'CODE_SENT');--> statement-breakpoint
CREATE TYPE "public"."verification_purpose" AS ENUM('BOOKING', 'VISIT', 'LOOKUP');--> statement-breakpoint
CREATE TYPE "public"."visit_status" AS ENUM('REQUESTED', 'CONFIRMED', 'ATTENDED', 'NO_SHOW', 'CANCELLED');--> statement-breakpoint
ALTER TYPE "public"."file_kind" ADD VALUE 'PAYMENT_QR';--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_id_ck" CHECK ("sessions"."id" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "rate_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "rate_kind" NOT NULL,
	"key_hmac" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rate_events_key_hmac_ck" CHECK ("rate_events"."key_hmac" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "password_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" "password_token_purpose" NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "password_tokens_token_hash_ck" CHECK ("password_tokens"."token_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_kind" "actor_kind" NOT NULL,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid,
	"data" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "job_heartbeats" (
	"name" text PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone,
	"last_run_at" timestamp with time zone,
	"last_ok_at" timestamp with time zone,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" bigint NOT NULL,
	"channel" text NOT NULL,
	"status" "delivery_status" DEFAULT 'PENDING' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_deliveries_attempts_ck" CHECK ("notification_deliveries"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recipient_user_id" uuid NOT NULL,
	"event_id" bigint NOT NULL,
	"type" "notification_event_type" NOT NULL,
	"title" text NOT NULL,
	"link_path" text NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"type" "notification_event_type" NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid,
	"actor_user_id" uuid,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purpose" "verification_purpose" NOT NULL,
	"email" text NOT NULL,
	"payload" jsonb,
	"deposit_slip_file_id" uuid,
	"code_hmac" text,
	"code_expires_at" timestamp with time zone,
	"link_token_hash" text,
	"link_expires_at" timestamp with time zone,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"sends_count" integer DEFAULT 0 NOT NULL,
	"last_sent_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"consumed_at" timestamp with time zone,
	"outcome" text,
	"is_decoy" boolean DEFAULT false NOT NULL,
	"ip_hmac" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_verifications_failed_attempts_ck" CHECK ("email_verifications"."failed_attempts" BETWEEN 0 AND 5),
	CONSTRAINT "email_verifications_sends_count_ck" CHECK ("email_verifications"."sends_count" >= 0),
	CONSTRAINT "email_verifications_code_hmac_ck" CHECK ("email_verifications"."code_hmac" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "email_verifications_link_token_hash_ck" CHECK ("email_verifications"."link_token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "email_verifications_ip_hmac_ck" CHECK ("email_verifications"."ip_hmac" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "email_verifications_code_expiry_ck" CHECK ("email_verifications"."code_hmac" IS NULL OR "email_verifications"."code_expires_at" IS NOT NULL),
	CONSTRAINT "email_verifications_link_expiry_ck" CHECK ("email_verifications"."link_token_hash" IS NULL OR "email_verifications"."link_expires_at" IS NOT NULL),
	CONSTRAINT "email_verifications_consumed_payload_ck" CHECK ("email_verifications"."consumed_at" IS NULL OR "email_verifications"."payload" IS NULL)
);
--> statement-breakpoint
CREATE TABLE "visit_closures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visit_hours" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"weekday" smallint NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_hours_weekday_ck" CHECK ("visit_hours"."weekday" BETWEEN 0 AND 6),
	CONSTRAINT "visit_hours_times_ck" CHECK ("visit_hours"."end_time" > "visit_hours"."start_time")
);
--> statement-breakpoint
CREATE TABLE "visit_rooms" (
	"visit_id" uuid NOT NULL,
	"room_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_rooms_pk" PRIMARY KEY("visit_id","room_id")
);
--> statement-breakpoint
CREATE TABLE "visit_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_slots_times_ck" CHECK ("visit_slots"."ends_at" > "visit_slots"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slot_id" uuid NOT NULL,
	"status" "visit_status" DEFAULT 'REQUESTED' NOT NULL,
	"contact_name" text NOT NULL,
	"contact_email" text NOT NULL,
	"contact_phone" text NOT NULL,
	"note" text,
	"consent_at" timestamp with time zone NOT NULL,
	"email_verified_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"cancel_reason" text,
	"cancelled_by" "actor_kind",
	"cancelled_at" timestamp with time zone,
	"outcome_marked_by" uuid,
	"outcome_marked_at" timestamp with time zone,
	"booking_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visits_contact_phone_ck" CHECK ("visits"."contact_phone" ~ '^0[0-9]{9}$')
);
--> statement-breakpoint
CREATE TABLE "booker_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"scope" "booker_scope" NOT NULL,
	"booking_id" uuid,
	"visit_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booker_sessions_id_ck" CHECK ("booker_sessions"."id" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "booker_sessions_scope_ck" CHECK (("booker_sessions"."scope" = 'EMAIL' AND num_nonnulls("booker_sessions"."booking_id", "booker_sessions"."visit_id") = 0) OR ("booker_sessions"."scope" = 'ITEM' AND num_nonnulls("booker_sessions"."booking_id", "booker_sessions"."visit_id") = 1))
);
--> statement-breakpoint
CREATE TABLE "manage_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_hash" text NOT NULL,
	"booking_id" uuid,
	"visit_id" uuid,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "manage_tokens_token_hash_ck" CHECK ("manage_tokens"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "manage_tokens_target_ck" CHECK (num_nonnulls("manage_tokens"."booking_id", "manage_tokens"."visit_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "blocklist_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "block_kind" NOT NULL,
	"value" text NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid NOT NULL,
	"removed_by" uuid,
	"removed_at" timestamp with time zone,
	"remove_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "payment_account_name" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "payment_bank_name" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "payment_account_number" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "promptpay_id" text;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "payment_qr_file_id" uuid;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "require_deposit_slip" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "booking_requests_per_day" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "visits_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "visit_slot_minutes" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "visit_capacity_per_slot" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD COLUMN "visit_horizon_days" integer DEFAULT 14 NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_tokens" ADD CONSTRAINT "password_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_event_id_outbox_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."outbox_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_event_id_outbox_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."outbox_events"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_deposit_slip_file_id_files_id_fk" FOREIGN KEY ("deposit_slip_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_rooms" ADD CONSTRAINT "visit_rooms_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_rooms" ADD CONSTRAINT "visit_rooms_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_slot_id_visit_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."visit_slots"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_outcome_marked_by_users_id_fk" FOREIGN KEY ("outcome_marked_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booker_sessions" ADD CONSTRAINT "booker_sessions_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booker_sessions" ADD CONSTRAINT "booker_sessions_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manage_tokens" ADD CONSTRAINT "manage_tokens_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "manage_tokens" ADD CONSTRAINT "manage_tokens_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blocklist_entries" ADD CONSTRAINT "blocklist_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "blocklist_entries" ADD CONSTRAINT "blocklist_entries_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "rate_events_kind_key_created_at_idx" ON "rate_events" USING btree ("kind","key_hmac","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "password_tokens_token_hash_uq" ON "password_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "password_tokens_user_id_idx" ON "password_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_deliveries_event_channel_uq" ON "notification_deliveries" USING btree ("event_id","channel");--> statement-breakpoint
CREATE INDEX "notification_deliveries_due_idx" ON "notification_deliveries" USING btree ("next_attempt_at") WHERE "notification_deliveries"."status" = 'PENDING';--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_event_recipient_uq" ON "notifications" USING btree ("event_id","recipient_user_id");--> statement-breakpoint
CREATE INDEX "notifications_recipient_read_at_idx" ON "notifications" USING btree ("recipient_user_id","read_at");--> statement-breakpoint
CREATE INDEX "outbox_events_unprocessed_idx" ON "outbox_events" USING btree ("processed_at") WHERE "outbox_events"."processed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "outbox_events_entity_idx" ON "outbox_events" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "email_verifications_link_token_hash_uq" ON "email_verifications" USING btree ("link_token_hash");--> statement-breakpoint
CREATE INDEX "email_verifications_unconsumed_created_at_idx" ON "email_verifications" USING btree ("created_at") WHERE "email_verifications"."consumed_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "visit_closures_date_uq" ON "visit_closures" USING btree ("date");--> statement-breakpoint
CREATE INDEX "visit_rooms_room_id_idx" ON "visit_rooms" USING btree ("room_id");--> statement-breakpoint
CREATE UNIQUE INDEX "visit_slots_starts_at_uq" ON "visit_slots" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "visits_contact_email_idx" ON "visits" USING btree (lower("contact_email"));--> statement-breakpoint
CREATE INDEX "visits_contact_phone_idx" ON "visits" USING btree ("contact_phone");--> statement-breakpoint
CREATE INDEX "visits_active_slot_id_idx" ON "visits" USING btree ("slot_id") WHERE "visits"."status" IN ('REQUESTED', 'CONFIRMED');--> statement-breakpoint
CREATE INDEX "booker_sessions_booking_id_idx" ON "booker_sessions" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "booker_sessions_visit_id_idx" ON "booker_sessions" USING btree ("visit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "manage_tokens_token_hash_uq" ON "manage_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "manage_tokens_booking_id_idx" ON "manage_tokens" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "manage_tokens_visit_id_idx" ON "manage_tokens" USING btree ("visit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "blocklist_entries_active_uq" ON "blocklist_entries" USING btree ("kind","value") WHERE "blocklist_entries"."removed_at" IS NULL;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_payment_qr_file_id_files_id_fk" FOREIGN KEY ("payment_qr_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_visit_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bookings_contact_email_idx" ON "bookings" USING btree (lower("contact_email"));--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_payment_account_number_ck" CHECK ("settings"."payment_account_number" ~ '^[0-9-]{6,20}$');--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_promptpay_id_ck" CHECK ("settings"."promptpay_id" ~ '^(0[0-9]{9}|[0-9]{13}|[0-9]{15})$');--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_booking_requests_per_day_ck" CHECK ("settings"."booking_requests_per_day" BETWEEN 1 AND 20);--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_visit_slot_minutes_ck" CHECK ("settings"."visit_slot_minutes" BETWEEN 15 AND 180);--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_visit_capacity_per_slot_ck" CHECK ("settings"."visit_capacity_per_slot" BETWEEN 1 AND 20);--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_visit_horizon_days_ck" CHECK ("settings"."visit_horizon_days" BETWEEN 1 AND 60);