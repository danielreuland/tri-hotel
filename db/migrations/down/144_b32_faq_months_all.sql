-- Zurück zu Migration 115: Monatsfrage nur für die sechs ursprünglichen Regionen
UPDATE region_texts t SET faq_months = '{}'
FROM regions g
WHERE g.id = t.region_id AND t.faq_months = '{1,2,3}'
  AND g.slug NOT IN ('lanzarote', 'fuerteventura', 'gran-canaria', 'teneriffa', 'mallorca', 'zypern');
