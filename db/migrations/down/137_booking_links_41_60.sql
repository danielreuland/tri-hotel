-- Rückgängig zu 137_booking_links_41_60.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/137_booking_links_41_60.sql)
-- Entfernt nur Links, die noch genau so stehen wie von Migration 137 eingetragen.
BEGIN;
DELETE FROM entity_links l USING partner_programs p, admin_actions a
 WHERE p.id = l.program_id AND p.code = 'booking' AND a.entity_id = l.entity_id AND a.action = 'edit_partner_links'
   AND a.diff->>'reason' LIKE '%Migration 137%' AND a.diff->>'new' = l.url;
DELETE FROM schema_migrations WHERE name = '137_booking_links_41_60.sql';
COMMIT;
