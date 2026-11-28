-- Rückgängig zu 131_booking_suchbegriff.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/131_booking_suchbegriff.sql)
BEGIN;
UPDATE partner_programs SET strip_params = '{*}' WHERE code = 'booking' AND strip_params = '{*,!ss}';
DELETE FROM schema_migrations WHERE name = '131_booking_suchbegriff.sql';
COMMIT;
