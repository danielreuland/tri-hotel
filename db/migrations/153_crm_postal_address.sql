-- Postanschrift je Betrieb im CRM (für Briefe an Hotels, B-50). Eigene Spalten statt entities.attributes.address:
-- Das CRM ändert keine Objektdaten, und die Anschrift für Post darf von der ausgelesenen abweichen.
-- Bei Objekten kommt die ausgelesene Anschrift automatisch, bis jemand sie im CRM prüft (address_checked_at); danach ändert sie sich nur noch von Hand.
ALTER TABLE crm_companies
  ADD COLUMN street             text,
  ADD COLUMN postal_code        text,
  ADD COLUMN postal_city        text,   -- Ort der Anschrift; city bleibt die Ortsangabe des Profils (oft eine Region)
  ADD COLUMN address_source     text,   -- Fundstelle: Link oder kurzer Vermerk
  ADD COLUMN address_checked_at timestamptz,
  ADD COLUMN address_checked_by uuid REFERENCES admin_users(id);

CREATE FUNCTION crm_sync_entity_address() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a jsonb := NEW.attributes->'address';
BEGIN
  IF jsonb_typeof(a) IS DISTINCT FROM 'object' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND a IS NOT DISTINCT FROM OLD.attributes->'address' THEN RETURN NEW; END IF;
  UPDATE crm_companies SET street = NULLIF(btrim(a->>'street'), ''), postal_code = NULLIF(btrim(a->>'postal_code'), ''),
         postal_city = NULLIF(btrim(a->>'city'), ''), address_source = NULLIF(a->>'url', ''), updated_at = now()
   WHERE entity_id = NEW.id AND address_checked_at IS NULL;
  RETURN NEW;
END $$;
-- Name nach crm_sync_entity: Trigger laufen alphabetisch, der Betrieb muss beim Anlegen schon da sein
CREATE TRIGGER crm_sync_entity_address AFTER INSERT OR UPDATE OF attributes ON entities
  FOR EACH ROW EXECUTE FUNCTION crm_sync_entity_address();

UPDATE crm_companies c SET street = NULLIF(btrim(e.attributes->'address'->>'street'), ''), postal_code = NULLIF(btrim(e.attributes->'address'->>'postal_code'), ''),
       postal_city = NULLIF(btrim(e.attributes->'address'->>'city'), ''), address_source = NULLIF(e.attributes->'address'->>'url', '')
  FROM entities e WHERE e.id = c.entity_id AND jsonb_typeof(e.attributes->'address') = 'object';
