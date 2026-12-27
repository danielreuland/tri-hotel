-- Neue Region Südtirol (Daniel, 27.12.2026), nach dem Muster der Toskana (Migration 141).
-- Mittelpunkt 46,73/11,40 mit 50 km: Quellenhof (15 km), Hohenwart (17 km), Prokulus (31 km), Jagdhof (43 km), Schwarzenstein (46 km);
-- Alpenroyal (33 km) kommt dazu, sobald es live ist. Nächstes Hotel außerhalb: Stockresort/Tirol (57 km).
-- Gehört zu 149_region_tirol_kreis.sql: Ohne die Änderung dort lägen drei der Hotels weiter auch in der Region Tirol.
-- Klima und Radrevier fehlen nach dem Einspielen: Admin → Regionen → Südtirol → Daten berechnen, sonst automatisch am 2. des Monats.
-- Rückgängig: db/migrations/down/150_region_suedtirol.sql

INSERT INTO regions (site_id, slug, name, name_in, country, lat, lng, radius_km, sort_order, intro)
SELECT s.id, 'suedtirol', 'Südtirol', 'in Südtirol', 'IT', 46.73, 11.40, 50, 115,
  'Südtirol ist ein Ziel für Trainingslager von Mai bis Oktober: lange Alpenpässe wie Stilfser Joch und Jaufenpass, dazu der Etschradweg durch den Vinschgau über Meran nach Bozen. Die hohen Pässe öffnen meist erst Ende Mai oder Anfang Juni. Rund um Meran liegen die Höchstwerte von Juni bis August im Schnitt bei 26 bis 28 °C. Im Winter ist es fürs Radtraining zu kalt.'
FROM sites s WHERE s.code = 'tri-hotel'
ON CONFLICT (site_id, slug) DO NOTHING;
