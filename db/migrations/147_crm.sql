-- CRM in tri-hotel (23.12.2026): löst die Kontaktverwaltung im Hub danielreuland.com ab (Trennung der Daten, möglicher Verkauf).
-- Ein Betrieb hat genau eine Betriebsart, beliebig viele Kontakte und – bei Objekten und Camp-Anbietern – einen Pipeline-Status,
-- der aus den vorhandenen Daten berechnet wird (src/lib/crm-pipelines.js). Nichts hier fließt in Score, Reihenfolge oder Faktenprüfung ein.

-- Betriebsarten. source = woher die Betriebe kommen: 'entity' (Objekte des Typs entity_type), 'camp_provider' oder leer (von Hand angelegt).
CREATE TABLE crm_kinds (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE,
  label       text NOT NULL,
  source      text CHECK (source IN ('entity', 'camp_provider')),
  entity_type text,
  sort_order  integer NOT NULL DEFAULT 100,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((source IS NOT DISTINCT FROM 'entity') = (entity_type IS NOT NULL))
);
CREATE UNIQUE INDEX crm_kinds_label_idx ON crm_kinds (lower(label));
CREATE UNIQUE INDEX crm_kinds_entity_type_idx ON crm_kinds (entity_type) WHERE entity_type IS NOT NULL;
CREATE UNIQUE INDEX crm_kinds_camp_idx ON crm_kinds (source) WHERE source = 'camp_provider';

INSERT INTO crm_kinds (slug, label, source, entity_type, sort_order)
SELECT DISTINCT ON (t.entity_type) replace(lower(t.entity_type), '_', '-'), COALESCE(r.entity_label_sg, initcap(t.entity_type)), 'entity', t.entity_type, 10
  FROM (SELECT entity_type FROM entities UNION SELECT entity_type FROM rankings) t
  LEFT JOIN rankings r ON r.entity_type = t.entity_type
 ORDER BY t.entity_type, r.is_default DESC NULLS LAST;
INSERT INTO crm_kinds (slug, label, source, sort_order) VALUES ('camp-anbieter', 'Camp-Anbieter', 'camp_provider', 20);
INSERT INTO crm_kinds (slug, label, sort_order) VALUES
  ('hotelgruppe', 'Hotelgruppe', 30), ('reiseveranstalter', 'Reiseveranstalter', 40),
  ('partnerprogramm', 'Partnerprogramm', 50), ('tourismusverband', 'Tourismusverband', 60)
ON CONFLICT DO NOTHING;

-- Betriebe. Bei Objekten steht die Abmeldung weiter in entities.inquiry_opt_out_*, bei allen anderen hier.
CREATE TABLE crm_companies (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind_id          uuid NOT NULL REFERENCES crm_kinds(id),
  entity_id        uuid UNIQUE REFERENCES entities(id) ON DELETE SET NULL,
  camp_provider_id uuid UNIQUE REFERENCES camp_providers(id) ON DELETE SET NULL,
  name             text NOT NULL,
  city             text,
  country          text,
  website          text,
  next_step        text,                       -- nur Betriebsarten ohne Pipeline
  opted_out_at     timestamptz,
  opted_out_note   text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid REFERENCES admin_users(id),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (entity_id IS NULL OR camp_provider_id IS NULL)
);
CREATE INDEX crm_companies_kind_idx ON crm_companies (kind_id);

CREATE TABLE crm_contacts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id          uuid NOT NULL REFERENCES crm_companies(id),
  salutation          text CHECK (salutation IN ('herr', 'frau', 'neutral')),
  first_name          text,
  last_name           text NOT NULL,
  position            text,
  email               text,
  phone               text,
  mobile              text,
  linkedin_url        text,
  language            text,
  is_primary          boolean NOT NULL DEFAULT false,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'left')),
  left_at             date,
  source              text NOT NULL,             -- Herkunft (Pflicht, Grundlage für die Auskunft)
  legal_basis         text NOT NULL DEFAULT 'art6_1f' CHECK (legal_basis IN ('art6_1a', 'art6_1b', 'art6_1f')),
  informed_at         date,                      -- Hinweis nach Art. 13/14 DSGVO
  email_consent       text NOT NULL DEFAULT 'none' CHECK (email_consent IN ('none', 'granted', 'revoked')),
  email_consent_at    timestamptz,
  email_consent_proof text,
  email_consent_ended_at timestamptz,
  objection_at        timestamptz,
  bounced_at          timestamptz,
  notes               text,
  hub_id              integer UNIQUE,            -- Kennung aus dem Hub, nur für den Import
  created_at          timestamptz NOT NULL DEFAULT now(),
  created_by          uuid REFERENCES admin_users(id),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CHECK (email_consent <> 'granted' OR (email_consent_at IS NOT NULL AND email_consent_proof IS NOT NULL))
);
CREATE UNIQUE INDEX crm_contacts_email_idx ON crm_contacts (lower(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX crm_contacts_primary_idx ON crm_contacts (company_id) WHERE is_primary;
CREATE INDEX crm_contacts_company_idx ON crm_contacts (company_id);

-- Vereinbarungen (Stufe „Partner“): Datum und Nachweis sind Pflicht
CREATE TABLE crm_agreements (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES crm_companies(id),
  model      text NOT NULL,
  agreed_on  date NOT NULL,
  proof      text NOT NULL,
  review_on  date NOT NULL,
  ended_on   date,
  end_note   text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES admin_users(id)
);
CREATE UNIQUE INDEX crm_agreements_active_idx ON crm_agreements (company_id) WHERE ended_on IS NULL;

-- Von Hand eingetragene Schritte und Notizen. Alles andere im Verlauf kommt direkt aus Anfragen, Mails, Fakten und Bildern.
CREATE TABLE crm_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES crm_companies(id),
  contact_id  uuid REFERENCES crm_contacts(id) ON DELETE SET NULL,
  type        text NOT NULL CHECK (type IN ('contacted', 'confirmed', 'note', 'opt_out', 'opt_out_undo')),
  occurred_on date NOT NULL,
  note        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES admin_users(id)
);
CREATE INDEX crm_events_company_idx ON crm_events (company_id, occurred_on DESC);

-- Sperrliste: nur der SHA-256 der Adresse, bleibt auch nach dem Löschen des Kontakts bestehen
CREATE TABLE crm_suppressions (
  email_hash text PRIMARY KEY,
  reason     text NOT NULL CHECK (reason IN ('opt_out', 'objection')),
  company_id uuid REFERENCES crm_companies(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Betriebe zu Objekten und Camp-Anbietern entstehen und ändern sich automatisch mit
CREATE FUNCTION crm_sync_entity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE k uuid;
BEGIN
  SELECT id INTO k FROM crm_kinds WHERE entity_type = NEW.entity_type;
  IF k IS NULL THEN
    INSERT INTO crm_kinds (slug, label, source, entity_type, sort_order)
    VALUES ('objekt-' || replace(lower(NEW.entity_type), '_', '-'),
            COALESCE((SELECT r.entity_label_sg FROM rankings r WHERE r.entity_type = NEW.entity_type
                       AND NOT EXISTS (SELECT 1 FROM crm_kinds x WHERE lower(x.label) = lower(r.entity_label_sg)) ORDER BY r.is_default DESC LIMIT 1),
                     'Objekt ' || NEW.entity_type), 'entity', NEW.entity_type, 15)
    RETURNING id INTO k;
  END IF;
  INSERT INTO crm_companies (kind_id, entity_id, name, city, country, website)
  VALUES (k, NEW.id, NEW.name, NEW.city, NEW.country, NEW.website)
  ON CONFLICT (entity_id) DO UPDATE SET kind_id = EXCLUDED.kind_id, name = EXCLUDED.name, city = EXCLUDED.city,
    country = EXCLUDED.country, website = EXCLUDED.website, updated_at = now();
  RETURN NEW;
END $$;
CREATE TRIGGER crm_sync_entity AFTER INSERT OR UPDATE OF name, city, country, website, entity_type ON entities
  FOR EACH ROW EXECUTE FUNCTION crm_sync_entity();

CREATE FUNCTION crm_sync_camp_provider() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO crm_companies (kind_id, camp_provider_id, name, city, website)
  SELECT id, NEW.id, NEW.name, NEW.seat, NEW.website FROM crm_kinds WHERE source = 'camp_provider'
  ON CONFLICT (camp_provider_id) DO UPDATE SET name = EXCLUDED.name, city = EXCLUDED.city, website = EXCLUDED.website, updated_at = now();
  RETURN NEW;
END $$;
CREATE TRIGGER crm_sync_camp_provider AFTER INSERT OR UPDATE OF name, seat, website ON camp_providers
  FOR EACH ROW EXECUTE FUNCTION crm_sync_camp_provider();

-- Objekt oder Anbieter gelöscht: leere Betriebe verschwinden mit, Betriebe mit Kontakten oder Einträgen bleiben ohne Profil stehen
CREATE FUNCTION crm_drop_empty() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM crm_companies c USING crm_kinds k
   WHERE k.id = c.kind_id AND k.source IS NOT NULL AND c.entity_id IS NULL AND c.camp_provider_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM crm_contacts x WHERE x.company_id = c.id)
     AND NOT EXISTS (SELECT 1 FROM crm_agreements x WHERE x.company_id = c.id)
     AND NOT EXISTS (SELECT 1 FROM crm_events x WHERE x.company_id = c.id);
  RETURN NULL;
END $$;
CREATE TRIGGER crm_drop_empty AFTER DELETE ON entities FOR EACH ROW EXECUTE FUNCTION crm_drop_empty();
CREATE TRIGGER crm_drop_empty AFTER DELETE ON camp_providers FOR EACH ROW EXECUTE FUNCTION crm_drop_empty();

INSERT INTO crm_companies (kind_id, entity_id, name, city, country, website)
SELECT k.id, e.id, e.name, e.city, e.country, e.website FROM entities e JOIN crm_kinds k ON k.entity_type = e.entity_type;
INSERT INTO crm_companies (kind_id, camp_provider_id, name, city, website)
SELECT k.id, p.id, p.name, p.seat, p.website FROM camp_providers p JOIN crm_kinds k ON k.source = 'camp_provider';

-- Bestehende Abmeldungen in die Sperrliste (Adresse des Objekts und alle angeschriebenen oder genannten Adressen)
INSERT INTO crm_suppressions (email_hash, reason, company_id, created_at)
SELECT DISTINCT ON (h) h, 'opt_out', company_id, at FROM (
  SELECT encode(sha256(convert_to(lower(btrim(a.email)), 'UTF8')), 'hex') AS h, c.id AS company_id, e.inquiry_opt_out_at AS at
    FROM entities e JOIN crm_companies c ON c.entity_id = e.id
    CROSS JOIN LATERAL (SELECT e.contact_email AS email UNION SELECT i.recipient FROM inquiries i WHERE i.entity_id = e.id
                        UNION SELECT i.reply_email FROM inquiries i WHERE i.entity_id = e.id) a
   WHERE e.inquiry_opt_out_at IS NOT NULL AND a.email LIKE '%@%') s
 ORDER BY h, at;

-- Ereignisse, die auch das eigene CRM verarbeitet (Kontakt, Einwilligung, Abmeldung, unzustellbar); leer = noch offen
ALTER TABLE hub_events ADD COLUMN crm_at timestamptz;
UPDATE hub_events SET crm_at = now();
CREATE INDEX hub_events_crm_open ON hub_events (created_at) WHERE crm_at IS NULL;
