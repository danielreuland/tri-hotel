// Löschfristen (siehe Datenschutzerklärung). Läuft täglich; jede Regel ist eine einzelne Anweisung.
// Fristen hier ändern = Datenschutzerklärung anpassen (RETENTION wird dort angezeigt).
const db = require('../db');

const RETENTION = {
  ipHashDays: 30,             // IP-Hash aus Meldungen und Kontaktnachrichten (Missbrauchsschutz)
  submitterMonths: 6,         // E-Mail des Melders nach Abschluss der Meldung
  emailLogMonths: 12,         // Versandprotokoll
  contactMonths: 12,          // Kontaktnachrichten nach Erledigung
  inquiryMonths: 24,          // Name und Nachricht aus Betreiber-Antworten nach Abschluss der Anfrage
  consentYearsAfterEnd: 3,    // Einwilligungsnachweise nach Widerruf
  reviewEmailMonths: 6,       // E-Mail aus Bewertungen nach Freigabe/Ablehnung
  reviewUnconfirmedDays: 7,   // unbestätigte Bewertungen (mit Fotos) löschen
  heldReviewDays: 7,          // Bewertung zu einem Vorschlag, der abgelaufen ist (nicht bestätigt)
  leadUnconfirmedDays: 7,     // unbestätigte Camp-Anfragen löschen
  leadMonths: 12,
  partnerMonths: 12,          // Partneranfragen nach der letzten Änderung, außer der verknüpfte Betrieb hat eine laufende Vereinbarung
  crmInactiveMonths: 24,      // CRM-Kontakte ohne Bewegung und ohne Vereinbarung: Löschprüfung (Kontakte → „Löschen prüfen“)
  crmLeftMonths: 12,          // CRM-Kontakte, die den Betrieb verlassen haben: Löschprüfung
  taLockDays: 1,              // Tripadvisor-Fotos: gehashte IP je Besucher und Objekt (Sperre gegen Mehrfachabrufe)
  taCallMonths: 24,           // Tripadvisor: Protokoll der Abrufe (ohne Inhalte, ohne Besucherdaten)
  mailMonths: 24,             // eingegangene Mails im Postfach samt Anhängen (siehe services/mailbox.js)             // Kontaktdaten aus Camp-Anfragen nach Weitergabe/Ablehnung (Zählung für die Abrechnung bleibt)
};

async function run() {
  const r = {};
  const q = async (key, sql, params) => { r[key] = (await db.query(sql, params)).rowCount; };
  await q('ipHashes', `UPDATE submissions SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < now() - make_interval(days => $1)`, [RETENTION.ipHashDays]);
  await q('contactIpHashes', `UPDATE contact_messages SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < now() - make_interval(days => $1)`, [RETENTION.ipHashDays]);
  await q('submitters',
    `UPDATE submissions SET submitter_email = NULL, anonymized_at = now()
      WHERE submitter_email IS NOT NULL AND status IN ('live','rejected','expired','duplicate')
        AND updated_at < now() - make_interval(months => $1)`, [RETENTION.submitterMonths]);
  await q('emailLog', `DELETE FROM email_log WHERE created_at < now() - make_interval(months => $1)`, [RETENTION.emailLogMonths]);
  await q('contacts', `DELETE FROM contact_messages WHERE handled_at IS NOT NULL AND handled_at < now() - make_interval(months => $1)`, [RETENTION.contactMonths]);
  await q('inquiries',
    `UPDATE inquiries SET reply_name = NULL, reply_note = NULL, anonymized_at = now()
      WHERE anonymized_at IS NULL AND status IN ('answered','expired','closed','failed')
        AND updated_at < now() - make_interval(months => $1)`, [RETENTION.inquiryMonths]);
  await q('reviewEmails',
    `UPDATE reviews SET email = NULL, updated_at = now() WHERE email IS NOT NULL AND status IN ('published', 'rejected')
        AND updated_at < now() - make_interval(months => $1)`, [RETENTION.reviewEmailMonths]);
  await q('reviewIpHashes', `UPDATE reviews SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < now() - make_interval(days => $1)`, [RETENTION.ipHashDays]);
  // Unbestätigte Bewertungen samt Fotos entfernen (nicht die vom Admin freigeschalteten)
  const stale = await db.many(`SELECT id FROM reviews WHERE status = 'received' AND verified_by IS NULL AND created_at < now() - make_interval(days => $1)`, [RETENTION.reviewUnconfirmedDays]);
  for (const s of stale) await require('./reviews').remove(s.id, null);
  r.reviewsUnconfirmed = stale.length;
  // Bewertungen zu Vorschlägen, die nie bestätigt wurden (abgelehnte werden sofort gelöscht)
  const heldStale = await db.many(
    `SELECT r.id FROM reviews r JOIN submissions s ON s.id = r.submission_id
      WHERE r.status = 'held' AND s.status IN ('expired', 'rejected') AND s.updated_at < now() - make_interval(days => $1)`, [RETENTION.heldReviewDays]);
  for (const s of heldStale) await require('./reviews').remove(s.id, null);
  r.reviewsHeldExpired = heldStale.length;
  await q('leadsUnconfirmed', `DELETE FROM camp_leads WHERE status = 'received' AND verified_by IS NULL AND created_at < now() - make_interval(days => $1)`, [RETENTION.leadUnconfirmedDays]);
  await q('leadsAnonymized',
    `UPDATE camp_leads SET name = NULL, email = NULL, phone = NULL, message = NULL, period_note = NULL, ip_hash = NULL, anonymized_at = now()
      WHERE anonymized_at IS NULL AND status IN ('forwarded', 'rejected') AND updated_at < now() - make_interval(months => $1)`, [RETENTION.leadMonths]);
  // Sammelanfragen: unbestätigte löschen (Leads hängen daran), erledigte nach derselben Frist wie Einzelanfragen anonymisieren
  await q('requestsUnconfirmed', `DELETE FROM camp_requests WHERE status = 'received' AND created_at < now() - make_interval(days => $1)
      AND NOT EXISTS (SELECT 1 FROM camp_leads l WHERE l.request_id = camp_requests.id AND l.verified_by IS NOT NULL)`, [RETENTION.leadUnconfirmedDays]);
  await q('requestsAnonymized',
    `UPDATE camp_requests SET name = NULL, email = NULL, phone = NULL, message = NULL, period_note = NULL, club_name = NULL, contact_role = NULL,
       ip_hash = NULL, anonymized_at = now()
      WHERE anonymized_at IS NULL AND status IN ('forwarded', 'rejected') AND updated_at < now() - make_interval(months => $1)`, [RETENTION.leadMonths]);
  await q('requestIpHashes', `UPDATE camp_requests SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < now() - make_interval(days => $1)`, [RETENTION.ipHashDays]);
  await q('leadIpHashes', `UPDATE camp_leads SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < now() - make_interval(days => $1)`, [RETENTION.ipHashDays]);
  await q('partnerIpHashes', `UPDATE partner_inquiries SET ip_hash = NULL WHERE ip_hash IS NOT NULL AND created_at < now() - make_interval(days => $1)`, [RETENTION.ipHashDays]);
  await q('partnerInquiries',
    `DELETE FROM partner_inquiries i WHERE i.updated_at < now() - make_interval(months => $1)
        AND NOT EXISTS (SELECT 1 FROM crm_companies c JOIN crm_agreements a ON a.company_id = c.id AND a.ended_on IS NULL
                         WHERE c.id = i.crm_company_id OR c.camp_provider_id = i.camp_provider_id
                            OR c.entity_id = COALESCE(i.entity_id, (SELECT s.entity_id FROM submissions s WHERE s.id = i.submission_id)))`, [RETENTION.partnerMonths]);
  // Karten gelöschter Partneranfragen im Aufgaben-Board (nennen das Unternehmen)
  await q('partnerTasks', `DELETE FROM admin_tasks t WHERE t.source = 'partner_inquiry'
      AND NOT EXISTS (SELECT 1 FROM partner_inquiries i WHERE t.source_key = 'partner-inquiry:' || i.id)`);
  await q('taViewLocks', `DELETE FROM ta_view_locks WHERE created_at < now() - make_interval(days => $1)`, [RETENTION.taLockDays]);
  await q('taCalls', `DELETE FROM ta_calls WHERE created_at < now() - make_interval(months => $1)`, [RETENTION.taCallMonths]);
  r.mails = await require('./mailbox').purge();
  await q('consents', `DELETE FROM consents WHERE withdrawn_at IS NOT NULL AND withdrawn_at < now() - make_interval(years => $1)`, [RETENTION.consentYearsAfterEnd]);
  return r;
}

module.exports = { RETENTION, run };
