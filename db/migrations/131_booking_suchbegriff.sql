-- Booking.com: Beim Bereinigen (strip_params '*') den Suchbegriff ss behalten (B-92, 28.11.2026). Mit '{*}' wurde aus einer
-- Suchadresse die leere Suchseite (searchresults.de.html ohne ss) – Booking zeigt dann „Seite nicht gefunden“ (Testklick Daniel).
UPDATE partner_programs SET strip_params = '{*,!ss}', updated_at = now() WHERE code = 'booking' AND strip_params = '{*}';

-- Playitas: den von Daniel eingetragenen Suchlink wiederherstellen (bereinigt um chal_t und force_referer)
WITH l AS (
  SELECT l.id, l.entity_id, l.url FROM entity_links l
    JOIN partner_programs p ON p.id = l.program_id JOIN entities e ON e.id = l.entity_id
   WHERE p.code = 'booking' AND e.slug = 'playitas-hotel-las-playitas' AND l.kind = 'booking'
     AND l.url = 'https://www.booking.com/searchresults.de.html'
), log AS (
  INSERT INTO admin_actions (entity_type, entity_id, action, diff)
  SELECT 'entity', entity_id, 'edit_partner_links',
         jsonb_build_object('program', 'booking', 'kind', 'booking', 'old', url,
                            'new', 'https://www.booking.com/searchresults.de.html?ss=Playitas+Hotel+Las+Playitas',
                            'reason', 'Suchbegriff durch Migration 130 verloren – wiederhergestellt (Migration 131)')
    FROM l
)
UPDATE entity_links SET url = 'https://www.booking.com/searchresults.de.html?ss=Playitas+Hotel+Las+Playitas', updated_at = now()
 WHERE id IN (SELECT id FROM l);
