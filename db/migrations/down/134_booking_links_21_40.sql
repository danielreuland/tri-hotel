-- Rückgängig zu 134_booking_links_21_40.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/134_booking_links_21_40.sql)
-- Entfernt nur Links, die noch genau so stehen wie von Migration 134 eingetragen.
BEGIN;
DELETE FROM entity_links l USING partner_programs p, admin_actions a
 WHERE p.id = l.program_id AND p.code = 'booking' AND a.entity_id = l.entity_id AND a.action = 'edit_partner_links'
   AND a.diff->>'reason' LIKE '%Migration 134%' AND a.diff->>'new' = l.url;
DELETE FROM schema_migrations WHERE name = '134_booking_links_21_40.sql';
COMMIT;
