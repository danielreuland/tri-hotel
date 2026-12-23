-- Rückgängig zu 148_ai_search.sql (von Hand einspielen: psql "$DATABASE_URL" -f db/migrations/down/148_ai_search.sql)
BEGIN;
ALTER TABLE partner_programs DROP CONSTRAINT partner_programs_date_check, DROP COLUMN date_params, DROP COLUMN date_enabled, DROP COLUMN date_note;
UPDATE rankings SET content = content - 'ai_search' WHERE content ? 'ai_search';
DELETE FROM app_settings WHERE key = 'ai_search';
DELETE FROM schema_migrations WHERE name = '148_ai_search.sql';
COMMIT;
