-- Titel nach Search-Console-Auswertung (Export 18.10.–26.11.2026, Auftrag Daniel 28.11.2026). Viele Seiten stehen bei
-- „triathlon hotel <Region>“ auf Platz 9–20 mit kaum Klicks; „TriScore“ sucht niemand, Region und „Triathlon-Hotel“ schon.
-- Nur Texte: Score, Reihenfolge, URLs und Canonicals bleiben unverändert. Je Seite im Admin weiter überschreibbar.

-- Muster des Triathlon-Rankings: Regionsseiten mit „Trainingslager“ statt „im TriScore-Vergleich“; Hotelseiten mit Region und
-- „Triathlon-Hotel“ – erste Fassung, die in 60 Zeichen passt, gewinnt (Ort/Region vor Score, „Triathlon-Hotel“ in jeder Fassung)
UPDATE rankings
   SET content = COALESCE(content, '{}'::jsonb) || jsonb_build_object(
         'area_title', 'Triathlon-Hotels {name}: Trainingslager im Vergleich',
         'entity_title', jsonb_build_array(
           '{name} {ort}: Triathlon-Hotel im {scorename}-Check',
           '{name} {ort}: Triathlon-Hotel im Check',
           '{name}: Triathlon-Hotel im {scorename}-Check',
           '{name}: Triathlon-Hotel im Check',
           '{name}: Triathlon-Hotel')),
       updated_at = now()
 WHERE code = 'triathlon-hotel';

-- Costa Blanca behält den bisherigen Titel (Platz 4,6, Klickrate 19 % – nicht anfassen)
INSERT INTO page_seo (ranking_id, page_type, slug, title)
SELECT r.id, 'region', 'costa-blanca', 'Triathlon-Hotels Costa Blanca im TriScore-Vergleich'
  FROM rankings r WHERE r.code = 'triathlon-hotel'
ON CONFLICT (ranking_id, page_type, slug) DO UPDATE SET title = EXCLUDED.title, updated_at = now()
 WHERE page_seo.title IS NULL;

-- Playitas: Platz 8,8 bei „triathlon hotel fuerteventura“, 78 Impressionen, 0 Klicks → Region und Becken in den Titel.
-- Monte Feliz: langer Name würde im Muster gekürzt („powered by…“).
UPDATE entity_rankings er
   SET seo_title = v.title
  FROM (VALUES
         ('playitas-hotel-las-playitas', 'Playitas Fuerteventura: Triathlon-Hotel mit 50-m-Becken'),
         ('sport-hotel-monte-feliz-powered-by-playitas-gran-canaria', 'Monte Feliz Gran Canaria: Triathlon-Hotel im Check')
       ) AS v(slug, title), entities e, rankings r
 WHERE e.slug = v.slug AND er.entity_id = e.id AND er.ranking_id = r.id AND r.code = 'triathlon-hotel'
   AND er.seo_title IS NULL;
