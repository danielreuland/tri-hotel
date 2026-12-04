-- Portal für Aufgaben-Karten nachtragen, die vor Migration 139 erledigt wurden (04.12.2026).
-- Offene Karten setzt services/tasks.js beim Abgleich; erledigte Karten ohne Anlass erreicht der Abgleich nicht mehr.
-- Gleiche Regel wie tasks.resolvePortals: Ranking des Anlasses (aus source_key bzw. Anfrage/Meldung/Bewertung) →
-- Rankings des Objekts (ohne abgelehnte) → Site. Ranking → Domain mit seiner ranking_id, sonst Domain seiner Site
-- (ohne eigenes Ranking), sonst erste Domain. Ohne Treffer bleibt die Karte leer (übergreifend). Eigene Aufgaben bleiben unverändert.
WITH dom AS (
  SELECT domain, site_id, ranking_id, row_number() OVER (ORDER BY sort_order, domain) AS ord FROM funnel_domains
),
rdom AS (
  SELECT r.id AS ranking_id, COALESCE(
           (SELECT d.domain FROM dom d WHERE d.ranking_id = r.id ORDER BY d.ord LIMIT 1),
           (SELECT d.domain FROM dom d WHERE d.site_id = r.site_id AND d.ranking_id IS NULL ORDER BY d.ord LIMIT 1),
           (SELECT d.domain FROM dom d ORDER BY d.ord LIMIT 1)) AS domain
    FROM rankings r
),
t AS (
  SELECT id, source, split_part(source_key, ':', 1) AS kind, split_part(source_key, ':', 2) AS k1, split_part(source_key, ':', 3) AS k2, entity_id
    FROM admin_tasks
   WHERE status = 'done' AND cardinality(portals) = 0 AND source_key IS NOT NULL
),
-- Ranking je Karte, soweit der Anlass eins hat
tr AS (
  SELECT t.id, CASE
           WHEN t.kind IN ('review', 'recheck') AND t.k2 ~ '^[0-9a-f-]{36}$' THEN t.k2::uuid
           WHEN t.kind IN ('answers', 'reply', 'draft', 'failed') THEN (SELECT i.ranking_id FROM inquiries i WHERE i.id::text = t.k1)
           WHEN t.kind IN ('unconfirmed', 'stuck', 'basics') THEN (SELECT s.ranking_id FROM submissions s WHERE s.id::text = t.k1)
           WHEN t.kind = 'review-item' THEN (SELECT rv.ranking_id FROM reviews rv WHERE rv.id::text = t.k1)
         END AS ranking_id
    FROM t
),
-- Objekt je Karte (für Karten ohne Ranking)
te AS (
  SELECT t.id, COALESCE(t.entity_id,
           CASE WHEN t.kind IN ('images', 'partner-link') AND t.k1 ~ '^[0-9a-f-]{36}$' THEN t.k1::uuid END) AS entity_id
    FROM t
),
-- Site je Karte (Camp-Anfragen, Camp-Anbieter, Kontakt, Mail an Anbieter)
ts AS (
  SELECT t.id, CASE
           WHEN t.kind = 'lead' THEN (SELECT l.site_id FROM camp_leads l WHERE l.id::text = t.k1)
           WHEN t.kind IN ('camp-pitch', 'camp-call', 'camp-check') THEN (SELECT p.site_id FROM camp_providers p WHERE p.id::text = t.k1)
           WHEN t.kind = 'contact' THEN (SELECT c.site_id FROM contact_messages c WHERE c.id::text = t.k1)
           WHEN t.kind = 'mail' THEN (SELECT p.site_id FROM mail_messages m JOIN camp_providers p ON p.id = m.camp_provider_id WHERE m.id::text = t.k1)
         END AS site_id
    FROM t
),
res AS (
  SELECT t.id, COALESCE(
           (SELECT ARRAY[rd.domain] FROM tr JOIN rdom rd ON rd.ranking_id = tr.ranking_id WHERE tr.id = t.id AND rd.domain IS NOT NULL),
           (SELECT array_agg(x.domain ORDER BY x.ord) FROM (
              SELECT DISTINCT rd.domain, (SELECT d.ord FROM dom d WHERE d.domain = rd.domain) AS ord
                FROM te JOIN entity_rankings er ON er.entity_id = te.entity_id AND er.status <> 'rejected'
                JOIN rdom rd ON rd.ranking_id = er.ranking_id
               WHERE te.id = t.id AND rd.domain IS NOT NULL) x),
           (SELECT ARRAY[d.domain] FROM ts JOIN dom d ON d.site_id = ts.site_id WHERE ts.id = t.id ORDER BY d.ord LIMIT 1),
           '{}') AS portals
    FROM t
)
UPDATE admin_tasks a SET portals = res.portals FROM res WHERE a.id = res.id AND cardinality(res.portals) > 0;
