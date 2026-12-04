-- Rückgängig zu 140_aufgaben_portal_nachtrag.sql (von Hand einspielen: psql "$DATABASE_URL" -f db/migrations/down/140_aufgaben_portal_nachtrag.sql)
-- Reine Datenmigration: leert die Portale erledigter automatischer Karten wieder (offene setzt der Abgleich neu).
BEGIN;
UPDATE admin_tasks SET portals = '{}' WHERE status = 'done' AND source_key IS NOT NULL;
DELETE FROM schema_migrations WHERE name = '140_aufgaben_portal_nachtrag.sql';
COMMIT;
