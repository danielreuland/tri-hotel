-- Seitenprüfung 18.12.2026:
-- 1. „Flughafen mit Radkoffer-Transfer“ versprach mehr, als der Wert belegt: Gemessen wird nur die Fahrzeit
--    (≤ 60 / ≤ 90 min / länger), ob der Transfer Radkoffer mitnimmt, prüfen wir nicht. Neuer Name ohne dieses Versprechen.
-- 2. Beste Reisezeit: Bisher zählte nur die Temperatur, dadurch galten auf Lanzarote auch Juli und August (19 Tage mit
--    Starkwind) als beste Reisezeit. Zusatzgrenze best_time.limits: höchstens 12 Starkwindtage im Monat. Sie gilt nur,
--    wo eine Messstation Wind liefert; ohne Wert bleibt es bei der Temperatur. Score und Reihenfolge ändern sich nicht.
UPDATE criteria c SET label = 'Fahrzeit zum Flughafen'
FROM rankings r
WHERE r.id = c.ranking_id AND r.code = 'triathlon-hotel' AND c.code = 'log_airport' AND c.label = 'Flughafen mit Radkoffer-Transfer';

UPDATE rankings
SET formula = jsonb_set(formula, '{best_time,limits}', '[{"metric": "windy_days", "max": 12}]'::jsonb)
WHERE code = 'triathlon-hotel' AND formula ? 'best_time' AND NOT (formula->'best_time' ? 'limits');

-- Eintrag im Verlauf der Methode (Trigger aus Migration 120 hat ihn in dieser Transaktion angelegt)
UPDATE catalog_changes cc SET public_text =
  'Kriterium „Flughafen mit Radkoffer-Transfer“ heißt jetzt „Fahrzeit zum Flughafen“ (gemessen wird nur die Fahrzeit). '
  || 'Beste Reisezeit: zusätzlich höchstens 12 Tage mit Starkwind im Monat. Punkte und Reihenfolge bleiben gleich.'
FROM rankings r
WHERE r.id = cc.ranking_id AND r.code = 'triathlon-hotel' AND cc.tx = txid_current();
