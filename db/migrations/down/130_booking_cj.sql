-- Rückgängig zu 130_booking_cj.sql (von Hand einspielen: psql "$DATABASE_URL" -f db/migrations/down/130_booking_cj.sql)
-- Gekürzte Booking-Links und die Reihenfolge bleiben, wie sie sind (Altwerte stehen in admin_actions).
BEGIN;
UPDATE partner_programs SET direct_link = false, link_template = NULL WHERE code = 'booking';
ALTER TABLE partner_programs DROP COLUMN strip_params;
DELETE FROM schema_migrations WHERE name = '130_booking_cj.sql';
COMMIT;
