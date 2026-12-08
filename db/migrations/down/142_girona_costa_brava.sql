-- Rückgängig zu 142_girona_costa_brava.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/142_girona_costa_brava.sql)
BEGIN;
UPDATE regions
   SET name = 'Girona', name_in = 'in Girona', radius_km = 40,
       intro = 'Girona ist ein Hotspot für Radprofis: abwechslungsreiche Straßen zwischen Pyrenäen-Vorland und Costa Brava.',
       updated_at = now()
 WHERE slug = 'girona' AND name = 'Girona & Costa Brava';
UPDATE camp_providers SET regions = array_replace(regions, 'Girona & Costa Brava', 'Girona'), updated_at = now()
 WHERE 'Girona & Costa Brava' = ANY(regions);
DELETE FROM page_seo WHERE page_type = 'region' AND (slug, title) IN (('girona', 'Triathlon-Hotels Girona & Costa Brava: Trainingslager'),
  ('spanien-festland', 'Triathlon-Hotels Spanien Festland: Trainingslager-Vergleich')) AND h1 IS NULL AND description IS NULL;
DELETE FROM schema_migrations WHERE name = '142_girona_costa_brava.sql';
COMMIT;
