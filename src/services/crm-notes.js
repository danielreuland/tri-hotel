// CRM-Vermerke an den Hub (B-39): Mail-Antwort eines Betriebs (mail.received), Unzustellbar-Meldung zu einer unserer Mails
// (mail.bounced, mit Empfängeradresse) und versendete Erinnerung zur Faktenanfrage (inquiry.reminded).
// Läuft nach jedem Postfach-Abruf und nach den täglichen Erinnerungen. Gemeldet wird je Mail bzw. je Erinnerung genau einmal
// (mail_messages.hub_note_at, inquiries.reminder_reported_for); offene Altfälle werden dabei mit echtem Datum nachgeholt.
// Nichts davon enthält Betreff oder Mailtext. Neutralität: reine Meldung an den Hub, kein Einfluss auf Score oder Reihenfolge.
const db = require('../db');
const sites = require('./sites');
const rankings = require('./rankings');
const hubEvents = require('./hub-events');
const mailContacts = require('./mail-contacts');

const lower = (v) => String(v || '').trim().toLowerCase();
const domainOf = (email) => lower(email).split('@')[1] || '';

// Reine Entscheidung je Mail: null = melden, sonst Grund fürs Auslassen
function skipReason(m, { own }) {
  if (m.kind === 'auto_reply') return 'auto_reply';
  if (m.kind === 'bounce') {
    if (!m.recipient) return 'unmatched';
    if (!m.entity_id && !m.camp_provider_id) return 'unassigned';
    return null;
  }
  if (m.kind !== 'mail') return m.kind;
  if (m.status === 'ignored') return 'ignored';
  if (!m.entity_id && !m.camp_provider_id) return 'unassigned';
  if (own.has(domainOf(m.from_email))) return 'own';
  return null;
}

// Unzugeordnete echte Mails bleiben offen, bis sie zugeordnet oder ignoriert sind (wie bei den Ansprechpartnern)
const CANDIDATES = `
  SELECT m.id, m.from_email, m.kind, m.status, COALESCE(m.inquiry_id, l.inquiry_id) AS inquiry_id, m.received_at, l.recipient,
         COALESCE(m.entity_id, l.entity_id) AS entity_id, COALESCE(m.camp_provider_id, l.camp_provider_id) AS camp_provider_id,
         e.name AS entity_name, cp.name AS provider_name, r.site_id AS ranking_site_id, p.site_id AS persona_site_id
    FROM mail_messages m
    LEFT JOIN email_log l ON l.id = m.email_log_id
    LEFT JOIN entities e ON e.id = COALESCE(m.entity_id, l.entity_id)
    LEFT JOIN camp_providers cp ON cp.id = COALESCE(m.camp_provider_id, l.camp_provider_id)
    LEFT JOIN inquiries i ON i.id = COALESCE(m.inquiry_id, l.inquiry_id)
    LEFT JOIN rankings r ON r.id = i.ranking_id
    LEFT JOIN personas p ON p.id = m.persona_id
   WHERE m.hub_note_at IS NULL AND (m.entity_id IS NOT NULL OR m.camp_provider_id IS NOT NULL OR m.kind <> 'mail' OR m.status = 'ignored')
   ORDER BY m.received_at
   LIMIT $1`;

function buildMailEvent(m, site) {
  const subject = m.entity_id ? { id: m.entity_id, name: m.entity_name } : { kind: 'camp_provider', id: m.camp_provider_id, name: m.provider_name };
  const inquiry = m.inquiry_id ? { id: m.inquiry_id } : null;
  if (m.kind === 'bounce') return hubEvents.mailBounced({ inquiry, entity: subject, site, emails: [m.recipient], bouncedAt: m.received_at });
  return hubEvents.mailReceived({ inquiry, entity: subject, site, receivedAt: m.received_at });
}

async function reportMails({ limit = 200 } = {}) {
  const rows = await db.many(CANDIDATES, [limit]);
  const r = { received: 0, bounced: 0, skipped: 0 };
  if (!rows.length) return r;
  const own = await mailContacts.ownDomains();
  for (const m of rows) {
    let result = skipReason(m, { own });
    if (!result) {
      let event = null;
      try {
        event = buildMailEvent(m, await mailContacts.siteFor(m));
      } catch (err) {
        result = `error: ${err.message}`.slice(0, 200);
      }
      if (event) {
        // Speicherfehler: offen lassen, der nächste Abruf versucht es erneut
        if (!await hubEvents.emit(event)) continue;
        result = 'sent';
      }
    }
    await db.query('UPDATE mail_messages SET hub_note_at = now(), hub_note = $2 WHERE id = $1', [m.id, result]);
    if (result !== 'sent') r.skipped += 1;
    else if (m.kind === 'bounce') r.bounced += 1;
    else r.received += 1;
  }
  return r;
}

// Erinnerungen: jede versendete Erinnerung einmal; nach erneutem Versand einer Anfrage zählt die neue Erinnerung wieder
async function reportReminders({ limit = 200 } = {}) {
  const rows = await db.many(
    `SELECT i.id, i.language, i.reminder_sent_at, i.ranking_id, i.entity_id, e.name AS entity_name
       FROM inquiries i JOIN entities e ON e.id = i.entity_id
      WHERE i.reminder_sent_at IS NOT NULL AND i.reminder_reported_for IS DISTINCT FROM i.reminder_sent_at
      ORDER BY i.reminder_sent_at LIMIT $1`, [limit]);
  let sent = 0;
  for (const inq of rows) {
    const site = await sites.forRanking(await rankings.getRanking(inq.ranking_id));
    let event = null;
    try {
      event = hubEvents.inquiryReminded({ inquiry: inq, entity: { id: inq.entity_id, name: inq.entity_name }, site });
    } catch (err) {
      console.error('[crm-notes]', err.message);
    }
    if (event && !await hubEvents.emit(event)) continue;
    // Wert in der Datenbank übernehmen (JS-Datum hat nur Millisekunden, sonst bliebe die Erinnerung offen)
    await db.query('UPDATE inquiries SET reminder_reported_for = reminder_sent_at WHERE id = $1', [inq.id]);
    if (event) sent += 1;
  }
  return { reminded: sent };
}

async function report() {
  return { ...await reportMails(), ...await reportReminders() };
}

module.exports = { report, reportMails, reportReminders, skipReason, buildMailEvent };
