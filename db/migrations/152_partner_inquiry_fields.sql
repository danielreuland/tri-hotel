-- Partneranfragen (B-96): Formularfelder wie im CRM (Vorname, Nachname, Telefon, Betrieb, Ort, Website) und Zuordnung im Admin.
-- Alte Anfragen bleiben unverändert: name und company enthalten dort beides, die neuen Spalten sind leer.
ALTER TABLE partner_inquiries
  ADD COLUMN first_name     text,
  ADD COLUMN last_name      text,
  ADD COLUMN phone          text,
  ADD COLUMN city           text,
  ADD COLUMN website        text,
  ADD COLUMN crm_company_id uuid REFERENCES crm_companies(id) ON DELETE SET NULL,  -- nur Betriebe ohne Objekt und ohne Camp-Anbieter
  ADD COLUMN submission_id  uuid REFERENCES submissions(id) ON DELETE SET NULL,    -- aus der Anfrage angelegtes Objekt, solange die Prüfung läuft
  ADD COLUMN crm_contact_id uuid REFERENCES crm_contacts(id) ON DELETE SET NULL,   -- von Hand übernommener Ansprechpartner
  ADD COLUMN linked_at      timestamptz;                                           -- im Admin zugeordnet; leer = aus dem Link übernommen
