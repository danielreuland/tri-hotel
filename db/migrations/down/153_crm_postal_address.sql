-- Rückgängig zu 153_crm_postal_address.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/153_crm_postal_address.sql)
-- Vorher den Code zurücknehmen. Im CRM geprüfte Anschriften gehen verloren.
BEGIN;
DROP TRIGGER crm_sync_entity_address ON entities;
DROP FUNCTION crm_sync_entity_address();
ALTER TABLE crm_companies DROP COLUMN street, DROP COLUMN postal_code, DROP COLUMN postal_city, DROP COLUMN address_source,
  DROP COLUMN address_checked_at, DROP COLUMN address_checked_by;
DELETE FROM schema_migrations WHERE name = '153_crm_postal_address.sql';
COMMIT;
