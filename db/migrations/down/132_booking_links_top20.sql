-- Rückgängig zu 132_booking_links_top20.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/132_booking_links_top20.sql)
-- Entfernt nur Links, die noch genau so stehen wie von Migration 132 eingetragen.
BEGIN;
DELETE FROM entity_links l USING partner_programs p, admin_actions a
 WHERE p.id = l.program_id AND p.code = 'booking' AND a.entity_id = l.entity_id AND a.action = 'edit_partner_links'
   AND a.diff->>'reason' LIKE '%Migration 132%' AND a.diff->>'new' = l.url;
DELETE FROM schema_migrations WHERE name = '132_booking_links_top20.sql';
COMMIT;
