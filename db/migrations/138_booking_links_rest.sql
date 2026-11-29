-- Booking.com-Links für die übrigen Hotels der Liste (Plätze 61–110; B-92, Auftrag Daniel 29.11.2026). Je Hotel die Booking-Hotelseite,
-- im Browser geprüft: Name und Koordinaten der Booking-Karte – alle innerhalb 400 m unserer Koordinaten. Nur, wo noch kein Booking-Link steht.
-- Bei Booking unter anderem Namen: Dunas Villas & Suites = „Maspalomas Villas by Dunas – Adults Only“ (60 m), Club Santa Rosa =
-- „Apartamentos Santa Rosa“ (Avenida del Mar 19, 270 m), Alpinresort Sport & Spa = „Alpinresort ValSaa – Adults Only“ (gleiche
-- Booking-Kennung alpinresort-sport-spa), Hotel BCL Podium = „BCL Podium La Nucia“ (70 m).
-- Offen gelassen (kein Link, kein „gibt es nicht“): The Xanthe Resort & Spa, Allsun Estrella & Coral de Mar, Kaktus Hotel Soma Bay,
-- Elztal-Hotel, Sport-Seminar-Center Radevormwald, Campeggio Arco, The Magnolia Hotel (bei Booking nicht gefunden); Anfi Emerald Club
-- (Booking-Eintrag in Tauro, 3,85 km von unseren Koordinaten); Villa Vista Mar (Booking-Treffer gleichen Namens liegt auf Lanzarote).
DO $$
DECLARE
  prog uuid := (SELECT id FROM partner_programs WHERE code = 'booking');
  r record;
BEGIN
  IF prog IS NULL THEN RETURN; END IF;
  FOR r IN SELECT e.id AS entity_id, v.url
             FROM (VALUES
               ('valamar-lacroma-dubrovnik-hotel-dubrovnik',         'https://www.booking.com/hotel/hr/valamar-lacroma-resort.de.html'),
               ('park-plaza-belvedere-medulin-medulin',              'https://www.booking.com/hotel/hr/belvedere.de.html'),
               ('poiano-resort-garda',                               'https://www.booking.com/hotel/it/hotelresidencepoiano.de.html'),
               ('x-bionic-sphere-samorin',                           'https://www.booking.com/hotel/sk/x-bionic.de.html'),
               ('iberostar-bahia-de-palma-mallorca',                 'https://www.booking.com/hotel/es/iberostar-bahia-palma.de.html'),
               ('zel-costa-brava-tossa-de-mar',                      'https://www.booking.com/hotel/es/zel-costa-brava.de.html'),
               ('sant-jordi-boutique-hotel-barcelona',               'https://www.booking.com/hotel/es/hotelsantjordi.de.html'),
               ('sporthotel-kogler-mittersill',                      'https://www.booking.com/hotel/at/sporthotel-kogler.de.html'),
               ('globales-janeiro-can-picafort',                     'https://www.booking.com/hotel/es/janeiro.de.html'),
               ('grupotel-playa-de-palma-suites-spa-playa-de-palma', 'https://www.booking.com/hotel/es/grupotelplayadepalma.de.html'),
               ('hotel-bcl-podium-alicante',                         'https://www.booking.com/hotel/es/bcl-podium-la-nucia.de.html'),
               ('taurus-park-playa-de-palma',                        'https://www.booking.com/hotel/es/grupoteltaurus.de.html'),
               ('tui-blue-grand-azur-marmaris',                      'https://www.booking.com/hotel/tr/resort-grand-azur.de.html'),
               ('aminess-maestral-kroatien',                         'https://www.booking.com/hotel/hr/maestral-novigrad.de.html'),
               ('costa-calero-lanzarote',                            'https://www.booking.com/hotel/es/costa-calero-puerto-calero-lanzarote.de.html'),
               ('hotel-hochschober-kaernten',                        'https://www.booking.com/hotel/at/hochschober.de.html'),
               ('oversum-vital-resort-winterberg',                   'https://www.booking.com/hotel/de/oversum-vitalresort-winterberg.de.html'),
               ('robinson-club-fleesensee-goehren-lebbin',           'https://www.booking.com/hotel/de/robinson-club-fleesensee.de.html'),
               ('thb-tropical-island-lanzarote',                     'https://www.booking.com/hotel/es/apartahotel-thb-tropical-island.de.html'),
               ('marc-aurel-spa-golf-resort-bad-goegging',           'https://www.booking.com/hotel/de/marc-aurel-spa-golf-resort.de.html'),
               ('arribas-sintra-hotel-sintra',                       'https://www.booking.com/hotel/pt/arribas.de.html'),
               ('globales-concord-can-picafort',                     'https://www.booking.com/hotel/es/concord.de.html'),
               ('js-cape-colom-felanitx',                            'https://www.booking.com/hotel/es/cape-colom.de.html'),
               ('melia-lloret-de-mar-lloret-de-mar',                 'https://www.booking.com/hotel/es/melia-lloret-del-mar.de.html'),
               ('cdshotels-terrasini-citta-del-mare-terrasini',      'https://www.booking.com/hotel/it/villaggio-citta-del-mare.de.html'),
               ('h10-costa-adeje-palace-costa-adeje',                'https://www.booking.com/hotel/es/h10dostaadejepalace.de.html'),
               ('wiesengrund-bad-hindelang',                         'https://www.booking.com/hotel/de/gasthof-im-wiesengrund.de.html'),
               ('bella-italia-sport-village-lignano-sabbiadoro',     'https://www.booking.com/hotel/it/bella-italia-amp-efa-village-srl.de.html'),
               ('jugendherberge-ratzeburg-ratzeburg',                'https://www.booking.com/hotel/de/jugendherberge-ratzeburg-am-see.de.html'),
               ('mr-les-rotes-denia',                                'https://www.booking.com/hotel/es/sercotel-les-rotes.de.html'),
               ('jugend-und-sporthotel-euroville-naumburg-saale',    'https://www.booking.com/hotel/de/ferien-und-freizeitpark-euro-ville.de.html'),
               ('alpensee-klopeiner-see',                            'https://www.booking.com/hotel/at/haus-alpensee.de.html'),
               ('dunas-villas-suites-resort-gran-canaria',           'https://www.booking.com/hotel/es/maspalomas-villas-by-dunas.de.html'),
               ('vitalclass-lanzarote-spa-wellness-resort-lanzarote','https://www.booking.com/hotel/es/vitalclass-lanzarote-spa-resort.de.html'),
               ('royal-imperial-belvedere-resort-chersonissos',      'https://www.booking.com/hotel/gr/imperial-belvedere.de.html'),
               ('tauern-spa-zell-am-see-kaprun-kaprun',              'https://www.booking.com/hotel/at/tauern-spa-zell-am-see-kaprun.de.html'),
               ('club-santa-rosa-lanzarote',                         'https://www.booking.com/hotel/es/apartamentos-santa-rosa-costa-teguise.de.html'),
               ('grande-hotel-de-luso-luso',                         'https://www.booking.com/hotel/pt/grandehoteldeluso.de.html'),
               ('alpinresort-sport-spa-saalbach',                    'https://www.booking.com/hotel/at/alpinresort-sport-spa.de.html'),
               ('oasis-papagayo-sport-family-resort-corralejo',      'https://www.booking.com/hotel/es/oasis-papagayo-corralejo-corralejo.de.html')
             ) AS v(slug, url)
             JOIN entities e ON e.slug = v.slug
            WHERE NOT EXISTS (SELECT 1 FROM entity_links l WHERE l.entity_id = e.id AND l.program_id = prog AND l.kind = 'booking')
  LOOP
    INSERT INTO entity_links (entity_id, program_id, kind, url) VALUES (r.entity_id, prog, 'booking', r.url);
    INSERT INTO admin_actions (entity_type, entity_id, action, diff)
    VALUES ('entity', r.entity_id, 'edit_partner_links',
            jsonb_build_object('program', 'booking', 'kind', 'booking', 'old', null, 'new', r.url,
                               'reason', 'Plätze 61–110: Booking-Hotelseite im Browser geprüft (Migration 138)'));
    DELETE FROM entity_link_absences WHERE entity_id = r.entity_id AND program_id = prog;
  END LOOP;
END $$;
