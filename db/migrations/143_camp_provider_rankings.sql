-- B-91: Camp-Anbieter gehören zu Rankings, nicht nur zur Site (Daniel, 09.12.2026). Auf tri-hotel.de stehen Triathlon- und
-- Fitness-Racing-Anbieter (Hybrid, HYROX-Format) in derselben Site; öffentlich zeigt jede Seite nur die Anbieter ihres Rankings.
-- Ein Anbieter kann in mehreren Rankings stehen. Neue Anbieter kommen automatisch ins Standard-Ranking ihrer Site (Trigger),
-- im Admin unter „Rankings“ änderbar.
-- Rückgängig: db/migrations/down/143_camp_provider_rankings.sql

CREATE TABLE camp_provider_rankings (
  provider_id uuid NOT NULL REFERENCES camp_providers(id) ON DELETE CASCADE,
  ranking_id  uuid NOT NULL REFERENCES rankings(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_id, ranking_id)
);
CREATE INDEX camp_provider_rankings_ranking_idx ON camp_provider_rankings (ranking_id);

-- Bestand: alle Anbieter ins Standard-Ranking ihrer Site …
INSERT INTO camp_provider_rankings (provider_id, ranking_id)
SELECT p.id, r.id FROM camp_providers p JOIN rankings r ON r.site_id = p.site_id AND r.is_default
ON CONFLICT DO NOTHING;

-- … außer den Hybrid-/Fitness-Racing-Anbietern (Entwürfe aus Migration 092): nur Fitness-Racing
DELETE FROM camp_provider_rankings cr
 USING camp_providers p, rankings r
 WHERE cr.provider_id = p.id AND cr.ranking_id = r.id AND r.is_default
   AND p.slug IN ('reiseathleten', 'blackbox-tenerife', 'titan-fitness-camp-algarve', 'uf-bootcamp-ultimate-fitness-holiday')
   AND EXISTS (SELECT 1 FROM rankings f WHERE f.site_id = p.site_id AND f.slug = 'fitness-racing-hotels');
INSERT INTO camp_provider_rankings (provider_id, ranking_id)
SELECT p.id, f.id FROM camp_providers p JOIN rankings f ON f.site_id = p.site_id AND f.slug = 'fitness-racing-hotels'
 WHERE p.slug IN ('reiseathleten', 'blackbox-tenerife', 'titan-fitness-camp-algarve', 'uf-bootcamp-ultimate-fitness-holiday')
ON CONFLICT DO NOTHING;

-- Neue Anbieter (Admin, Skripte, Formular „Für Anbieter“): Standard-Ranking der Site
CREATE OR REPLACE FUNCTION camp_provider_default_ranking() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO camp_provider_rankings (provider_id, ranking_id)
  SELECT NEW.id, r.id FROM rankings r WHERE r.site_id = NEW.site_id AND r.is_default
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END $$;

CREATE TRIGGER camp_provider_default_ranking AFTER INSERT ON camp_providers
  FOR EACH ROW EXECUTE FUNCTION camp_provider_default_ranking();
