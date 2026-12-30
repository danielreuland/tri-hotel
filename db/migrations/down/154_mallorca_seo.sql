-- Rückgängig zu 154_mallorca_seo.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/154_mallorca_seo.sql)
-- Vorher den Code zurücknehmen. Entfernt nur Texte, die noch genau so stehen wie von 154 eingetragen; eigene Werte bleiben.
BEGIN;
UPDATE page_seo ps SET title = NULL, updated_at = now()
  FROM rankings r
 WHERE r.id = ps.ranking_id AND r.code = 'triathlon-hotel' AND ps.page_type = 'region' AND ps.slug = 'mallorca'
   AND ps.title = 'Triathlon Hotel Mallorca: Trainingshotels im Vergleich';
UPDATE page_seo ps SET description = NULL, updated_at = now()
  FROM rankings r
 WHERE r.id = ps.ranking_id AND r.code = 'triathlon-hotel' AND ps.page_type = 'region' AND ps.slug = 'mallorca'
   AND ps.description = 'Triathlon-Hotels auf Mallorca im Vergleich: 25-m-Becken, reservierte Sportlerbahnen, Radgarage und Freiwasser. Geprüft und nach TriScore sortiert.';
DELETE FROM page_seo ps USING rankings r
 WHERE r.id = ps.ranking_id AND r.code = 'triathlon-hotel' AND ps.page_type = 'region' AND ps.slug = 'mallorca'
   AND ps.title IS NULL AND ps.h1 IS NULL AND ps.description IS NULL;
ALTER TABLE area_topics DROP COLUMN noindex;
DELETE FROM schema_migrations WHERE name = '154_mallorca_seo.sql';
COMMIT;
