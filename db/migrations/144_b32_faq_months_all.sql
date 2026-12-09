-- B-32: Frage „Wie warm ist es … im Januar, Februar und März?“ auf allen Regionsseiten mit Redaktionstext.
-- Bisher nur Lanzarote, Fuerteventura, Gran Canaria, Teneriffa, Mallorca, Zypern (Migration 115). Die Antwort sind reine
-- Klimawerte (Open-Meteo, Regentage), sie passt auch für kühlere Regionen. Nur leere Felder, gesetzte Werte bleiben.
UPDATE region_texts t SET faq_months = '{1,2,3}'
FROM regions g
WHERE g.id = t.region_id AND g.status = 'active' AND t.body <> '' AND t.faq_months = '{}';
