-- Rückgängig zu 151_partner_inquiries.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/151_partner_inquiries.sql)
-- Löscht alle Partneranfragen samt ihren Karten im Aufgaben-Board. Vorher den Code zurücknehmen, sonst fehlt die Tabelle.
BEGIN;
DELETE FROM admin_tasks WHERE source = 'partner_inquiry';
DROP TABLE partner_inquiries;
DELETE FROM schema_migrations WHERE name = '151_partner_inquiries.sql';
COMMIT;
