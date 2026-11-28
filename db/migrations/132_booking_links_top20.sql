-- Booking.com-Links für die Top 20 der Hotelliste (B-92, Auftrag Daniel 28.11.2026). Je Hotel die Booking-Hotelseite,
-- im Browser geprüft (Titel und Adresse passen zum Hotel). Nur, wo noch kein Booking-Link steht; jede Eintragung im Log.
-- Ohne buchbare Booking-Seite (nicht eingetragen, kein „gibt es nicht“ gesetzt): Club La Santa (Seite leitet auf Suche um),
-- Geovillage Sport & Wellness Resort (dito), Les Stables (nicht gefunden). Playitas Hotel/Aparthotel hatte Daniel schon eingetragen.
DO $$
DECLARE
  prog uuid := (SELECT id FROM partner_programs WHERE code = 'booking');
  r record;
BEGIN
  IF prog IS NULL THEN RETURN; END IF;
  FOR r IN SELECT e.id AS entity_id, v.url
             FROM (VALUES
               ('sporthotel-villaconcha-mallorca',                         'https://www.booking.com/hotel/es/hoposa-apartamentos-villa-concha.de.html'),
               ('thanyapura-phuket',                                       'https://www.booking.com/hotel/th/thanyapura-sports.de.html'),
               ('valamar-pical-hotel-kroatien',                            'https://www.booking.com/hotel/hr/pical-resort-valamar-collection.de.html'),
               ('mas-pelegri-girona',                                      'https://www.booking.com/hotel/es/mas-pelegri-serinya3.de.html'),
               ('zafiro-palace-alcudia',                                   'https://www.booking.com/hotel/es/zafiro-palace-alcudia.de.html'),
               ('aktivhotel-santa-lucia-torbole',                          'https://www.booking.com/hotel/it/aktivhotel-santalucia.de.html'),
               ('barcelo-lanzarote-active-resort-costa-teguise',           'https://www.booking.com/hotel/es/barcelo-lanzaroteactiveresort.de.html'),
               ('hotel-riva-del-sole-toskana',                             'https://www.booking.com/hotel/it/riva-del-sole-castiglione-della-pescaia.de.html'),
               ('almadraba-park-hotel-girona',                             'https://www.booking.com/hotel/es/almadraba-park.de.html'),
               ('coral-beach-hotel-resort-paphos',                         'https://www.booking.com/hotel/cy/coralbeach.de.html'),
               ('hotel-jakob-am-see-fuschl-am-see',                        'https://www.booking.com/hotel/at/mohrenwirt.de.html'),
               ('albir-garden-sports-resort-costa-blanca',                 'https://www.booking.com/hotel/es/albir-garden.de.html'),
               ('garda-sporting-club-hotel-gardasee',                      'https://www.booking.com/hotel/it/garda-sporting-club.de.html'),
               ('sport-hotel-monte-feliz-powered-by-playitas-gran-canaria','https://www.booking.com/hotel/es/servatur-monte-feliz-sports-resort.de.html'),
               ('zafiro-alzinar-mar-can-picafort',                         'https://www.booking.com/hotel/es/eix-alzinar-villas.de.html')
             ) AS v(slug, url)
             JOIN entities e ON e.slug = v.slug
            WHERE NOT EXISTS (SELECT 1 FROM entity_links l WHERE l.entity_id = e.id AND l.program_id = prog AND l.kind = 'booking')
  LOOP
    INSERT INTO entity_links (entity_id, program_id, kind, url) VALUES (r.entity_id, prog, 'booking', r.url);
    INSERT INTO admin_actions (entity_type, entity_id, action, diff)
    VALUES ('entity', r.entity_id, 'edit_partner_links',
            jsonb_build_object('program', 'booking', 'kind', 'booking', 'old', null, 'new', r.url,
                               'reason', 'Top 20: Booking-Hotelseite im Browser geprüft (Migration 132)'));
    DELETE FROM entity_link_absences WHERE entity_id = r.entity_id AND program_id = prog;
  END LOOP;
END $$;
