-- Custom migration (plan A3, R3): room status is computed, never stored, so it cannot disagree with
-- bookings, tenancies or the maintenance flag. A PENDING booking stops holding its room as soon as
-- its hold passes by the database clock, even before the hold sweep marks it EXPIRED (AC-14).
-- Viewings are not part of the view, so they never change a room's status (AC-55).
-- Archived rooms are left out. Drizzle maps the view in src/db/views.ts with .existing().
CREATE VIEW room_status_view AS
SELECT r.id AS room_id,
  CASE
    WHEN EXISTS (SELECT 1 FROM tenancies t WHERE t.room_id = r.id AND t.status = 'ACTIVE') THEN 'OCCUPIED'
    WHEN EXISTS (SELECT 1 FROM bookings b WHERE b.room_id = r.id
                 AND (b.status = 'APPROVED' OR (b.status = 'PENDING' AND b.hold_expires_at > now()))) THEN 'RESERVED'
    WHEN r.is_under_maintenance THEN 'MAINTENANCE'
    ELSE 'AVAILABLE'
  END::room_status AS status
FROM rooms r WHERE r.archived_at IS NULL;
