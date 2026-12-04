-- Rückgängig zu 139_aufgaben_portal.sql (von Hand einspielen: psql "$DATABASE_URL" -f db/migrations/down/139_aufgaben_portal.sql)
BEGIN;
ALTER TABLE admin_tasks DROP COLUMN portals;
DELETE FROM schema_migrations WHERE name = '139_aufgaben_portal.sql';
COMMIT;
