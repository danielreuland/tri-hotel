-- Booking.com-Links für die Plätze 21–40 der Hotelliste (B-92, Auftrag Daniel 28.11.2026). Je Hotel die Booking-Hotelseite,
-- im Browser geprüft (Name, Adresse, bei Zweifeln Koordinaten bzw. Adresse auf der Hotelwebsite). Nur, wo noch kein Booking-Link steht.
-- Hinweise: Booking führt Hotels teils unter anderem Namen (Artiem Asturias = bal-spa, Club Marmari Palace = Atlantica Marmari
-- Palace, Las Gaviotas Suites = arenas-playa-de-muro, Playa de Muro laut Hotelwebsite).
-- Offen gelassen: Villa Paraiso (Tri-Sports Lanzarote) – Booking-Treffer „Villa Paraíso Puerto del Carmen“ liegt ca. 4,5 km von
-- unseren Koordinaten, Website nennt Tías; nicht eindeutig.
DO $$
DECLARE
  prog uuid := (SELECT id FROM partner_programs WHERE code = 'booking');
  r record;
BEGIN
  IF prog IS NULL THEN RETURN; END IF;
  FOR r IN SELECT e.id AS entity_id, v.url
             FROM (VALUES
               ('jardin-caleta-costa-adeje',                        'https://www.booking.com/hotel/es/hovima-jardin-caleta.de.html'),
               ('poggio-all-agnello-piombino',                      'https://www.booking.com/hotel/it/poggio-all-agnello-sport-active-holiday.de.html'),
               ('valamar-diamant-hotel-kroatien',                   'https://www.booking.com/hotel/hr/diamant.de.html'),
               ('artiem-asturias-asturias',                         'https://www.booking.com/hotel/es/bal-spa.de.html'),
               ('aubamar-palma-resort-playa-de-palma',              'https://www.booking.com/hotel/es/aubamar-palma-resort.de.html'),
               ('club-marmari-palace-kos',                          'https://www.booking.com/hotel/gr/magic-life-marmari-palace-by-atlantica.de.html'),
               ('das-hohe-salve-hopfgarten',                        'https://www.booking.com/hotel/at/sporthotel-hopfgarten.de.html'),
               ('hotel-zafiro-tropic-port-d-alcudia',               'https://www.booking.com/hotel/es/zafiro-tropic.de.html'),
               ('las-gaviotas-suites-hotel-spa-alcudia',            'https://www.booking.com/hotel/es/arenas-playa-de-muro.de.html'),
               ('lyttos-beach-hotel-chersonisos',                   'https://www.booking.com/hotel/gr/lyttos-beach.de.html'),
               ('robinson-club-cala-serena-mallorca',               'https://www.booking.com/hotel/es/robinson-club-cala-serena.de.html'),
               ('stockresort-zillertal',                            'https://www.booking.com/hotel/at/sporthotel-stock.de.html'),
               ('hotel-blau-colonia-sant-jordi-resort-spa-mallorca','https://www.booking.com/hotel/es/colonia-sant-jordi-club.de.html'),
               ('l-azure-hotel-costa-brava',                        'https://www.booking.com/hotel/es/azure.de.html'),
               ('sport-wellness-hotel-cristallo-trentino',          'https://www.booking.com/hotel/it/cristallo.de.html'),
               ('hotel-krone-immenstadt',                           'https://www.booking.com/hotel/de/quot-krone-quot-immenstadt-stein.de.html'),
               ('portblue-club-pollentia-resort-alcudia',           'https://www.booking.com/hotel/es/pollentia-club-resort.de.html'),
               ('sportpark-rabenberg-breitenbrunn-erzgebirge',      'https://www.booking.com/hotel/de/sportpark-rabenberg-e-v.de.html'),
               ('syncrosfera-pedreguer',                            'https://www.booking.com/hotel/es/syncrosfera.de.html')
             ) AS v(slug, url)
             JOIN entities e ON e.slug = v.slug
            WHERE NOT EXISTS (SELECT 1 FROM entity_links l WHERE l.entity_id = e.id AND l.program_id = prog AND l.kind = 'booking')
  LOOP
    INSERT INTO entity_links (entity_id, program_id, kind, url) VALUES (r.entity_id, prog, 'booking', r.url);
    INSERT INTO admin_actions (entity_type, entity_id, action, diff)
    VALUES ('entity', r.entity_id, 'edit_partner_links',
            jsonb_build_object('program', 'booking', 'kind', 'booking', 'old', null, 'new', r.url,
                               'reason', 'Plätze 21–40: Booking-Hotelseite im Browser geprüft (Migration 134)'));
    DELETE FROM entity_link_absences WHERE entity_id = r.entity_id AND program_id = prog;
  END LOOP;
END $$;
