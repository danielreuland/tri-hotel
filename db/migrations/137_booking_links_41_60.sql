-- Booking.com-Links für die Plätze 41–60 der Hotelliste (B-92, Auftrag Daniel 28.11.2026). Je Hotel die Booking-Hotelseite,
-- im Browser geprüft: Name und Koordinaten (Booking-Karte) – alle innerhalb 300 m unserer Koordinaten, Fergus Club Font de Sa Cala
-- 710 m bei gleichem Namen. Nur, wo noch kein Booking-Link steht.
-- Offen gelassen: Allsun Hotel Bella Paguera (bei Booking nicht gefunden), Ferienzentrum Pra' delle Torri (nur ein fremder
-- Mobilheim-Anbieter auf dem Gelände gelistet, nicht das Ferienzentrum selbst).
DO $$
DECLARE
  prog uuid := (SELECT id FROM partner_programs WHERE code = 'booking');
  r record;
BEGIN
  IF prog IS NULL THEN RETURN; END IF;
  FOR r IN SELECT e.id AS entity_id, v.url
             FROM (VALUES
               ('viva-blue-spa-playa-de-muro',                          'https://www.booking.com/hotel/es/viva-blue.de.html'),
               ('sands-beach-resort-lanzarote',                         'https://www.booking.com/hotel/es/sands-beach-active-resort.de.html'),
               ('valentin-playa-de-muro-blue-bay-mallorca',             'https://www.booking.com/hotel/es/blue-bay-resort.de.html'),
               ('la-costa-beach-golf-resort-girona',                    'https://www.booking.com/hotel/es/la-costa-beach-resort.de.html'),
               ('martinhal-sagres-sagres',                              'https://www.booking.com/hotel/pt/martinhal-resort.de.html'),
               ('carlemany-girona',                                     'https://www.booking.com/hotel/es/carlemanygirona.de.html'),
               ('grand-hyatt-la-manga-club-golf-spa-murcia',            'https://www.booking.com/hotel/es/grand-hyatt-lamanga-club.de.html'),
               ('hotel-lungomare-cesenatico',                           'https://www.booking.com/hotel/it/lungomare.de.html'),
               ('iberostar-playa-de-muro-mallorca',                     'https://www.booking.com/hotel/es/playa-de-muro.de.html'),
               ('club-maspalomas-suites-spa-maspalomas',                'https://www.booking.com/hotel/es/bungalows-club-maspalomas-suites.de.html'),
               ('das-bayrischzell-familotel-oberbayern-bayrischzell',   'https://www.booking.com/hotel/de/das-bayrischzell.de.html'),
               ('hotel-bernat-ii-barcelona',                            'https://www.booking.com/hotel/es/bernat.de.html'),
               ('sportcamp-woferlgut-bruck-an-der-grossglocknerstrasse','https://www.booking.com/hotel/at/sportcamp-woferlgut.de.html'),
               ('cortisen-am-see-oesterreich',                          'https://www.booking.com/hotel/at/cortisen-am-see-superior.de.html'),
               ('family-spa-resort-alpenpark-seefeld',                  'https://www.booking.com/hotel/at/aktiv-spa-resort-alpenpark-s.de.html'),
               ('fergus-club-font-de-sa-cala-capdepera',                'https://www.booking.com/hotel/es/beachclub-font-de-sa-cala.de.html'),
               ('hotel-schwarzenstein-suedtirol',                       'https://www.booking.com/hotel/it/schwarzenstein.de.html'),
               ('thermenhotel-rogner-bad-blumau-bad-blumau',            'https://www.booking.com/hotel/at/blumau.de.html')
             ) AS v(slug, url)
             JOIN entities e ON e.slug = v.slug
            WHERE NOT EXISTS (SELECT 1 FROM entity_links l WHERE l.entity_id = e.id AND l.program_id = prog AND l.kind = 'booking')
  LOOP
    INSERT INTO entity_links (entity_id, program_id, kind, url) VALUES (r.entity_id, prog, 'booking', r.url);
    INSERT INTO admin_actions (entity_type, entity_id, action, diff)
    VALUES ('entity', r.entity_id, 'edit_partner_links',
            jsonb_build_object('program', 'booking', 'kind', 'booking', 'old', null, 'new', r.url,
                               'reason', 'Plätze 41–60: Booking-Hotelseite im Browser geprüft (Migration 137)'));
    DELETE FROM entity_link_absences WHERE entity_id = r.entity_id AND program_id = prog;
  END LOOP;
END $$;
