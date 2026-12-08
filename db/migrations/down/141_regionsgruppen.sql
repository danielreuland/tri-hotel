-- Rückgängig zu 141_regionsgruppen.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/141_regionsgruppen.sql)
-- Löscht Kanaren, Spanien Festland und Toskana samt Texten/Klimadaten (ON DELETE CASCADE) und entfernt die Gruppen-Spalten.
BEGIN;
DELETE FROM bike_areas WHERE key IN (SELECT 'region:' || id FROM regions WHERE slug IN ('kanaren', 'spanien-festland', 'toskana'));
DELETE FROM regions WHERE slug IN ('kanaren', 'spanien-festland', 'toskana');
UPDATE regions SET radius_km = 35 WHERE slug = 'gardasee' AND radius_km = 37;
ALTER TABLE regions DROP CONSTRAINT regions_parent_not_self, DROP COLUMN exclude_ids, DROP COLUMN match_rule, DROP COLUMN parent_id;
DELETE FROM schema_migrations WHERE name = '141_regionsgruppen.sql';
COMMIT;
