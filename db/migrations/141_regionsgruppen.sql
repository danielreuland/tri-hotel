-- B-33: Zieldestinationen. Regionen können jetzt Gruppen sein (Daniel, 08.12.2026):
--   match_rule 'radius'   Mittelpunkt + Radius (wie bisher)
--   match_rule 'children' alle Hotels der Unterregionen (parent_id = diese Region), z. B. Kanaren = Lanzarote + Fuerteventura + Gran Canaria + Teneriffa
--   match_rule 'country'  alle Hotels des Landes ohne die Regionen in exclude_ids, z. B. Spanien Festland = ES ohne Mallorca und Kanaren
-- parent_id ordnet eine Region einer Gruppe zu (Brotkrumen, Block „Regionen“ auf der Gruppenseite). Bei Gruppen dienen lat/lng nur
-- als Kartenmitte; Klima, Wasser und Radrevier rechnet nur eine Kreis-Region, die Gruppenseite zeigt das Klima ihrer Hotels.
-- Zusätzlich: Region Toskana (4 Hotels im Ranking), Gardasee-Radius 35 → 37 km (Campeggio Arco lag mit 35,0 km knapp außerhalb).
-- Rückgängig: db/migrations/down/141_regionsgruppen.sql

ALTER TABLE regions
  ADD COLUMN parent_id   uuid REFERENCES regions(id) ON DELETE SET NULL,
  ADD COLUMN match_rule  text NOT NULL DEFAULT 'radius' CHECK (match_rule IN ('radius', 'children', 'country')),
  ADD COLUMN exclude_ids uuid[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT regions_parent_not_self CHECK (parent_id IS NULL OR parent_id <> id);

CREATE INDEX regions_parent_idx ON regions (parent_id);

-- Kanaren: Gruppe aus den vier Inseln
INSERT INTO regions (site_id, slug, name, name_in, country, lat, lng, radius_km, sort_order, match_rule, intro)
SELECT s.id, 'kanaren', 'Kanaren', 'auf den Kanaren', 'ES', 28.30, -15.60, 250, 15, 'children',
  'Die Kanaren sind das wichtigste Winterziel für Triathlon-Trainingslager: Von November bis April meist über 20 °C, Atlantik zum Freiwasserschwimmen und auf jeder Insel ein anderes Radrevier – windige Lavafelder auf Lanzarote, ruhige Weite auf Fuerteventura, lange Anstiege auf Gran Canaria und Teneriffa. Hier stehen alle geprüften Hotels der Inseln in einem Ranking.'
FROM sites s WHERE s.code = 'tri-hotel'
ON CONFLICT (site_id, slug) DO NOTHING;

UPDATE regions c SET parent_id = g.id, updated_at = now()
  FROM regions g
 WHERE g.site_id = c.site_id AND g.slug = 'kanaren'
   AND c.slug IN ('lanzarote', 'fuerteventura', 'gran-canaria', 'teneriffa');

-- Spanien Festland: ganz Spanien ohne Mallorca und Kanaren; Girona und Costa Blanca als Unterregionen
INSERT INTO regions (site_id, slug, name, name_in, country, lat, lng, radius_km, sort_order, match_rule, intro)
SELECT s.id, 'spanien-festland', 'Spanien Festland', 'auf dem spanischen Festland', 'ES', 40.40, -3.70, 500, 55, 'country',
  'Das spanische Festland bietet Trainingslager für jede Jahreszeit: Katalonien mit Girona und der Costa Brava für Radkilometer zwischen Pyrenäen-Vorland und Küste, die Costa Blanca mit mildem Winter und Bergen direkt hinter dem Strand, dazu Murcia und der grüne Norden. Anreise auch mit Auto oder Bahn möglich.'
FROM sites s WHERE s.code = 'tri-hotel'
ON CONFLICT (site_id, slug) DO NOTHING;

UPDATE regions f SET exclude_ids = ARRAY(
         SELECT x.id FROM regions x WHERE x.site_id = f.site_id AND x.slug IN ('mallorca', 'kanaren') ORDER BY x.slug),
       updated_at = now()
 WHERE f.slug = 'spanien-festland';

UPDATE regions c SET parent_id = g.id, updated_at = now()
  FROM regions g
 WHERE g.site_id = c.site_id AND g.slug = 'spanien-festland'
   AND c.slug IN ('girona', 'costa-blanca');

-- Toskana: Küste von Cecina bis Elba und das Val d'Orcia
INSERT INTO regions (site_id, slug, name, name_in, country, lat, lng, radius_km, sort_order, intro)
SELECT s.id, 'toskana', 'Toskana', 'in der Toskana', 'IT', 43.00, 10.95, 75, 85,
  'Die Toskana ist ab März ein Ziel für Trainingslager: hügelige Nebenstraßen mit wenig Verkehr, Weinberge und Zypressenalleen im Hinterland, Freiwasser an der etruskischen Küste und auf Elba. Wärmer als die Alpen, ruhiger als die Adria.'
FROM sites s WHERE s.code = 'tri-hotel'
ON CONFLICT (site_id, slug) DO NOTHING;

UPDATE regions SET radius_km = 37, updated_at = now() WHERE slug = 'gardasee' AND radius_km = 35;
