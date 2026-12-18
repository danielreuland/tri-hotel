-- Belege für von Hand gepflegte Leistungen (Admin „Leistungen“), wie bei Faktenwerten (Migration 108):
-- Fundstelle, Vermerk oder ausdrücklich „Einschätzung der Redaktion“. Altwerte bleiben ohne Kennzeichnung
-- (Admin zeigt „Beleg fehlt“, öffentlich steht „Einschätzung der Redaktion“).
ALTER TABLE entity_features ADD COLUMN editorial_assessment boolean NOT NULL DEFAULT false;
