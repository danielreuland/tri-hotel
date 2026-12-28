-- Partneranfragen von der Seite „Für Partner“ (B-96). Nur Anfrage und Bearbeitung im Admin:
-- nichts hier wirkt auf Score, Reihenfolge oder Faktenprüfung, nichts geht automatisch ins CRM.
CREATE TABLE partner_inquiries (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id          uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  group_key        text NOT NULL,                      -- Schlüssel aus views/sites/<code>/partner.json (hotel, camp, kooperation)
  offer            text,                               -- Schlüssel des gewählten Angebots, leer = keins
  source           text NOT NULL DEFAULT 'direkt',     -- kopf, fuss, hotelseite, campprofil, meldung, mail, direkt
  entity_id        uuid REFERENCES entities(id) ON DELETE SET NULL,
  camp_provider_id uuid REFERENCES camp_providers(id) ON DELETE SET NULL,
  name             text NOT NULL,
  email            text NOT NULL,
  company          text NOT NULL,
  message          text,
  confirm_text     text NOT NULL,                      -- Wortlaut der Unternehmer-Bestätigung
  confirm_version  text NOT NULL,
  status           text NOT NULL DEFAULT 'neu' CHECK (status IN ('neu', 'beantwortet', 'erledigt')),
  mail_partner     text NOT NULL DEFAULT 'offen' CHECK (mail_partner IN ('offen', 'gesendet', 'fehler')),
  mail_admin       text NOT NULL DEFAULT 'offen' CHECK (mail_admin IN ('offen', 'gesendet', 'fehler')),
  ip_hash          text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  answered_at      timestamptz,
  done_at          timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now()  -- letzte Änderung der Anfrage; Beginn der Löschfrist
);
CREATE INDEX partner_inquiries_status_idx ON partner_inquiries (status, created_at);
