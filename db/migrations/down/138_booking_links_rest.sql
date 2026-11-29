-- Rückgängig zu 138_booking_links_rest.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/138_booking_links_rest.sql)
-- Entfernt nur Links, die noch genau so stehen wie von Migration 138 eingetragen.
BEGIN;
DELETE FROM entity_links l USING partner_programs p, admin_actions a
 WHERE p.id = l.program_id AND p.code = 'booking' AND a.entity_id = l.entity_id AND a.action = 'edit_partner_links'
   AND a.diff->>'reason' LIKE '%Migration 138%' AND a.diff->>'new' = l.url;
DELETE FROM schema_migrations WHERE name = '138_booking_links_rest.sql';
COMMIT;
