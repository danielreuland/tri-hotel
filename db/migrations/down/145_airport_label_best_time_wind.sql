-- Zurück vor Migration 145: alter Kriteriumsname, beste Reisezeit nur nach Temperatur
UPDATE criteria c SET label = 'Flughafen mit Radkoffer-Transfer'
FROM rankings r
WHERE r.id = c.ranking_id AND r.code = 'triathlon-hotel' AND c.code = 'log_airport' AND c.label = 'Fahrzeit zum Flughafen';

UPDATE rankings SET formula = formula #- '{best_time,limits}'
WHERE code = 'triathlon-hotel';
