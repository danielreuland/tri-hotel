-- Region Tirol: Kreis verkleinert, damit nur noch Hotels in Tirol dazugehören (Daniel, 27.12.2026).
-- Bisher 47,30/11,60 mit 75 km: 8 Hotels, davon 3 in Südtirol, 1 in Bayern, 1 im Salzburger Land.
-- Neu 47,32/11,62 mit 45 km: Das hohe Salve (43 km), Stockresort (24 km), Alpenpark Seefeld (32 km).
-- Nächste Hotels außerhalb: Schwarzenstein/Südtirol (47 km), Das Bayrischzell (49 km) – bei neuen Hotels am Rand die Liste prüfen.
-- Klima (Lage Hopfgarten) und Radrevier bleiben gültig und werden nicht neu berechnet (data_computed_at unverändert).
-- Rückgängig: db/migrations/down/149_region_tirol_kreis.sql

UPDATE regions
   SET lat = 47.32, lng = 11.62, radius_km = 45, updated_at = now()
 WHERE slug = 'tirol' AND match_rule = 'radius'
   AND lat = 47.3 AND lng = 11.6 AND radius_km = 75;
