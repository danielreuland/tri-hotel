-- CRM-Vermerke für Mail-Antworten, Erinnerungen und Unzustellbares (B-39, 28.11.2026): Ereignisse mail.received,
-- mail.bounced und inquiry.reminded an den Hub (services/crm-notes.js).
-- mail_messages.hub_note_at = geprüft; hub_note = Ergebnis ('sent' = Ereignis eingestellt, sonst Grund fürs Auslassen).
-- inquiries.reminder_reported_for = Zeitpunkt der zuletzt gemeldeten Erinnerung (gleich reminder_sent_at = gemeldet).
-- Bestehende Zeilen haben die Felder leer und werden beim nächsten Postfach-Abruf nachgemeldet (Altfälle, mit echtem Datum).
ALTER TABLE mail_messages ADD COLUMN hub_note_at timestamptz, ADD COLUMN hub_note text;
CREATE INDEX mail_messages_hub_note_open_idx ON mail_messages (received_at) WHERE hub_note_at IS NULL;
ALTER TABLE inquiries ADD COLUMN reminder_reported_for timestamptz;
