-- Rückgängig zu 150_region_suedtirol.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/150_region_suedtirol.sql)
-- Löscht die Region samt später ergänzten Texten und Klimadaten (ON DELETE CASCADE).
BEGIN;
DELETE FROM bike_areas WHERE key IN (SELECT 'region:' || id FROM regions WHERE slug = 'suedtirol');
DELETE FROM regions WHERE slug = 'suedtirol';
DELETE FROM schema_migrations WHERE name = '150_region_suedtirol.sql';
COMMIT;
