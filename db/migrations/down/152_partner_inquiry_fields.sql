-- Rückgängig zu 152_partner_inquiry_fields.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/152_partner_inquiry_fields.sql)
-- Vorher den Code zurücknehmen. Telefon, Website und Zuordnungen gehen verloren; der Ort kommt zurück in das Feld Unternehmen.
BEGIN;
UPDATE partner_inquiries SET company = concat_ws(', ', company, city) WHERE city IS NOT NULL;
ALTER TABLE partner_inquiries DROP COLUMN first_name, DROP COLUMN last_name, DROP COLUMN phone, DROP COLUMN city, DROP COLUMN website,
  DROP COLUMN crm_company_id, DROP COLUMN submission_id, DROP COLUMN crm_contact_id, DROP COLUMN linked_at;
DELETE FROM schema_migrations WHERE name = '152_partner_inquiry_fields.sql';
COMMIT;
