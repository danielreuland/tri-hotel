-- Rückgängig zu 149_region_tirol_kreis.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/149_region_tirol_kreis.sql)
BEGIN;
UPDATE regions
   SET lat = 47.3, lng = 11.6, radius_km = 75, updated_at = now()
 WHERE slug = 'tirol' AND match_rule = 'radius'
   AND lat = 47.32 AND lng = 11.62 AND radius_km = 45;
DELETE FROM schema_migrations WHERE name = '149_region_tirol_kreis.sql';
COMMIT;
