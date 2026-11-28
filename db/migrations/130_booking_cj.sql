-- Booking.com (DACH) über CJ, freigeschaltet Ende November 2026 (B-92).
-- Konditionen: 4 % Hotelbuchung (DE und CH), Zuordnung nur 1 Tag bzw. dieselbe Sitzung; Mietwagen 6 % / 3,8 %, Attraktionen
-- und Flughafentransfer 4 %, Flüge 2 € je Buchung. Keine iFrames/Widgets, kein Brand-Bidding/SEM, keine Gutscheine, kein Cashback
-- ohne Freigabe, keine Werbung neben unmoderierten Nutzerinhalten.
--
-- strip_params: Parameter, die beim Speichern eines Links entfernt werden ('*' = ganze Abfrage und Anker). Booking-Adressen
--   aus dem Browser tragen oft fremde Partnerkennungen (aid, label, sid) und Reisedaten – die würden die Provision einem anderen
--   Partner zuordnen bzw. veralten.
ALTER TABLE partner_programs ADD COLUMN IF NOT EXISTS strip_params text[] NOT NULL DEFAULT '{}';

-- Reihenfolge: hinter Expedia und CHECK24 (Entscheidung Daniel 28.11.2026), damit der laufende Partner-Button-Test (B-89)
-- sein Ziel nicht wechselt. Hat nie Einfluss auf Score oder Reihenfolge der Hotels.
-- Deeplink: CJ-„Evergreen“-Link aus dem Account (Daniel 28.11.2026), wie bei FeWo-direkt mit Ziel in url= und Unterkennung
-- sid = Objekt-Slug. Das mitgelieferte CJ-Zählbild (lduhtrp.net) verwenden wir nicht (würde Besucher ohne Einwilligung melden).
-- Ab Deploy verdient das Programm an Klicks; Live-Hotels ohne Booking-Link bekommen die Aufgabe „Partnerlink prüfen“.
UPDATE partner_programs SET
  link_template = 'https://www.jdoqocy.com/jb108vpyvpxCEDEMDKMGDCEIKGHLHM?sid={slug}&url={url_enc}',
  domains = '{booking.com}',
  direct_link = true,
  link_params = '{}',
  strip_params = '{*}',
  sort_order = GREATEST(sort_order,
    (SELECT COALESCE(max(sort_order), 0) + 1 FROM partner_programs WHERE code IN ('expedia', 'check24'))),
  search_url = COALESCE(search_url, 'https://www.booking.com/searchresults.de.html?ss={q}'),
  notes = 'Booking.com DACH über CJ (Evergreen-Deeplink, sid = Slug, kein CJ-Zählbild): 4 % Hotel, Zuordnung nur 1 Tag/selbe Sitzung. Je Hotel die Adresse der '
       || 'Booking-Hotelseite (…/hotel/es/name.de.html) eintragen – Parameter werden entfernt. Keine iFrames/Widgets, keine '
       || 'Gutscheine/Cashback, „Booking.com“ nicht in Title/Meta, keine Anzeigen mit der Marke. Nicht neben unmoderierten Nutzerinhalten.',
  updated_at = now()
 WHERE code = 'booking';

-- Schon eingetragene Booking-Links auf die reine Hotel-Adresse kürzen
INSERT INTO admin_actions (entity_type, entity_id, action, diff)
SELECT 'entity', l.entity_id, 'edit_partner_links',
       jsonb_build_object('program', 'booking', 'kind', l.kind, 'old', l.url,
                          'new', split_part(split_part(l.url, '#', 1), '?', 1), 'reason', 'Parameter entfernt (Migration 130)')
  FROM entity_links l JOIN partner_programs p ON p.id = l.program_id
 WHERE p.code = 'booking' AND l.url ~ '[?#]';

UPDATE entity_links l SET url = split_part(split_part(l.url, '#', 1), '?', 1), updated_at = now()
  FROM partner_programs p
 WHERE p.id = l.program_id AND p.code = 'booking' AND l.url ~ '[?#]';
