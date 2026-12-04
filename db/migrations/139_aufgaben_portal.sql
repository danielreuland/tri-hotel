-- Aufgaben je Portal filtern (04.12.2026): admin_tasks.portals = Domains aus funnel_domains (z. B. tri-hotel.de,
-- fitnessracing-hotel.de), zu denen der Anlass gehört. services/tasks.js setzt sie bei jedem Abgleich aus Ranking,
-- Objekt (dessen Rankings) oder Site des Anlasses. Leer = übergreifend (z. B. nicht zugeordnete Mail, Tripadvisor-Kontingent).
-- Bestehende Karten bekommen die Portale beim nächsten Aufruf des Boards; bereits erledigte bleiben leer.
ALTER TABLE admin_tasks ADD COLUMN portals text[] NOT NULL DEFAULT '{}';
CREATE INDEX admin_tasks_portals_idx ON admin_tasks USING gin (portals);
