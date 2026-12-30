-- Mallorca-Seite nach der Search-Console-Auswertung vom 30.12.2026 (Auftrag Daniel): /region/mallorca fiel von Platz 17 auf 48.
-- Nur Texte und Indexierung: Score, Reihenfolge, URLs und Canonicals bleiben unverändert.
-- Rückgängig: db/migrations/down/154_mallorca_seo.sql

-- Themenseite von Hand aus Google nehmen, auch wenn sie genug Treffer hat; sie bleibt erreichbar und verlinkt
ALTER TABLE area_topics ADD COLUMN noindex boolean NOT NULL DEFAULT false;

-- Zeigt dieselben 21 Hotels wie /region/mallorca und konkurriert mit ihr; aufheben, sobald sie eine echte Auswahl zeigt
UPDATE area_topics t SET noindex = true
  FROM rankings r
 WHERE r.id = t.ranking_id AND r.code = 'triathlon-hotel' AND t.area_slug = 'mallorca' AND t.slug = 'hotels-mit-25-m-becken';

-- Title wie vom 13. bis 21.11. (Migration 115) und Meta-Beschreibung mit dem Suchbegriff; Werte aus dem Admin haben Vorrang
INSERT INTO page_seo (ranking_id, page_type, slug, title, description)
SELECT r.id, 'region', 'mallorca', 'Triathlon Hotel Mallorca: Trainingshotels im Vergleich',
       'Triathlon-Hotels auf Mallorca im Vergleich: 25-m-Becken, reservierte Sportlerbahnen, Radgarage und Freiwasser. Geprüft und nach TriScore sortiert.'
  FROM rankings r WHERE r.code = 'triathlon-hotel'
ON CONFLICT (ranking_id, page_type, slug) DO UPDATE
   SET title = COALESCE(page_seo.title, EXCLUDED.title),
       description = COALESCE(page_seo.description, EXCLUDED.description),
       updated_at = now();
