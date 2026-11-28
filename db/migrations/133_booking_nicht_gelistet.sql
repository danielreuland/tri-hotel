-- Booking.com: drei Top-20-Hotels ohne buchbare Booking-Seite (Prüfung 28.11.2026, Entscheidung Daniel): „gibt es nicht“
-- vermerken, damit keine Aufgabe „Partnerlink prüfen“ mehr danach fragt. Club La Santa und Geovillage: Booking-Hotelseite
-- leitet auf die Suche um; Les Stables: bei Booking nicht gefunden. Aufheben im Admin beim Objekt (Partnerlinks).
DO $$
DECLARE
  prog uuid := (SELECT id FROM partner_programs WHERE code = 'booking');
  slugs text[] := ARRAY['club-la-santa-tinajo', 'geovillage-sport-wellness-resort-sardinien', 'les-stables-frankreich'];
BEGIN
  IF prog IS NULL THEN RETURN; END IF;

  INSERT INTO admin_actions (entity_type, entity_id, action, diff)
  SELECT 'entity', e.id, 'edit_partner_links',
         jsonb_build_object('program', 'booking', 'kind', 'absent', 'old', null, 'new', true,
                            'reason', 'keine buchbare Booking-Seite (Prüfung 28.11.2026, Migration 133)')
    FROM entities e
   WHERE e.slug = ANY(slugs)
     AND NOT EXISTS (SELECT 1 FROM entity_links l WHERE l.entity_id = e.id AND l.program_id = prog AND l.kind = 'booking')
     AND NOT EXISTS (SELECT 1 FROM entity_link_absences a WHERE a.entity_id = e.id AND a.program_id = prog);

  INSERT INTO entity_link_absences (entity_id, program_id)
  SELECT e.id, prog FROM entities e
   WHERE e.slug = ANY(slugs)
     AND NOT EXISTS (SELECT 1 FROM entity_links l WHERE l.entity_id = e.id AND l.program_id = prog AND l.kind = 'booking')
  ON CONFLICT DO NOTHING;
END $$;
