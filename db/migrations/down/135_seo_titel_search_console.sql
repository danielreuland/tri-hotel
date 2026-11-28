-- Rückgängig zu 135_seo_titel_search_console.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/135_seo_titel_search_console.sql)
-- Stellt die Muster aus Migration 125 wieder her und entfernt nur Overrides, die noch genau so stehen wie von 135 eingetragen.
BEGIN;
UPDATE rankings
   SET content = COALESCE(content, '{}'::jsonb) || jsonb_build_object(
         'area_title', 'Triathlon-Hotels {name} im {score}-Vergleich',
         'entity_title', jsonb_build_array(
           '{name}: Training, Becken und {scorename}',
           '{name}: Training, Becken, {scorename}',
           '{name}: Training und {scorename}',
           '{name} im {scorename}-Check')),
       updated_at = now()
 WHERE code = 'triathlon-hotel';
DELETE FROM page_seo ps USING rankings r
 WHERE ps.ranking_id = r.id AND r.code = 'triathlon-hotel' AND ps.page_type = 'region' AND ps.slug = 'costa-blanca'
   AND ps.title = 'Triathlon-Hotels Costa Blanca im TriScore-Vergleich' AND ps.h1 IS NULL AND ps.description IS NULL;
UPDATE entity_rankings er SET seo_title = NULL
  FROM entities e, rankings r
 WHERE er.entity_id = e.id AND er.ranking_id = r.id AND r.code = 'triathlon-hotel'
   AND ((e.slug = 'playitas-hotel-las-playitas' AND er.seo_title = 'Playitas Fuerteventura: Triathlon-Hotel mit 50-m-Becken')
     OR (e.slug = 'sport-hotel-monte-feliz-powered-by-playitas-gran-canaria' AND er.seo_title = 'Monte Feliz Gran Canaria: Triathlon-Hotel im Check'));
DELETE FROM schema_migrations WHERE name = '135_seo_titel_search_console.sql';
COMMIT;
