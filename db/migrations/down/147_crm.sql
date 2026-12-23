-- Rückgängig zu 147_crm.sql (von Hand einspielen: psql "$DATABASE_URL" -f db/migrations/down/147_crm.sql)
-- Achtung: löscht alle Kontakte, Vereinbarungen, Notizen und die Sperrliste des CRM. Vorher sichern.
BEGIN;
DROP TRIGGER crm_sync_entity ON entities;
DROP TRIGGER crm_sync_camp_provider ON camp_providers;
DROP TRIGGER crm_drop_empty ON entities;
DROP TRIGGER crm_drop_empty ON camp_providers;
DROP FUNCTION crm_drop_empty();
DROP FUNCTION crm_sync_entity();
DROP FUNCTION crm_sync_camp_provider();
ALTER TABLE hub_events DROP COLUMN crm_at;
DROP TABLE crm_suppressions, crm_events, crm_agreements, crm_contacts, crm_companies, crm_kinds;
DELETE FROM schema_migrations WHERE name = '147_crm.sql';
COMMIT;
