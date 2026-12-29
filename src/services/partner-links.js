// Partneranfrage im Admin einem Betrieb zuordnen, Betrieb daraus anlegen und den Ansprechpartner ins CRM übernehmen (B-96).
// Alles nur auf Klick; Score, Reihenfolge und Faktenprüfung lesen nichts davon. Protokoll ohne Personendaten.
const db = require('../db');
const crm = require('./crm');
const camps = require('./camps');
const area = require('./partner-area');
const submissions = require('./submissions');
const { normalizeUrl, websiteKey } = require('../lib/util');
const { logAction } = require('../lib/audit');

// Gemeinsame Adressen vieler Betriebe taugen nicht als Treffer
const SHARED_HOSTS = new Set(['facebook.com', 'instagram.com', 'linktr.ee', 'booking.com', 'gmail.com', 'googlemail.com', 'gmx.de', 'gmx.net', 'web.de', 't-online.de', 'outlook.com', 'hotmail.com', 'icloud.com', 'yahoo.com']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const hostOf = (v) => { const h = v ? websiteKey(v) : null; return h && !SHARED_HOSTS.has(h) ? h : null; };
const plain = (v) => String(v || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss')
  .replace(/\b(gmbh|ug|ag|kg|ohg|gbr|e ?v|s ?l|s ?a|ltd)\b\.?/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

// Treffer mit Begründung, bester zuerst. companies: { name, website, emails[] }
function rank(inquiry, companies) {
  const email = String(inquiry.email || '').toLowerCase();
  const mailHost = hostOf(email.split('@')[1]);
  const site = hostOf(inquiry.website);
  // Alte Anfragen tragen den Ort noch im Unternehmen („Hotel, Ort“)
  const name = plain(inquiry.city ? inquiry.company : String(inquiry.company || '').split(',')[0]);
  const hits = [];
  for (const c of companies) {
    const host = hostOf(c.website);
    const other = plain(c.name);
    const why = [];
    let points = 0;
    if ((c.emails || []).includes(email)) { points += 8; why.push('gleiche E-Mail-Adresse'); }
    if (host && host === site) { points += 4; why.push('gleiche Website'); }
    else if (host && host === mailHost) { points += 4; why.push('E-Mail-Adresse passt zur Website'); }
    if (name && name === other) { points += 3; why.push('gleicher Name'); }
    else if (name.length >= 5 && other.length >= 5 && (` ${other} `.includes(` ${name} `) || ` ${name} `.includes(` ${other} `))) { points += 1; why.push('ähnlicher Name'); }
    if (points) hits.push({ ...c, points, why: why.join(', ') });
  }
  return hits.sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'de')).slice(0, 5);
}

const COMPANIES = `SELECT c.id, c.name, c.city, c.country, c.website, k.label AS kind_label,
    ARRAY(SELECT lower(x.email) FROM crm_contacts x WHERE x.company_id = c.id AND x.email IS NOT NULL) AS emails
  FROM crm_companies c JOIN crm_kinds k ON k.id = c.kind_id`;

const suggestions = async (inquiry) => rank(inquiry, await db.many(COMPANIES));

async function search(q) {
  const term = String(q || '').trim().slice(0, 100);
  if (term.length < 2) return [];
  const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
  return db.many(`${COMPANIES} WHERE c.name ILIKE $1 OR c.city ILIKE $1 ORDER BY lower(c.name) LIMIT 20`, [like]);
}

async function load(id) {
  const i = await area.get(id);
  if (!i) throw new Error('Anfrage nicht gefunden.');
  return i;
}

const SET_LINK = `UPDATE partner_inquiries SET entity_id = $2, camp_provider_id = $3, crm_company_id = $4, submission_id = $5, linked_at = now(), updated_at = now() WHERE id = $1`;

async function link(id, companyId, adminId) {
  const i = await load(id);
  const c = UUID_RE.test(String(companyId || '')) ? await db.one('SELECT id, entity_id, camp_provider_id FROM crm_companies WHERE id = $1', [companyId]) : null;
  if (!c) throw new Error('Betrieb nicht gefunden.');
  await db.query(SET_LINK, [i.id, c.entity_id, c.camp_provider_id, c.entity_id || c.camp_provider_id ? null : c.id, null]);
  await logAction(adminId, 'partner_inquiry', i.id, 'partner_inquiry.link', { company: c.id });
}

async function unlink(id, adminId) {
  const i = await load(id);
  await db.query(
    `UPDATE partner_inquiries SET entity_id = NULL, camp_provider_id = NULL, crm_company_id = NULL, submission_id = NULL, linked_at = NULL, updated_at = now() WHERE id = $1`, [i.id]);
  await logAction(adminId, 'partner_inquiry', i.id, 'partner_inquiry.unlink', { company: i.company_id });
}

// Neuer Betrieb aus der Anfrage. art: 'camp' (Entwurf mit Prüfung), 'objekt' (Meldung im Standard-Ranking) oder eine Betriebsart des CRM
async function createCompany(id, body, adminId) {
  const i = await load(id);
  if (i.company_id || i.submission_id) throw new Error('Die Anfrage ist schon verknüpft. Löse die Verknüpfung zuerst.');
  const art = String(body.art || '');
  if (art === 'camp') {
    const r = await camps.createDraft(i.site_id, body, adminId);
    if (r.errors.length) throw new Error(r.errors.join(' '));
    await db.query(SET_LINK, [i.id, null, r.id, null, null]);
    await logAction(adminId, 'partner_inquiry', i.id, 'partner_inquiry.create_company', { camp_provider: r.id });
    return;
  }
  if (art === 'objekt') {
    const ranking = await db.one('SELECT * FROM rankings WHERE site_id = $1 ORDER BY is_default DESC, created_at LIMIT 1', [i.site_id]);
    const form = { name: String(body.name || '').trim().slice(0, 120), city: String(body.city || '').trim().slice(0, 120), country: String(body.country || '').toUpperCase(), website: normalizeUrl(body.website) };
    if (!ranking) throw new Error('Für diese Site gibt es kein Ranking.');
    if (!form.name || !form.city) throw new Error('Name und Ort sind Pflicht.');
    if (!/^[A-Z]{2}$/.test(form.country)) throw new Error('Bitte ein Land wählen.');
    if (!form.website) throw new Error('Gültige Website angeben.');
    const sub = await submissions.create(ranking, form, { adminId });
    await db.query(SET_LINK, [i.id, null, null, null, sub.id]);
    await logAction(adminId, 'partner_inquiry', i.id, 'partner_inquiry.create_company', { submission: sub.id });
    return;
  }
  const companyId = await crm.addCompany({ name: body.name, city: body.city, website: body.website, kind_id: UUID_RE.test(art) ? art : null }, adminId);
  await db.query(SET_LINK, [i.id, null, null, companyId, null]);
  await logAction(adminId, 'partner_inquiry', i.id, 'partner_inquiry.create_company', { company: companyId });
}

// Kontakt mit dieser Adresse oder der schon übernommene
async function contactOf(inquiry) {
  return db.one(
    `SELECT k.id, k.first_name, k.last_name, k.email, k.company_id, c.name AS company_name FROM crm_contacts k JOIN crm_companies c ON c.id = k.company_id
      WHERE k.id = $1 OR lower(k.email) = lower($2) ORDER BY (k.id = $1) DESC NULLS LAST LIMIT 1`, [inquiry.crm_contact_id, inquiry.email]);
}

async function takeContact(id, body, adminId) {
  const i = await load(id);
  if (!i.company_id) throw new Error('Bitte zuerst einen Betrieb verknüpfen.');
  const known = await contactOf(i);
  if (known) throw new Error(`Der Ansprechpartner steht schon im CRM (${known.company_name}).`);
  const day = new Date(i.created_at).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' });
  const contactId = await crm.addContact(i.company_id, { ...body, source: `Partneranfrage vom ${day}` }, adminId);
  await db.query('UPDATE partner_inquiries SET crm_contact_id = $2, updated_at = now() WHERE id = $1', [i.id, contactId]);
  await logAction(adminId, 'partner_inquiry', i.id, 'partner_inquiry.take_contact', { contact: contactId });
}

module.exports = { rank, suggestions, search, link, unlink, createCompany, contactOf, takeContact };
