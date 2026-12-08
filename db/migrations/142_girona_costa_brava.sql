-- B-33: Region Girona → „Girona & Costa Brava“, Radius 40 → 45 km (Daniel, 08.12.2026).
-- Damit zählen Roses (Almadraba Park, 43 km) und Calella (Maresme, Austragungsort IRONMAN Barcelona, 2 Hotels, 43 km) dazu: 6 → 9 Hotels.
-- Slug bleibt 'girona' (Adresse, Vergleichsseiten, Ratgeber-Karte, page_seo hängen am Slug). Camp-Anbieter verweisen über den Namen
-- auf Regionen (camp_providers.regions) und werden mit umbenannt.
-- Rückgängig: db/migrations/down/142_girona_costa_brava.sql

UPDATE regions
   SET name = 'Girona & Costa Brava', name_in = 'in Girona und an der Costa Brava', radius_km = 45,
       intro = 'Girona ist ein Hotspot für Radprofis: abwechslungsreiche Straßen zwischen Pyrenäen-Vorland und Costa Brava, dazu die Küste von Roses bis Calella, wo der IRONMAN Barcelona startet.',
       updated_at = now()
 WHERE slug = 'girona' AND name = 'Girona';

UPDATE camp_providers SET regions = array_replace(regions, 'Girona', 'Girona & Costa Brava'), updated_at = now()
 WHERE 'Girona' = ANY(regions);

-- Titel unter 60 Zeichen (das Muster „Triathlon-Hotels {name}: Trainingslager im Vergleich“ ergäbe 66 bzw. 61 Zeichen);
-- bestehende Overrides bleiben unberührt. Änderbar unter Admin → Regionen → Title & H1.
INSERT INTO page_seo (ranking_id, page_type, slug, title)
SELECT r.id, 'region', v.slug, v.title
  FROM rankings r, (VALUES
    ('girona', 'Triathlon-Hotels Girona & Costa Brava: Trainingslager'),
    ('spanien-festland', 'Triathlon-Hotels Spanien Festland: Trainingslager-Vergleich')
  ) AS v(slug, title)
 WHERE r.code = 'triathlon-hotel'
ON CONFLICT (ranking_id, page_type, slug) DO UPDATE SET title = EXCLUDED.title, updated_at = now()
 WHERE page_seo.title IS NULL;
