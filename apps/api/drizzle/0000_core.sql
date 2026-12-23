CREATE TYPE "public"."actor_kind" AS ENUM('BOOKER', 'ADMIN', 'SYSTEM');--> statement-breakpoint
CREATE TYPE "public"."booking_source" AS ENUM('WEB', 'ADMIN', 'VISIT');--> statement-breakpoint
CREATE TYPE "public"."booking_status" AS ENUM('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'CHECKED_IN');--> statement-breakpoint
CREATE TYPE "public"."file_kind" AS ENUM('ROOM_PHOTO', 'DORM_IMAGE', 'DEPOSIT_SLIP', 'PAYMENT_SLIP', 'MAINTENANCE_PHOTO');--> statement-breakpoint
CREATE TYPE "public"."photo_category" AS ENUM('ROOM', 'BATHROOM', 'VIEW', 'COMMON_AREA');--> statement-breakpoint
CREATE TYPE "public"."room_status" AS ENUM('AVAILABLE', 'RESERVED', 'OCCUPIED', 'MAINTENANCE');--> statement-breakpoint
CREATE TYPE "public"."tenancy_status" AS ENUM('ACTIVE', 'ENDED');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('RESIDENT', 'ADMIN');--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"full_name" text NOT NULL,
	"email" text NOT NULL,
	"phone" text,
	"password_hash" text,
	"role" "user_role" NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"must_change_password" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_phone_ck" CHECK ("users"."phone" ~ '^0[0-9]{9}$')
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "file_kind" NOT NULL,
	"owner_user_id" uuid,
	"storage_key" text NOT NULL,
	"mime" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"width" integer,
	"height" integer,
	"variants" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "files_size_bytes_ck" CHECK ("files"."size_bytes" BETWEEN 1 AND 5242880),
	CONSTRAINT "files_sha256_ck" CHECK ("files"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "files_dimensions_ck" CHECK (("files"."width" IS NULL OR "files"."width" > 0) AND ("files"."height" IS NULL OR "files"."height" > 0)),
	CONSTRAINT "files_owner_ck" CHECK ("files"."kind" NOT IN ('PAYMENT_SLIP', 'MAINTENANCE_PHOTO') OR "files"."owner_user_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"dorm_name" text DEFAULT '' NOT NULL,
	"tagline" text,
	"description" text,
	"logo_file_id" uuid,
	"address_line" text,
	"subdistrict" text,
	"district" text,
	"province" text,
	"postal_code" text,
	"map_url" text,
	"geo_lat" numeric(9, 6),
	"geo_lng" numeric(9, 6),
	"contact_phone" text,
	"line_id" text,
	"contact_email" text,
	"hold_hours" integer DEFAULT 48 NOT NULL,
	"deposit_instructions" text,
	"water_rate_satang" integer DEFAULT 1800 NOT NULL,
	"electric_rate_satang" integer DEFAULT 800 NOT NULL,
	"bill_issue_day" smallint DEFAULT 25 NOT NULL,
	"bill_due_day" smallint DEFAULT 5 NOT NULL,
	"admin_notify_email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "settings_singleton_ck" CHECK ("settings"."id" = 1),
	CONSTRAINT "settings_hold_hours_ck" CHECK ("settings"."hold_hours" BETWEEN 1 AND 168),
	CONSTRAINT "settings_water_rate_satang_ck" CHECK ("settings"."water_rate_satang" >= 0),
	CONSTRAINT "settings_electric_rate_satang_ck" CHECK ("settings"."electric_rate_satang" >= 0),
	CONSTRAINT "settings_bill_issue_day_ck" CHECK ("settings"."bill_issue_day" BETWEEN 1 AND 28),
	CONSTRAINT "settings_bill_due_day_ck" CHECK ("settings"."bill_due_day" BETWEEN 1 AND 28),
	CONSTRAINT "settings_geo_lat_ck" CHECK ("settings"."geo_lat" BETWEEN -90 AND 90),
	CONSTRAINT "settings_geo_lng_ck" CHECK ("settings"."geo_lng" BETWEEN -180 AND 180),
	CONSTRAINT "settings_map_url_ck" CHECK ("settings"."map_url" ~ '^https://')
);
--> statement-breakpoint
CREATE TABLE "dorm_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"file_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"alt_text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dorm_images_alt_text_ck" CHECK (btrim("dorm_images"."alt_text") <> '')
);
--> statement-breakpoint
CREATE TABLE "move_in_fees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label_th" text NOT NULL,
	"amount_satang" integer NOT NULL,
	"room_type_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "move_in_fees_amount_satang_ck" CHECK ("move_in_fees"."amount_satang" >= 0),
	CONSTRAINT "move_in_fees_amount_whole_baht_ck" CHECK ("move_in_fees"."amount_satang" % 100 = 0)
);
--> statement-breakpoint
CREATE TABLE "nearby_places" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name_th" text NOT NULL,
	"category" text NOT NULL,
	"distance_m" integer,
	"note" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nearby_places_distance_m_ck" CHECK ("nearby_places"."distance_m" >= 0)
);
--> statement-breakpoint
CREATE TABLE "floors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" smallint NOT NULL,
	"label" text NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "room_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name_th" text NOT NULL,
	"description" text,
	"floor_plan_file_id" uuid,
	"tour_url" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_types_code_ck" CHECK ("room_types"."code" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "room_types_tour_url_ck" CHECK ("room_types"."tour_url" ~ '^https://')
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"floor_id" uuid NOT NULL,
	"number" varchar(10) NOT NULL,
	"room_type_id" uuid NOT NULL,
	"size_sqm" numeric(5, 1) NOT NULL,
	"monthly_rent_satang" integer NOT NULL,
	"deposit_satang" integer NOT NULL,
	"tour_url" text,
	"note" text,
	"is_under_maintenance" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rooms_number_ck" CHECK ("rooms"."number" ~ '^[0-9A-Za-z-]{1,10}$'),
	CONSTRAINT "rooms_size_sqm_ck" CHECK ("rooms"."size_sqm" > 0),
	CONSTRAINT "rooms_monthly_rent_satang_ck" CHECK ("rooms"."monthly_rent_satang" > 0),
	CONSTRAINT "rooms_monthly_rent_whole_baht_ck" CHECK ("rooms"."monthly_rent_satang" % 100 = 0),
	CONSTRAINT "rooms_deposit_satang_ck" CHECK ("rooms"."deposit_satang" >= 0),
	CONSTRAINT "rooms_deposit_whole_baht_ck" CHECK ("rooms"."deposit_satang" % 100 = 0),
	CONSTRAINT "rooms_tour_url_ck" CHECK ("rooms"."tour_url" ~ '^https://')
);
--> statement-breakpoint
CREATE TABLE "photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid,
	"room_type_id" uuid,
	"file_id" uuid NOT NULL,
	"category" "photo_category" DEFAULT 'ROOM' NOT NULL,
	"is_cover" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"alt_text" text,
	"caption" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "photos_target_ck" CHECK (num_nonnulls("photos"."room_id", "photos"."room_type_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "amenities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"label_th" text NOT NULL,
	"icon" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "room_amenities" (
	"room_id" uuid NOT NULL,
	"amenity_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_amenities_pk" PRIMARY KEY("room_id","amenity_id")
);
--> statement-breakpoint
CREATE TABLE "room_tag_assignments" (
	"room_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_tag_assignments_pk" PRIMARY KEY("room_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "room_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label_th" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "room_type_amenities" (
	"room_type_id" uuid NOT NULL,
	"amenity_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "room_type_amenities_pk" PRIMARY KEY("room_type_id","amenity_id")
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid NOT NULL,
	"status" "booking_status" DEFAULT 'PENDING' NOT NULL,
	"source" "booking_source" NOT NULL,
	"move_in_date" date NOT NULL,
	"contact_name" text NOT NULL,
	"contact_email" text NOT NULL,
	"contact_phone" text NOT NULL,
	"deposit_slip_file_id" uuid,
	"quoted_rent_satang" integer NOT NULL,
	"quoted_deposit_satang" integer NOT NULL,
	"hold_expires_at" timestamp with time zone,
	"consent_at" timestamp with time zone,
	"email_verified_at" timestamp with time zone,
	"created_by_admin_id" uuid,
	"visit_id" uuid,
	"admin_note" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"reject_reason" text,
	"cancel_reason" text,
	"cancelled_by" "actor_kind",
	"cancelled_at" timestamp with time zone,
	"expired_at" timestamp with time zone,
	"checked_in_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookings_reject_reason_ck" CHECK ("bookings"."status" <> 'REJECTED' OR "bookings"."reject_reason" IS NOT NULL),
	CONSTRAINT "bookings_admin_source_ck" CHECK ("bookings"."source" <> 'ADMIN' OR "bookings"."created_by_admin_id" IS NOT NULL),
	CONSTRAINT "bookings_guest_verified_ck" CHECK ("bookings"."source" = 'ADMIN' OR ("bookings"."consent_at" IS NOT NULL AND "bookings"."email_verified_at" IS NOT NULL)),
	CONSTRAINT "bookings_pending_hold_ck" CHECK ("bookings"."status" <> 'PENDING' OR "bookings"."hold_expires_at" IS NOT NULL),
	CONSTRAINT "bookings_contact_phone_ck" CHECK ("bookings"."contact_phone" ~ '^0[0-9]{9}$'),
	CONSTRAINT "bookings_quoted_rent_satang_ck" CHECK ("bookings"."quoted_rent_satang" >= 0),
	CONSTRAINT "bookings_quoted_deposit_satang_ck" CHECK ("bookings"."quoted_deposit_satang" >= 0)
);
--> statement-breakpoint
CREATE TABLE "tenancies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"booking_id" uuid,
	"status" "tenancy_status" DEFAULT 'ACTIVE' NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"monthly_rent_satang" integer NOT NULL,
	"deposit_satang" integer NOT NULL,
	"start_water_reading" integer NOT NULL,
	"start_electric_reading" integer NOT NULL,
	"ended_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenancies_end_date_status_ck" CHECK (("tenancies"."status" = 'ENDED') = ("tenancies"."end_date" IS NOT NULL)),
	CONSTRAINT "tenancies_dates_ck" CHECK ("tenancies"."end_date" >= "tenancies"."start_date"),
	CONSTRAINT "tenancies_monthly_rent_satang_ck" CHECK ("tenancies"."monthly_rent_satang" >= 0),
	CONSTRAINT "tenancies_deposit_satang_ck" CHECK ("tenancies"."deposit_satang" >= 0),
	CONSTRAINT "tenancies_start_readings_ck" CHECK ("tenancies"."start_water_reading" >= 0 AND "tenancies"."start_electric_reading" >= 0)
);
--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_logo_file_id_files_id_fk" FOREIGN KEY ("logo_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dorm_images" ADD CONSTRAINT "dorm_images_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "move_in_fees" ADD CONSTRAINT "move_in_fees_room_type_id_room_types_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_types" ADD CONSTRAINT "room_types_floor_plan_file_id_files_id_fk" FOREIGN KEY ("floor_plan_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_floor_id_floors_id_fk" FOREIGN KEY ("floor_id") REFERENCES "public"."floors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_room_type_id_room_types_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_room_type_id_room_types_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_amenities" ADD CONSTRAINT "room_amenities_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_amenities" ADD CONSTRAINT "room_amenities_amenity_id_amenities_id_fk" FOREIGN KEY ("amenity_id") REFERENCES "public"."amenities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_tag_assignments" ADD CONSTRAINT "room_tag_assignments_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_tag_assignments" ADD CONSTRAINT "room_tag_assignments_tag_id_room_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."room_tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_type_amenities" ADD CONSTRAINT "room_type_amenities_room_type_id_room_types_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room_type_amenities" ADD CONSTRAINT "room_type_amenities_amenity_id_amenities_id_fk" FOREIGN KEY ("amenity_id") REFERENCES "public"."amenities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_deposit_slip_file_id_files_id_fk" FOREIGN KEY ("deposit_slip_file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_created_by_admin_id_users_id_fk" FOREIGN KEY ("created_by_admin_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenancies" ADD CONSTRAINT "tenancies_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenancies" ADD CONSTRAINT "tenancies_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenancies" ADD CONSTRAINT "tenancies_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenancies" ADD CONSTRAINT "tenancies_ended_by_users_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_uq" ON "users" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "files_storage_key_uq" ON "files" USING btree ("storage_key");--> statement-breakpoint
CREATE UNIQUE INDEX "floors_number_active_uq" ON "floors" USING btree ("number") WHERE "floors"."archived_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "room_types_code_uq" ON "room_types" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "rooms_number_active_uq" ON "rooms" USING btree (lower("number")) WHERE "rooms"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX "rooms_floor_id_idx" ON "rooms" USING btree ("floor_id");--> statement-breakpoint
CREATE INDEX "rooms_room_type_id_idx" ON "rooms" USING btree ("room_type_id");--> statement-breakpoint
CREATE UNIQUE INDEX "photos_file_uq" ON "photos" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "photos_room_id_idx" ON "photos" USING btree ("room_id");--> statement-breakpoint
CREATE INDEX "photos_room_type_id_idx" ON "photos" USING btree ("room_type_id");--> statement-breakpoint
CREATE UNIQUE INDEX "photos_room_cover_uq" ON "photos" USING btree ("room_id") WHERE "photos"."is_cover";--> statement-breakpoint
CREATE UNIQUE INDEX "photos_room_type_cover_uq" ON "photos" USING btree ("room_type_id") WHERE "photos"."is_cover";--> statement-breakpoint
CREATE UNIQUE INDEX "amenities_code_uq" ON "amenities" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_one_active_per_room_uq" ON "bookings" USING btree ("room_id") WHERE "bookings"."status" IN ('PENDING', 'APPROVED');--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_one_active_per_email_uq" ON "bookings" USING btree (lower("contact_email")) WHERE "bookings"."status" IN ('PENDING', 'APPROVED');--> statement-breakpoint
CREATE INDEX "bookings_room_id_idx" ON "bookings" USING btree ("room_id");--> statement-breakpoint
CREATE INDEX "bookings_contact_phone_idx" ON "bookings" USING btree ("contact_phone");--> statement-breakpoint
CREATE UNIQUE INDEX "tenancies_one_active_per_room_uq" ON "tenancies" USING btree ("room_id") WHERE "tenancies"."status" = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX "tenancies_one_active_per_user_uq" ON "tenancies" USING btree ("user_id") WHERE "tenancies"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "tenancies_room_id_idx" ON "tenancies" USING btree ("room_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tenancies_booking_uq" ON "tenancies" USING btree ("booking_id");--> statement-breakpoint
-- Hand-added (drizzle-kit does not generate data): the single settings row, every column at its
-- default (hold 48 h, water 18 baht, electric 8 baht, bills issued on the 25th and due on the 5th).
INSERT INTO "settings" ("id") VALUES (1);
