-- KI-Suche (/ki-suche): Rückgängig: db/migrations/down/148_ai_search.sql
-- Schalter, eigenes Monatsbudget und Grenze je Besucher liegen in app_settings (key 'ai_search'); ohne Eintrag ist die Suche aus.

-- Reisedaten in der Zieladresse, je Programm: date_params = Parameter mit Platzhaltern {checkin}, {checkout}, {adults}, {nights}.
-- Wirksam erst mit date_enabled (nach Erlaubnis des Programms, Nachweis in date_note).
ALTER TABLE partner_programs
  ADD COLUMN date_params  text,
  ADD COLUMN date_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN date_note    text,
  ADD CONSTRAINT partner_programs_date_check
    CHECK (NOT date_enabled OR (COALESCE(btrim(date_params), '') <> '' AND COALESCE(btrim(date_note), '') <> ''));

-- Am 23.12.2026 getestete Muster (docs/anfragen-live-preise.md), ausgeschaltet
UPDATE partner_programs SET date_params = 'chkin={checkin}&chkout={checkout}&rm1=a{adults}' WHERE code = 'expedia';
UPDATE partner_programs SET date_params = 'checkin={checkin}&checkout={checkout}&group_adults={adults}&no_rooms=1' WHERE code = 'booking';

-- Texte der Eingabeseite je Ranking (im Admin unter „Landingpage-Texte“ änderbar)
UPDATE rankings SET content = COALESCE(content, '{}'::jsonb) || jsonb_build_object('ai_search', jsonb_build_object(
    'label', 'Beschreib dein Trainingslager',
    'placeholder', 'Wohin, wann und was muss das Hotel haben?',
    'examples', jsonb_build_array(
      'Ich möchte auf die Kanaren oder nach Mallorca, das Hotel soll auf jeden Fall einen Pool haben, Reisezeit April.',
      'Im März nach Girona, Radgarage muss sein, Sauna wäre schön.',
      'Lanzarote im Februar, Rennrad leihen und Kraftraum im Haus.')))
 WHERE code = 'triathlon-hotel' AND NOT (COALESCE(content, '{}'::jsonb) ? 'ai_search');
