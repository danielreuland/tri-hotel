-- Rückgängig zu 136_crm_vermerke_mail.sql (von Hand einspielen: psql "$DATABASE_URL" -f db/migrations/down/136_crm_vermerke_mail.sql)
BEGIN;
ALTER TABLE mail_messages DROP COLUMN hub_note_at, DROP COLUMN hub_note;
ALTER TABLE inquiries DROP COLUMN reminder_reported_for;
DELETE FROM schema_migrations WHERE name = '136_crm_vermerke_mail.sql';
COMMIT;
