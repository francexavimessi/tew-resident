-- Empties the database of the demo before the real data goes in (T34). scripts/reset-to-empty.sh
-- runs it, after a backup and with the site stopped; apps/api/test/reset-to-empty.test.ts checks it.
--
-- All or nothing: the COMMIT is the last line, so half of this file changes nothing either.
--
-- What stays:
--   settings, visit_hours, visit_closures   the settings of the dorm and when it takes viewings
--   files                                   only what refers to them goes; the housekeeping of the
--                                           worker then deletes the unused rows and their pictures
--   job_heartbeats                          of the worker, for /api/health
BEGIN;
SET LOCAL lock_timeout = '30s';

-- A table of a later migration has to be sorted into what stays or what goes first.
DO $$
DECLARE
  unknown text;
BEGIN
  SELECT string_agg(tablename, ', ') INTO unknown FROM pg_tables
  WHERE schemaname = 'public' AND tablename <> ALL (ARRAY[
    'settings', 'visit_hours', 'visit_closures', 'files', 'job_heartbeats',
    'amenities', 'audit_logs', 'blocklist_entries', 'booker_sessions', 'bookings', 'dorm_images',
    'email_verifications', 'floors', 'manage_tokens', 'move_in_fees', 'nearby_places',
    'notification_deliveries', 'notifications', 'outbox_events', 'password_tokens', 'photos',
    'rate_events', 'room_amenities', 'room_tag_assignments', 'room_tags', 'room_type_amenities',
    'room_types', 'rooms', 'sessions', 'tenancies', 'users', 'visit_rooms', 'visit_slots', 'visits'
  ]);
  IF unknown IS NOT NULL THEN
    RAISE EXCEPTION 'scripts/reset-to-empty.sql does not know the tables: %', unknown;
  END IF;
END $$;

-- What visitors did. A booking and a viewing can point at each other.
DELETE FROM manage_tokens;
DELETE FROM booker_sessions;
DELETE FROM email_verifications;
DELETE FROM tenancies;
UPDATE visits SET booking_id = NULL WHERE booking_id IS NOT NULL;
DELETE FROM bookings;
DELETE FROM visit_rooms;
DELETE FROM visits;
DELETE FROM visit_slots;
DELETE FROM blocklist_entries;
DELETE FROM rate_events;

-- What was told to whom, and who did what.
DELETE FROM notifications;
DELETE FROM notification_deliveries;
DELETE FROM outbox_events;
DELETE FROM audit_logs;

-- The rooms, their pictures and the lists of the settings pages.
DELETE FROM photos;
DELETE FROM dorm_images;
DELETE FROM room_amenities;
DELETE FROM room_tag_assignments;
DELETE FROM room_type_amenities;
DELETE FROM move_in_fees;
DELETE FROM rooms;
DELETE FROM floors;
DELETE FROM room_types;
DELETE FROM room_tags;
DELETE FROM amenities;
DELETE FROM nearby_places;

-- Every account, also the admins: scripts/reset-to-empty.sh says how to make the first one again.
DELETE FROM sessions;
DELETE FROM password_tokens;
UPDATE files SET owner_user_id = NULL WHERE owner_user_id IS NOT NULL;
DELETE FROM users;

COMMIT;
