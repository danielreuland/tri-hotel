// CRM im Admin: Betriebe mit Betriebsart, Kontakte, Pipeline-Status, Vereinbarungen, Abmeldung und Datenschutz.
// Ersetzt die Kontaktverwaltung im Hub danielreuland.com. Stufen und nächste Schritte berechnet lib/crm-pipelines.js.
// Neutralität: Hier wird nichts an Fakten, Score oder Reihenfolge geschrieben. Protokoll: nur Feldnamen, keine Personendaten.
const db = require('../db');
const config = require('../config');
const pipelines = require('../lib/crm-pipelines');
const postal = require('../lib/postal-address');
const COUNTRY_CODES = new Set(require('../lib/countries').map(([code]) => code));
const { logAction } = require('../lib/audit');
const { slugify, sha256, normalizeUrl, isEmail } = require('../lib/util');
const { RETENTION } = require('./retention');

const LEGAL_BASIS = { art6_1f: 'berechtigtes Interesse', art6_1a: 'Einwilligung', art6_1b: 'Vertrag' };
const CONSENT = { none: 'keine', granted: 'erteilt', revoked: 'beendet' };
const SALUTATIONS = { herr: 'Herr', frau: 'Frau', neutral: 'neutral' };

const cleanEmail = (v) => String(v || '').trim().toLowerCase().slice(0, 254) || null;
const text = (v, max = 200) => String(v === undefined || v === null ? '' : v).trim().replace(/\s+/g, ' ').slice(0, max) || null;
const emailHash = (email) => sha256(cleanEmail(email) || '');
const fullName = (k) => [k.first_name, k.last_name].filter(Boolean).join(' ');
const todayBerlin = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });

// Datum aus einem Formular (JJJJ-MM-TT), nicht in der Zukunft
function pastDate(v, label = 'Datum') {
  const s = String(v || '').trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new Error(`${label}: Bitte ein gültiges Datum angeben.`);
  if (s > todayBerlin()) throw new Error(`${label}: Das Datum liegt in der Zukunft.`);
  if (s < '2020-01-01') throw new Error(`${label}: Das Datum liegt zu weit zurück.`);
  return s;
}
function required(v, message, max = 300) {
  const s = text(v, max);
  if (!s) throw new Error(message);
  return s;
}

// --- Betriebsarten ------------------------------------------------------------------------------------------------

const kinds = () => db.many(
  `SELECT k.*, (SELECT count(*)::int FROM crm_companies c WHERE c.kind_id = k.id) AS companies FROM crm_kinds k ORDER BY k.sort_order, lower(k.label)`);

async function addKind(label, adminId) {
  const l = required(label, 'Bitte einen Namen für die Betriebsart angeben.', 60);
  const slug = slugify(l);
  if (!slug) throw new Error('Der Name braucht mindestens einen Buchstaben.');
  const row = await db.one(`INSERT INTO crm_kinds (slug, label) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id`, [slug, l]);
  if (!row) throw new Error(`Die Betriebsart „${l}“ gibt es schon.`);
  await logAction(adminId, 'crm_kind', row.id, 'crm.kind_add', { label: l });
  return row.id;
}

async function removeKind(id, adminId) {
  const row = await db.one(
    `DELETE FROM crm_kinds k WHERE k.id = $1 AND k.source IS NULL AND NOT EXISTS (SELECT 1 FROM crm_companies c WHERE c.kind_id = k.id) RETURNING label`, [id]);
  if (!row) throw new Error('Diese Betriebsart wird noch verwendet und kann nicht entfernt werden.');
  await logAction(adminId, 'crm_kind', id, 'crm.kind_remove', { label: row.label });
}

// --- Betriebe mit Pipeline-Status -----------------------------------------------------------------------------------

// Alle Angaben, aus denen lib/crm-pipelines.js die Stufe berechnet. $1 = Betrieb oder NULL für alle.
const FACTS = `
  SELECT c.id, c.name, c.city, c.country, c.website, c.next_step, c.entity_id, c.camp_provider_id, c.kind_id, c.created_at,
         c.street, c.postal_code, c.postal_city, c.address_source, c.address_checked_at,
         k.slug AS kind_slug, k.label AS kind_label, k.source,
         COALESCE(e.contact_email, p.contact_email, p.lead_email) AS email,
         COALESCE(e.inquiry_opt_out_at, c.opted_out_at) AS opted_out_at, COALESCE(e.inquiry_opt_out_note, c.opted_out_note) AS opted_out_note,
         CASE WHEN c.entity_id IS NOT NULL THEN EXISTS (SELECT 1 FROM entity_rankings r WHERE r.entity_id = c.entity_id AND r.status = 'live')
              WHEN c.camp_provider_id IS NOT NULL THEN p.status = 'active' ELSE k.source IS NULL END AS live,
         (SELECT row_to_json(a) FROM (SELECT id, model, agreed_on, proof, review_on FROM crm_agreements WHERE company_id = c.id AND ended_on IS NULL) a) AS agreement,
         COALESCE((SELECT json_agg(json_build_object('id', x.id, 'name', concat_ws(' ', x.first_name, x.last_name), 'primary', x.is_primary)
                     ORDER BY x.is_primary DESC, lower(x.last_name)) FROM crm_contacts x WHERE x.company_id = c.id), '[]') AS contacts,
         EXISTS (SELECT 1 FROM crm_contacts x WHERE x.company_id = c.id AND x.status = 'active' AND x.email_consent = 'granted' AND x.email IS NOT NULL
                    AND NOT EXISTS (SELECT 1 FROM crm_suppressions s WHERE s.email_hash = encode(sha256(convert_to(lower(x.email), 'UTF8')), 'hex'))) AS consent,
         m.*, ent.*, camp.*
    FROM crm_companies c
    JOIN crm_kinds k ON k.id = c.kind_id
    LEFT JOIN entities e ON e.id = c.entity_id
    LEFT JOIN camp_providers p ON p.id = c.camp_provider_id
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE mm.kind = 'mail' AND mm.status = 'new')::int AS mail_new,
             bool_or(mm.kind = 'mail' AND mm.status <> 'ignored') AS mail_replied,
             max(mm.received_at) FILTER (WHERE mm.kind = 'mail' AND mm.status <> 'ignored') AS replied_at
        FROM mail_messages mm WHERE mm.entity_id = c.entity_id OR mm.camp_provider_id = c.camp_provider_id) m ON true
    LEFT JOIN LATERAL (
      SELECT (SELECT count(*)::int FROM entity_facts f WHERE f.entity_id = e.id AND f.trust_level = 1) AS confirmed,
             (SELECT count(*)::int FROM entity_images i WHERE i.entity_id = e.id AND i.source = 'owner_release' AND i.approved_at IS NOT NULL
                 AND (i.valid_until IS NULL OR i.valid_until >= current_date)) AS photos,
             (SELECT count(*)::int FROM entity_images i WHERE i.entity_id = e.id AND i.source = 'owner_release' AND i.approved_at IS NULL) AS photos_pending,
             (SELECT count(*)::int FROM inquiry_answers a JOIN inquiries q ON q.id = a.inquiry_id WHERE q.entity_id = e.id AND a.status = 'pending')
               + (SELECT count(*)::int FROM inquiry_feature_answers a JOIN inquiries q ON q.id = a.inquiry_id WHERE q.entity_id = e.id AND a.status = 'pending') AS pending_answers,
             EXISTS (SELECT 1 FROM inquiries q WHERE q.entity_id = e.id AND q.status = 'answered') AS answered,
             EXISTS (SELECT 1 FROM inquiries q WHERE q.entity_id = e.id AND q.status = 'draft') AS draft,
             EXISTS (SELECT 1 FROM inquiries q WHERE q.entity_id = e.id AND q.status = 'failed') AS failed,
             EXISTS (SELECT 1 FROM inquiries q WHERE q.entity_id = e.id AND q.status IN ('sent', 'queued') AND q.ask_photos) AS running_photos,
             (SELECT row_to_json(r) FROM (SELECT q.expires_at, q.sent_at FROM inquiries q WHERE q.entity_id = e.id AND q.status IN ('sent', 'queued') ORDER BY q.expires_at DESC NULLS LAST LIMIT 1) r) AS running,
             (SELECT count(*)::int FROM inquiries q WHERE q.entity_id = e.id AND q.status = 'expired') AS expired_count,
             (SELECT row_to_json(r) FROM (
                SELECT q.expires_at, EXISTS (SELECT 1 FROM mail_messages b LEFT JOIN email_log l ON l.id = b.email_log_id
                          WHERE b.kind = 'bounce' AND COALESCE(b.inquiry_id, l.inquiry_id) = q.id) AS bounced
                  FROM inquiries q WHERE q.entity_id = e.id AND q.status = 'expired' ORDER BY q.expires_at DESC NULLS LAST LIMIT 1) r) AS expired,
             EXISTS (SELECT 1 FROM mail_messages b LEFT JOIN email_log l ON l.id = b.email_log_id LEFT JOIN inquiries q ON q.id = COALESCE(b.inquiry_id, l.inquiry_id)
                      WHERE b.kind = 'bounce' AND COALESCE(b.entity_id, l.entity_id) = e.id
                        AND lower(COALESCE(l.recipient, q.recipient, e.contact_email)) = lower(e.contact_email)) AS bounced,
             (SELECT s.id FROM submissions s WHERE s.entity_id = e.id ORDER BY s.created_at DESC LIMIT 1) AS submission_id
       WHERE e.id IS NOT NULL) ent ON true
    LEFT JOIN LATERAL (
      SELECT p.lead_active,
             (SELECT count(*)::int FROM camp_leads l WHERE l.provider_id = p.id AND l.status = 'forwarded') AS leads,
             (SELECT to_char(max(v.occurred_on), 'YYYY-MM-DD') FROM crm_events v WHERE v.company_id = c.id AND v.type = 'contacted') AS contacted_on,
             (SELECT count(*)::int FROM crm_events v WHERE v.company_id = c.id AND v.type = 'contacted') AS contact_count,
             (SELECT to_char(max(v.occurred_on), 'YYYY-MM-DD') FROM crm_events v WHERE v.company_id = c.id AND v.type = 'confirmed') AS confirmed_on
       WHERE p.id IS NOT NULL) camp ON true
   WHERE ($1::uuid IS NULL OR c.id = $1)
   ORDER BY lower(c.name)`;

function withStage(r) {
  const f = {
    live: r.live, optedOut: Boolean(r.opted_out_at), agreement: r.agreement, hasEmail: Boolean(r.email), consent: r.consent,
    mailNew: r.mail_new, mailReplied: r.mail_replied, repliedAt: r.replied_at,
    confirmed: r.confirmed, photos: r.photos, photosPending: r.photos_pending, pendingAnswers: r.pending_answers, answered: r.answered,
    draft: r.draft, failed: r.failed, running: r.running, runningPhotos: r.running_photos, expired: r.expired, expiredCount: r.expired_count, bounced: r.bounced,
    leadActive: r.lead_active, leads: r.leads, contactedOn: r.contacted_on, contactCount: r.contact_count, confirmedOn: r.confirmed_on,
  };
  const result = pipelines.compute(r.source, f, { marketingReleased: config.crm.marketingReleased });
  const stage = result ? pipelines.stageOf(r.source, result.stage) : null;
  return { ...r, address: postal.check(r), stage, step: result ? result.step : null, open: (result && result.open) || [] };
}

const companies = async () => (await db.many(FACTS, [null])).map(withStage);
async function company(id) {
  const r = await db.one(FACTS, [id]);
  return r ? withStage(r) : null;
}

// Betrieb zu einem Objekt oder Camp-Anbieter
async function companyIdOf(refId) {
  const r = await db.one('SELECT id FROM crm_companies WHERE entity_id = $1 OR camp_provider_id = $1', [refId]);
  return r ? r.id : null;
}

const matches = (q, ...values) => !q || values.filter(Boolean).join(' ').toLowerCase().includes(q.toLowerCase());

// Liste „Betriebe“: veröffentlichte, von Hand angelegte und alle mit Kontakt; die Suche findet auch die übrigen
async function listCompanies({ kind = null, q = '', address = null } = {}) {
  const rows = (await companies()).filter((r) => r.live || r.contacts.length || r.agreement || q);
  const counts = {};
  for (const r of rows) counts[r.kind_id] = (counts[r.kind_id] || 0) + 1;
  const inKind = rows.filter((r) => (!kind || r.kind_slug === kind) && matches(q, r.name, r.city, r.country, r.postal_city, ...r.contacts.map((c) => c.name)));
  const addressCounts = Object.fromEntries(Object.keys(postal.STATES).map((s) => [s, inKind.filter((r) => r.address.state === s).length]));
  return { rows: inKind.filter((r) => !address || r.address.state === address), counts, total: rows.length, addressCounts };
}

// Pipeline einer Betriebsart: Stufen mit Anzahl, gewählte Stufe mit Schritten und Betrieben
async function pipeline(kind, { stage: key, step: stepLabel = null, q = '' } = {}) {
  const def = pipelines.PIPELINES[kind.source];
  const rows = (await companies()).filter((r) => r.kind_id === kind.id && r.stage);
  const stages = def.stages.map((s) => ({ ...s, count: rows.filter((r) => r.stage.key === s.key).length }));
  const current = stages.find((s) => s.key === key) || stages[0];
  const inStage = rows.filter((r) => r.stage.key === current.key);
  const steps = {};
  for (const r of inStage) steps[r.step.label] = (steps[r.step.label] || 0) + 1;
  const list = inStage.filter((r) => (!stepLabel || r.step.label === stepLabel) && matches(q, r.name, r.city, r.country))
    .sort((a, b) => (a.step.due ? +a.step.due : a.step.wait ? Infinity : 0) - (b.step.due ? +b.step.due : b.step.wait ? Infinity : 0) || a.name.localeCompare(b.name, 'de'));
  return {
    intro: def.intro, stages, current, rows: list, total: rows.length,
    steps: Object.entries(steps).map(([label, n]) => ({ label, count: n })).sort((a, b) => b.count - a.count),
  };
}

async function addCompany(body, adminId) {
  const name = required(body.name, 'Bitte einen Namen angeben.', 120);
  const kind = await db.one('SELECT id, source FROM crm_kinds WHERE id = $1', [body.kind_id || null]);
  if (!kind) throw new Error('Bitte eine Betriebsart wählen.');
  if (kind.source) throw new Error('Betriebe dieser Art legst du unter „Inhalte“ an, sie erscheinen hier automatisch.');
  if (await db.one('SELECT 1 AS x FROM crm_companies WHERE lower(name) = lower($1)', [name])) throw new Error(`„${name}“ gibt es schon.`);
  const website = text(body.website, 300);
  if (website && !normalizeUrl(website)) throw new Error('Die Website-Adresse ist ungültig.');
  const row = await db.one(
    `INSERT INTO crm_companies (kind_id, name, city, website, next_step, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [kind.id, name, text(body.city, 120), website ? normalizeUrl(website) : null, text(body.next_step, 200), adminId]);
  await logAction(adminId, 'crm_company', row.id, 'crm.company_add', { name });
  return row.id;
}

// Von Hand angelegte Betriebe: Stammdaten und nächster Schritt
async function updateCompany(id, body, adminId) {
  const c = await db.one('SELECT c.*, k.source FROM crm_companies c JOIN crm_kinds k ON k.id = c.kind_id WHERE c.id = $1', [id]);
  if (!c) throw new Error('Betrieb nicht gefunden.');
  if (c.source) throw new Error('Diese Daten kommen aus „Inhalte“ und werden dort geändert.');
  const name = required(body.name, 'Bitte einen Namen angeben.', 120);
  if (await db.one('SELECT 1 AS x FROM crm_companies WHERE lower(name) = lower($1) AND id <> $2', [name, id])) throw new Error(`„${name}“ gibt es schon.`);
  const kind = await db.one('SELECT id FROM crm_kinds WHERE id = $1 AND source IS NULL', [body.kind_id || null]);
  if (!kind) throw new Error('Bitte eine Betriebsart ohne Pipeline wählen.');
  const website = text(body.website, 300);
  if (website && !normalizeUrl(website)) throw new Error('Die Website-Adresse ist ungültig.');
  const next = { kind_id: kind.id, name, city: text(body.city, 120), website: website ? normalizeUrl(website) : null, next_step: text(body.next_step, 200) };
  const fields = Object.keys(next).filter((f) => (c[f] || null) !== next[f]);
  await db.query('UPDATE crm_companies SET kind_id = $2, name = $3, city = $4, website = $5, next_step = $6, updated_at = now() WHERE id = $1',
    [id, next.kind_id, next.name, next.city, next.website, next.next_step]);
  if (fields.length) await logAction(adminId, 'crm_company', id, 'crm.company_edit', { fields });
}

// Postanschrift: für jeden Betrieb im CRM. Von Hand gespeichert = geprüft, danach überschreibt sie kein Auslesen mehr.
// Objekte und Camp-Anbieter behalten Ort und Land aus „Inhalte“, nur für andere Betriebe wird das Land hier gesetzt.
async function saveAddress(id, body, adminId) {
  const c = await db.one('SELECT c.*, k.source FROM crm_companies c JOIN crm_kinds k ON k.id = c.kind_id WHERE c.id = $1', [id]);
  if (!c) throw new Error('Betrieb nicht gefunden.');
  const country = c.source === 'entity' ? c.country : text(body.country, 2);
  if (country && c.source !== 'entity' && !COUNTRY_CODES.has(country)) throw new Error('Bitte ein Land aus der Liste wählen.');
  const next = {
    street: text(body.street, 200), postal_code: text(body.postal_code, 20), postal_city: text(body.postal_city, 120),
    address_source: text(body.address_source, 500), country: country || null,
  };
  const { missing, state } = postal.check(next);
  if (state === 'missing') throw new Error('Bitte die Anschrift eintragen.');
  if (missing.length) throw new Error(`Für die Anschrift fehlt: ${missing.join(', ')}.`);
  if (!next.address_source) throw new Error('Bitte die Fundstelle angeben (z. B. Link zum Impressum oder „Telefonat 30.12.“).');
  const fields = Object.keys(next).filter((f) => (c[f] || null) !== next[f]);
  await db.query(
    `UPDATE crm_companies SET street = $2, postal_code = $3, postal_city = $4, address_source = $5, country = $6,
       address_checked_at = now(), address_checked_by = $7, updated_at = now() WHERE id = $1`,
    [id, next.street, next.postal_code, next.postal_city, next.address_source, next.country, adminId]);
  await logAction(adminId, 'crm_company', id, 'crm.address_check', { fields });
}

// --- Schritte, Vereinbarung, Abmeldung --------------------------------------------------------------------------------

const EVENT_LABELS = { contacted: 'Kontaktiert', confirmed: 'Profil bestätigt', note: 'Notiz', opt_out: 'Abmeldung eingetragen', opt_out_undo: 'Abmeldung aufgehoben' };

async function insertEvent(companyId, type, { on, note, adminId = null, contactId = null }, client = db) {
  await client.query('INSERT INTO crm_events (company_id, contact_id, type, occurred_on, note, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
    [companyId, contactId, type, on, note, adminId]);
}

async function addEvent(id, { type, date, note }, adminId) {
  const c = await company(id);
  if (!c) throw new Error('Betrieb nicht gefunden.');
  if (!['contacted', 'confirmed', 'note'].includes(type)) throw new Error('Unbekannter Eintrag.');
  if (type !== 'note' && c.source !== 'camp_provider') throw new Error('Diese Stufe ergibt sich hier aus den Daten.');
  const on = pastDate(date);
  await insertEvent(id, type, { on, note: required(note, type === 'note' ? 'Bitte eine Notiz eingeben.' : 'Bitte einen Nachweis angeben (z. B. „Telefonat mit Frau Muster“).', 1000), adminId });
  await logAction(adminId, 'crm_company', id, `crm.${type}`, { on });
}

async function addAgreement(id, { model, date, proof }, adminId) {
  const c = await company(id);
  if (!c) throw new Error('Betrieb nicht gefunden.');
  if (c.agreement) throw new Error('Es besteht bereits eine Vereinbarung. Beende sie zuerst.');
  const on = pastDate(date);
  const m = required(model, 'Bitte die Art der Vereinbarung wählen.', 100);
  const p = required(proof, 'Bitte einen Nachweis angeben (z. B. „E-Mail vom 22.12.“ oder „Vertrag“).');
  const reviewOn = pipelines.addMonths(`${on}T00:00:00Z`, pipelines.REVIEW_MONTHS).toISOString().slice(0, 10);
  await db.query('INSERT INTO crm_agreements (company_id, model, agreed_on, proof, review_on, created_by) VALUES ($1, $2, $3, $4, $5, $6)', [id, m, on, p, reviewOn, adminId]);
  await logAction(adminId, 'crm_company', id, 'crm.agreement_add', { model: m, on });
}

async function changeAgreement(id, { action, date, note }, adminId) {
  if (action === 'end') {
    const on = pastDate(date);
    const why = required(note, 'Bitte angeben, warum die Vereinbarung endet.');
    const r = await db.query('UPDATE crm_agreements SET ended_on = $2, end_note = $3 WHERE company_id = $1 AND ended_on IS NULL AND agreed_on <= $2', [id, on, why]);
    if (!r.rowCount) throw new Error('Keine laufende Vereinbarung gefunden, die an diesem Tag schon bestand.');
    await logAction(adminId, 'crm_company', id, 'crm.agreement_end', { on });
    return;
  }
  // Wiedervorlage erledigt: ab heute ein weiteres Jahr
  const next = pipelines.addMonths(`${todayBerlin()}T00:00:00Z`, pipelines.REVIEW_MONTHS).toISOString().slice(0, 10);
  const r = await db.query('UPDATE crm_agreements SET review_on = $2 WHERE company_id = $1 AND ended_on IS NULL', [id, next]);
  if (!r.rowCount) throw new Error('Keine laufende Vereinbarung gefunden.');
  await logAction(adminId, 'crm_company', id, 'crm.agreement_reviewed', { next });
}

async function suppress(emails, { reason, companyId = null }, client = db) {
  const hashes = [...new Set(emails.map(cleanEmail).filter((e) => e && isEmail(e)).map(emailHash))];
  if (!hashes.length) return 0;
  // Ein persönlicher Widerspruch bleibt bestehen, auch wenn der Betrieb seine Abmeldung später zurücknimmt
  await client.query(
    `INSERT INTO crm_suppressions (email_hash, reason, company_id) SELECT unnest($1::text[]), $2, $3
     ON CONFLICT (email_hash) DO UPDATE SET reason = CASE WHEN EXCLUDED.reason = 'objection' THEN 'objection' ELSE crm_suppressions.reason END`, [hashes, reason, companyId]);
  return hashes.length;
}

const isSuppressed = async (email) => Boolean(cleanEmail(email) && await db.one('SELECT 1 AS x FROM crm_suppressions WHERE email_hash = $1', [emailHash(email)]));

const END_CONSENT = `email_consent = CASE WHEN email_consent = 'granted' THEN 'revoked' ELSE email_consent END,
  email_consent_ended_at = CASE WHEN email_consent = 'granted' THEN $2::timestamptz ELSE email_consent_ended_at END,
  legal_basis = CASE WHEN legal_basis = 'art6_1a' THEN 'art6_1f' ELSE legal_basis END, updated_at = now()`;

// Abmeldung wirkt auf den ganzen Betrieb: alle Adressen gesperrt, alle Werbe-Einwilligungen beendet
async function blockCompany(companyId, emails, { at = new Date() } = {}, client = db) {
  const own = (await client.query('SELECT email FROM crm_contacts WHERE company_id = $1 AND email IS NOT NULL', [companyId])).rows.map((r) => r.email);
  await suppress([...emails, ...own], { reason: 'opt_out', companyId }, client);
  await client.query(`UPDATE crm_contacts SET ${END_CONSENT} WHERE company_id = $1`, [companyId, at]);
}

async function blockEntity(entityId, emails, opts) {
  const c = await db.one('SELECT id FROM crm_companies WHERE entity_id = $1', [entityId]);
  if (c) await db.tx((client) => blockCompany(c.id, emails, opts, client));
}

const unblock = (companyId, client = db) => client.query(`DELETE FROM crm_suppressions WHERE company_id = $1 AND reason = 'opt_out'`, [companyId]);
async function unblockEntity(entityId) {
  const c = await db.one('SELECT id FROM crm_companies WHERE entity_id = $1', [entityId]);
  if (c) await unblock(c.id);
}

async function optOut(id, { date, note }, adminId) {
  const c = await company(id);
  if (!c) throw new Error('Betrieb nicht gefunden.');
  if (c.opted_out_at) throw new Error('Für diesen Betrieb ist bereits eine Abmeldung eingetragen.');
  const on = pastDate(date);
  const proof = required(note, 'Bitte einen Nachweis angeben (z. B. „Bitte per Telefon am 22.12.“).');
  if (c.entity_id) {
    const er = await db.one(
      `SELECT r.ranking_id FROM entity_rankings r JOIN rankings k ON k.id = r.ranking_id WHERE r.entity_id = $1 ORDER BY (r.status = 'live') DESC, k.is_default DESC LIMIT 1`, [c.entity_id]);
    await require('./inquiries').adminOptOut(c.entity_id, { note: proof, rankingId: er ? er.ranking_id : null, at: on === todayBerlin() ? new Date() : new Date(`${on}T12:00:00Z`) }, adminId);
    return;
  }
  const p = c.camp_provider_id ? await db.one('SELECT contact_email, lead_email FROM camp_providers WHERE id = $1', [c.camp_provider_id]) : null;
  await db.tx(async (client) => {
    await client.query('UPDATE crm_companies SET opted_out_at = $2, opted_out_note = $3, updated_at = now() WHERE id = $1', [id, `${on}T12:00:00Z`, proof]);
    await blockCompany(id, p ? [p.contact_email, p.lead_email] : [], { at: `${on}T12:00:00Z` }, client);
    await insertEvent(id, 'opt_out', { on, note: proof, adminId }, client);
    await logAction(adminId, 'crm_company', id, 'crm.opt_out', { on }, client);
  });
}

async function undoOptOut(id, { note }, adminId) {
  const c = await company(id);
  if (!c || !c.opted_out_at) throw new Error('Für diesen Betrieb ist keine Abmeldung eingetragen.');
  const why = required(note, 'Bitte begründen, warum die Abmeldung aufgehoben wird.');
  if (c.entity_id) return require('./inquiries').undoOptOut(c.entity_id, { note: why }, adminId);
  return db.tx(async (client) => {
    await client.query('UPDATE crm_companies SET opted_out_at = NULL, opted_out_note = NULL, updated_at = now() WHERE id = $1', [id]);
    await unblock(id, client);
    await insertEvent(id, 'opt_out_undo', { on: todayBerlin(), note: why, adminId }, client);
    await logAction(adminId, 'crm_company', id, 'crm.opt_out_undo', {}, client);
  });
}

// --- Verlauf: aus Anfragen, Mails, Fakten, Bildern und Einwilligungen abgeleitet, dazu eigene Einträge ------------------------

const HISTORY = `
  SELECT * FROM (
    SELECT sent_at AS at, 'Anfrage gesendet' AS label, NULL::text AS note FROM inquiries WHERE entity_id = $2 AND sent_at IS NOT NULL
    UNION ALL SELECT reminder_sent_at, 'Erinnerung gesendet', NULL FROM inquiries WHERE entity_id = $2 AND reminder_sent_at IS NOT NULL
    UNION ALL SELECT answered_at, 'Antwortformular ausgefüllt', NULL FROM inquiries WHERE entity_id = $2 AND answered_at IS NOT NULL
    UNION ALL SELECT expires_at, 'Anfrage ohne Antwort abgelaufen', NULL FROM inquiries WHERE entity_id = $2 AND status = 'expired'
    UNION ALL SELECT received_at, CASE kind WHEN 'mail' THEN 'Mail erhalten' WHEN 'bounce' THEN 'Mail unzustellbar' ELSE 'Abwesenheitsnotiz' END, NULL
      FROM mail_messages WHERE (entity_id = $2 OR camp_provider_id = $3) AND status <> 'ignored'
    UNION ALL SELECT created_at, 'Mail geschrieben', NULL FROM email_log WHERE (entity_id = $2 OR camp_provider_id = $3) AND template = 'message' AND status = 'sent'
    UNION ALL SELECT max(checked_at), 'Bestätigte Angaben übernommen', count(*) || CASE WHEN count(*) = 1 THEN ' Angabe' ELSE ' Angaben' END FROM entity_facts WHERE entity_id = $2 AND trust_level = 1 GROUP BY checked_at::date
    UNION ALL SELECT max(approved_at), 'Fotos freigegeben', count(*) || CASE WHEN count(*) = 1 THEN ' Foto' ELSE ' Fotos' END FROM entity_images
      WHERE entity_id = $2 AND source = 'owner_release' AND approved_at IS NOT NULL GROUP BY approved_at::date
    UNION ALL SELECT granted_at, 'Einwilligung: Kontakt zu Kooperationen', NULL FROM consents WHERE entity_id = $2 AND type = 'partner_contact'
    UNION ALL SELECT withdrawn_at, 'Einwilligung zu Kooperationen beendet', NULL FROM consents WHERE entity_id = $2 AND type = 'partner_contact' AND withdrawn_at IS NOT NULL
    UNION ALL SELECT inquiry_opt_out_at, 'Von E-Mails abgemeldet', COALESCE(inquiry_opt_out_note, 'über den Abmeldelink') FROM entities WHERE id = $2 AND inquiry_opt_out_at IS NOT NULL
    UNION ALL SELECT forwarded_at, 'Camp-Anfrage weitergeleitet', NULL FROM camp_leads WHERE (provider_id = $3 OR (to_entity AND entity_id = $2)) AND forwarded_at IS NOT NULL
    UNION ALL SELECT agreed_on::timestamptz, 'Vereinbarung: ' || model, 'Nachweis: ' || proof FROM crm_agreements WHERE company_id = $1
    UNION ALL SELECT ended_on::timestamptz, 'Vereinbarung beendet', end_note FROM crm_agreements WHERE company_id = $1 AND ended_on IS NOT NULL
    UNION ALL SELECT occurred_on::timestamptz, type, note FROM crm_events WHERE company_id = $1
    UNION ALL SELECT created_at, 'Betrieb angelegt', NULL FROM crm_companies WHERE id = $1 AND entity_id IS NULL AND camp_provider_id IS NULL
  ) x WHERE at IS NOT NULL ORDER BY at DESC LIMIT 100`;

const history = async (c) => (await db.many(HISTORY, [c.id, c.entity_id, c.camp_provider_id])).map((h) => ({ ...h, label: EVENT_LABELS[h.label] || h.label }));

// --- Kontakte --------------------------------------------------------------------------------------------------------

// Löschprüfung: ausgeschieden seit 12 Monaten, oder 24 Monate ohne Bewegung und ohne laufende Vereinbarung
const CONTACT_SELECT = `
  SELECT k.*, c.name AS company_name, c.city AS company_city, c.country AS company_country, c.entity_id, kd.label AS kind_label,
         EXISTS (SELECT 1 FROM crm_suppressions s WHERE k.email IS NOT NULL AND s.email_hash = encode(sha256(convert_to(lower(k.email), 'UTF8')), 'hex')) AS suppressed,
         (CASE WHEN k.status = 'left' THEN COALESCE(k.left_at, k.updated_at::date) < current_date - make_interval(months => ${RETENTION.crmLeftMonths})
               ELSE NOT EXISTS (SELECT 1 FROM crm_agreements a WHERE a.company_id = c.id AND a.ended_on IS NULL)
                AND GREATEST(k.updated_at, k.email_consent_at,
                      (SELECT max(m.received_at) FROM mail_messages m WHERE lower(m.from_email) = lower(k.email)),
                      (SELECT max(q.answered_at) FROM inquiries q WHERE lower(q.reply_email) = lower(k.email) OR lower(q.recipient) = lower(k.email)))
                    < now() - make_interval(months => ${RETENTION.crmInactiveMonths}) END) AS review_due
    FROM crm_contacts k JOIN crm_companies c ON c.id = k.company_id JOIN crm_kinds kd ON kd.id = c.kind_id`;

const contactsOf = (companyId) => db.many(`${CONTACT_SELECT} WHERE k.company_id = $1 ORDER BY k.is_primary DESC, lower(k.last_name), lower(k.first_name)`, [companyId]);
const contact = (id) => db.one(`${CONTACT_SELECT} WHERE k.id = $1`, [id]);

const CONTACT_FILTERS = {
  alle: { label: 'Alle', test: () => true },
  werbung: { label: 'Werbung erlaubt', test: (k) => mayAdvertise(k) },
  gesperrt: { label: 'Gesperrt', test: (k) => k.suppressed },
  loeschen: { label: 'Löschen prüfen', test: (k) => k.review_due },
};
// Werbe-E-Mail nur mit ausdrücklicher Einwilligung und ohne Sperre (§ 7 UWG)
const mayAdvertise = (k) => k.status === 'active' && k.email_consent === 'granted' && Boolean(k.email) && !k.suppressed;

async function listContacts({ q = '', filter = 'alle' } = {}) {
  const all = await db.many(`${CONTACT_SELECT} ORDER BY lower(k.last_name), lower(k.first_name)`);
  const counts = Object.fromEntries(Object.entries(CONTACT_FILTERS).map(([key, f]) => [key, all.filter(f.test).length]));
  return { counts, rows: all.filter((k) => CONTACT_FILTERS[filter].test(k) && matches(q, fullName(k), k.email, k.position, k.company_name)) };
}

const CONTACT_FIELDS = ['salutation', 'first_name', 'last_name', 'position', 'email', 'phone', 'mobile', 'linkedin_url', 'language', 'notes', 'status', 'left_at'];

function contactInput(b) {
  const d = {
    salutation: SALUTATIONS[b.salutation] ? b.salutation : null, first_name: text(b.first_name, 100), last_name: required(b.last_name, 'Bitte einen Nachnamen angeben.', 100),
    position: text(b.position, 100), email: cleanEmail(b.email), phone: text(b.phone, 60), mobile: text(b.mobile, 60), linkedin_url: text(b.linkedin_url, 300),
    language: /^[a-z]{2}$/.test(String(b.language || '').trim().toLowerCase()) ? String(b.language).trim().toLowerCase() : null,
    notes: String(b.notes || '').trim().slice(0, 2000) || null, status: b.status === 'left' ? 'left' : 'active',
  };
  if (d.email && !isEmail(d.email)) throw new Error('Die E-Mail-Adresse ist ungültig.');
  if (d.linkedin_url) {
    d.linkedin_url = normalizeUrl(d.linkedin_url);
    if (!d.linkedin_url || !/(^|\.)linkedin\.com$/.test(new URL(d.linkedin_url).hostname)) throw new Error('Bitte eine LinkedIn-Adresse angeben.');
  }
  d.left_at = d.status === 'left' ? (b.left_at ? pastDate(b.left_at, 'Ausgeschieden am') : todayBerlin()) : null;
  return d;
}

async function emailTaken(email, exceptId = null) {
  if (!email) return;
  const k = await db.one(
    `SELECT k.first_name, k.last_name, c.name FROM crm_contacts k JOIN crm_companies c ON c.id = k.company_id WHERE lower(k.email) = $1 AND ($2::uuid IS NULL OR k.id <> $2)`, [email, exceptId]);
  if (k) throw new Error(`Diese E-Mail-Adresse gehört schon zu ${fullName(k)} (${k.name}).`);
}

// Neuer Kontakt; der erste eines Betriebs ist automatisch Hauptkontakt
async function insertContact(client, companyId, d, adminId = null) {
  const cols = [...CONTACT_FIELDS, 'source', 'legal_basis', 'informed_at', 'email_consent', 'email_consent_at', 'email_consent_proof', 'email_consent_ended_at', 'objection_at', 'bounced_at', 'hub_id', 'created_at']
    .filter((f) => d[f] !== undefined);
  await client.query('SELECT 1 FROM crm_companies WHERE id = $1 FOR UPDATE', [companyId]);
  const { rows } = await client.query(
    `INSERT INTO crm_contacts (company_id, created_by, is_primary, ${cols.join(', ')})
     SELECT $1, $2, NOT EXISTS (SELECT 1 FROM crm_contacts WHERE company_id = $1 AND is_primary), ${cols.map((_, i) => `$${i + 3}`).join(', ')} RETURNING id`,
    [companyId, adminId, ...cols.map((f) => d[f])]);
  return rows[0].id;
}

async function addContact(companyId, body, adminId) {
  const d = contactInput(body);
  await emailTaken(d.email);
  d.source = required(body.source, 'Bitte angeben, woher der Kontakt stammt (z. B. „Messegespräch“).');
  return db.tx(async (client) => {
    const id = await insertContact(client, companyId, d, adminId);
    await logAction(adminId, 'crm_contact', id, 'crm.contact_add', { company: companyId }, client);
    return id;
  });
}

async function updateContact(id, body, adminId) {
  const old = await contact(id);
  if (!old) throw new Error('Kontakt nicht gefunden.');
  const d = contactInput(body);
  await emailTaken(d.email, id);
  // Die Einwilligung gilt nur für die Adresse, zu der sie erteilt wurde
  if (old.email_consent === 'granted' && d.email !== old.email) throw new Error('Die Werbe-Einwilligung gilt nur für die bisherige Adresse. Beende sie zuerst oder lege die neue Adresse als eigenen Kontakt an.');
  const day = (v) => (v instanceof Date ? v.toLocaleDateString('sv-SE') : v || null);
  const fields = CONTACT_FIELDS.filter((f) => day(old[f]) !== day(d[f]));
  if (!fields.length) return;
  await db.query(
    `UPDATE crm_contacts SET ${CONTACT_FIELDS.map((f, i) => `${f} = $${i + 2}`).join(', ')}, updated_at = now(), bounced_at = CASE WHEN email IS DISTINCT FROM $${CONTACT_FIELDS.indexOf('email') + 2} THEN NULL ELSE bounced_at END
      WHERE id = $1`, [id, ...CONTACT_FIELDS.map((f) => d[f])]);
  await logAction(adminId, 'crm_contact', id, 'crm.contact_edit', { fields });
}

async function makePrimary(id, adminId) {
  await db.tx(async (client) => {
    const k = (await client.query('SELECT company_id FROM crm_contacts WHERE id = $1', [id])).rows[0];
    if (!k) throw new Error('Kontakt nicht gefunden.');
    await client.query('UPDATE crm_contacts SET is_primary = false WHERE company_id = $1 AND is_primary', [k.company_id]);
    await client.query('UPDATE crm_contacts SET is_primary = true, updated_at = now() WHERE id = $1', [id]);
    await logAction(adminId, 'crm_contact', id, 'crm.contact_primary', {}, client);
  });
}

// --- Datenschutz je Person ------------------------------------------------------------------------------------------------

async function grantConsent(id, { date, proof }, adminId) {
  const k = await contact(id);
  if (!k) throw new Error('Kontakt nicht gefunden.');
  if (!k.email) throw new Error('Ohne E-Mail-Adresse ist keine Einwilligung möglich.');
  if (k.suppressed) throw new Error('Diese Adresse ist gesperrt. Hebe zuerst die Abmeldung des Betriebs auf.');
  const on = pastDate(date);
  const p = required(proof, 'Bitte einen Nachweis angeben (Wortlaut und wie die Einwilligung erteilt wurde).', 2000);
  await db.query(
    `UPDATE crm_contacts SET email_consent = 'granted', email_consent_at = $2, email_consent_proof = $3, email_consent_ended_at = NULL, legal_basis = 'art6_1a', updated_at = now() WHERE id = $1`,
    [id, `${on}T12:00:00Z`, p]);
  await logAction(adminId, 'crm_contact', id, 'crm.consent_grant', { on });
}

// Einwilligung beenden; mit objection = Widerspruch: Adresse dauerhaft auf die Sperrliste
async function endConsent(id, { objection = false } = {}, adminId) {
  const k = await contact(id);
  if (!k) throw new Error('Kontakt nicht gefunden.');
  if (!objection && k.email_consent !== 'granted') throw new Error('Es liegt keine laufende Einwilligung vor.');
  await db.tx(async (client) => {
    await client.query(`UPDATE crm_contacts SET ${END_CONSENT}, objection_at = CASE WHEN $3 THEN now() ELSE objection_at END WHERE id = $1`, [id, new Date(), objection]);
    if (k.email) {
      await client.query(
        `UPDATE consents SET withdrawn_at = now(), withdrawn_by = $2, note = COALESCE(note || ' · ', '') || $3
          WHERE type = 'partner_contact' AND withdrawn_at IS NULL AND lower(contact_email) = lower($1)`, [k.email, adminId, objection ? 'Widerspruch (CRM)' : 'Widerruf (CRM)']);
      if (objection) await suppress([k.email], { reason: 'objection', companyId: k.company_id }, client);
    }
    await logAction(adminId, 'crm_contact', id, objection ? 'crm.objection' : 'crm.consent_end', {}, client);
  });
}

// Widerruf an der Einwilligung im Objekt (Admin → Einwilligungen): im CRM nachziehen
const endConsentByEmail = (email, at = new Date()) => db.query(`UPDATE crm_contacts SET ${END_CONSENT} WHERE lower(email) = lower($1)`, [cleanEmail(email), at]);

// Was außer dem Kontakt noch zu dieser Adresse gespeichert ist (eigene Löschfristen)
const related = (email) => db.one(
  `SELECT (SELECT count(*)::int FROM mail_messages WHERE lower(from_email) = lower($1)) AS mails,
          (SELECT count(*)::int FROM inquiries WHERE lower(reply_email) = lower($1) OR lower(recipient) = lower($1)) AS inquiries,
          (SELECT count(*)::int FROM consents WHERE lower(contact_email) = lower($1)) AS consents,
          (SELECT count(*)::int FROM email_log WHERE lower(recipient) = lower($1)) AS sent`, [email || '']);

// Auskunft nach Art. 15 DSGVO: alles, was zu dieser Person gespeichert ist
async function exportContact(id, adminId) {
  const k = await contact(id);
  if (!k) return null;
  const mail = k.email || '';
  const out = {
    erstellt_am: new Date().toISOString(),
    zweck: 'Ansprechpartner für das Profil des Betriebs; Informationen zu Kooperationen nur mit Einwilligung',
    kontakt: {
      ...Object.fromEntries(CONTACT_FIELDS.map((f) => [f, k[f]])), hauptkontakt: k.is_primary, herkunft: k.source, rechtsgrundlage: LEGAL_BASIS[k.legal_basis], informiert_am: k.informed_at,
      werbung_per_email: CONSENT[k.email_consent], einwilligung_am: k.email_consent_at, einwilligung_nachweis: k.email_consent_proof, einwilligung_beendet_am: k.email_consent_ended_at,
      widerspruch_am: k.objection_at, unzustellbar_am: k.bounced_at, adresse_gesperrt: k.suppressed, angelegt_am: k.created_at, geaendert_am: k.updated_at,
    },
    betrieb: { name: k.company_name, art: k.kind_label, ort: k.company_city, land: k.company_country },
    notizen_zur_person: await db.many('SELECT type AS art, occurred_on AS datum, note AS text FROM crm_events WHERE contact_id = $1 ORDER BY occurred_on', [id]),
    einwilligungen: await db.many('SELECT type AS art, granted_at AS erteilt_am, withdrawn_at AS beendet_am, contact_name AS name, text AS wortlaut FROM consents WHERE lower(contact_email) = lower($1) ORDER BY granted_at', [mail]),
    antworten_auf_anfragen: await db.many('SELECT sent_at AS gesendet_am, answered_at AS beantwortet_am, reply_name AS name, reply_note AS nachricht FROM inquiries WHERE lower(reply_email) = lower($1) OR lower(recipient) = lower($1) ORDER BY created_at', [mail]),
    partneranfragen: await db.many('SELECT created_at AS am, name, company AS unternehmen, city AS ort, phone AS telefon, website, message AS nachricht FROM partner_inquiries WHERE lower(email) = lower($1) ORDER BY created_at', [mail]),
    erhaltene_mails: await db.many('SELECT received_at AS am, subject AS betreff, body_text AS text FROM mail_messages WHERE lower(from_email) = lower($1) ORDER BY received_at', [mail]),
    gesendete_mails: await db.many('SELECT created_at AS am, subject AS betreff, body_text AS text FROM email_log WHERE lower(recipient) = lower($1) ORDER BY created_at', [mail]),
  };
  await logAction(adminId, 'crm_contact', id, 'crm.export', {});
  return out;
}

// Löschen nach Art. 17: Kontakt entfernen; auf Wunsch bleibt nur der Hash der Adresse als Sperre
async function removeContact(id, { keepBlocked = false } = {}, adminId) {
  return db.tx(async (client) => {
    const k = (await client.query('SELECT company_id, email FROM crm_contacts WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!k) throw new Error('Kontakt nicht gefunden.');
    if (keepBlocked && k.email) await suppress([k.email], { reason: 'objection', companyId: k.company_id }, client);
    // Noch nicht verarbeitete oder zugestellte Ereignisse mit dieser Adresse würden den Kontakt sonst neu anlegen
    if (k.email) await client.query(`UPDATE hub_events SET payload = NULL, crm_at = COALESCE(crm_at, now()), status = CASE WHEN status = 'pending' THEN 'skipped' ELSE status END WHERE lower(payload->'data'->'person'->>'email') = lower($1)`, [k.email]);
    await client.query('DELETE FROM crm_contacts WHERE id = $1', [id]);
    await logAction(adminId, 'crm_contact', id, 'crm.contact_delete', { blocked: keepBlocked && Boolean(k.email) }, client);
    return k.company_id;
  });
}

module.exports = {
  saveAddress,
  LEGAL_BASIS, CONSENT, SALUTATIONS, CONTACT_FILTERS, EVENT_LABELS, emailHash, cleanEmail, fullName, todayBerlin, pastDate, contactInput, mayAdvertise,
  kinds, addKind, removeKind, companies, company, companyIdOf, listCompanies, pipeline, addCompany, updateCompany, history,
  addEvent, addAgreement, changeAgreement, suppress, isSuppressed, blockCompany, blockEntity, unblockEntity, optOut, undoOptOut,
  contactsOf, contact, listContacts, insertContact, addContact, updateContact, makePrimary,
  grantConsent, endConsent, endConsentByEmail, related, exportContact, removeContact,
};
