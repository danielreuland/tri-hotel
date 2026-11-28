-- Rückgängig zu 133_booking_nicht_gelistet.sql (von Hand: psql "$DATABASE_URL" -f db/migrations/down/133_booking_nicht_gelistet.sql)
BEGIN;
DELETE FROM entity_link_absences a USING partner_programs p, entities e
 WHERE p.id = a.program_id AND p.code = 'booking' AND e.id = a.entity_id
   AND e.slug IN ('club-la-santa-tinajo', 'geovillage-sport-wellness-resort-sardinien', 'les-stables-frankreich');
DELETE FROM schema_migrations WHERE name = '133_booking_nicht_gelistet.sql';
COMMIT;
