// Partnerbereich „Für Partner“ (B-96): Inhalte und Preise je Site, Anfrageformular, Mails und Bearbeitung im Admin.
// Texte und Preise stehen nur in views/sites/<code>/partner.json; ohne diese Datei gibt es die Seite für die Site nicht.
// Neutralität: Score, Reihenfolge und Faktenprüfung lesen nichts von hier (test/partner-area.test.js).
const fs = require('fs');
const path = require('path');
const db = require('../db');
const mailer = require('./mailer');
const sites = require('./sites');
const camps = require('./camps');
const { isEmail, ipHash, normalizeUrl } = require('../lib/util');
const { logAction } = require('../lib/audit');

const SITES_DIR = path.join(__dirname, '..', 'views', 'sites');
const SOURCES = ['kopf', 'fuss', 'hotelseite', 'campprofil', 'meldung', 'mail'];
const STATUS = { neu: 'neu', beantwortet: 'beantwortet', erledigt: 'erledigt' };
// Längen wie die Felder im CRM (services/crm.js)
const LIMITS = { first_name: 100, last_name: 100, email: 200, phone: 60, company: 120, city: 120, website: 300, message: 2000 };
const SLUG_RE = /^[a-z0-9-]{1,120}$/;
// Name und Unternehmen stehen in der Eingangsmail an eine ungeprüfte Adresse: keine Links Dritter mitschicken
const URL_RE = /:\/\/|\bwww\./i;

const cache = new Map();
function contentFor(site) {
  if (!site || !/^[a-z0-9-]+$/.test(site.code)) return null;
  if (!cache.has(site.code)) {
    const file = path.join(SITES_DIR, site.code, 'partner.json');
    cache.set(site.code, fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);
  }
  return cache.get(site.code);
}

const groupBySlug = (content, slug) => content.groups.find((g) => g.slug === slug) || null;
const groupByKey = (content, key) => content.groups.find((g) => g.key === key) || null;
const sourceOf = (v) => (SOURCES.includes(v) ? v : 'direkt');
const offerOf = (content, key) => content.groups.flatMap((g) => g.offers).find((o) => o.key === key) || null;

// Herkunft: Hotel bzw. Camp-Anbieter, nur öffentlich sichtbare Einträge; alles andere wird verworfen
async function originOf({ site, ranking, group, hotel, anbieter }) {
  if (group.key === 'hotel' && ranking && SLUG_RE.test(String(hotel || ''))) {
    const e = await db.one(
      `SELECT e.id, e.slug, e.name, e.city FROM entities e JOIN entity_rankings er ON er.entity_id = e.id
        WHERE e.slug = $1 AND er.ranking_id = $2 AND er.status = 'live'`, [hotel, ranking.id]);
    if (e) return { kind: 'entity', id: e.id, slug: e.slug, company: e.name, city: e.city || '' };
  }
  if (group.key === 'camp' && SLUG_RE.test(String(anbieter || ''))) {
    const p = await camps.bySlug(site.id, anbieter, ranking ? ranking.id : null);
    if (p) return { kind: 'camp_provider', id: p.id, slug: p.slug, company: p.name, city: p.seat || '' };
  }
  return null;
}

const isPhone = (v) => /^[+\d\s()/.-]+$/.test(v) && v.replace(/\D/g, '').length >= 5;
// Vollständige Adresse oder null; ohne Punkt im Hostnamen ist es keine Website
function websiteOf(v) {
  const url = normalizeUrl(v);
  return url && /^[^.].*\.[^.]{2,}$/.test(new URL(url).hostname) ? url : null;
}

// Eingaben prüfen. Fehler je Feld; zu lange Texte werden gemeldet, nicht still gekürzt.
function validate(body, content) {
  const b = body || {};
  const line = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  const form = {
    first_name: line(b.first_name), last_name: line(b.last_name), email: line(b.email), phone: line(b.phone),
    company: line(b.company), city: line(b.city), website: line(b.website), group: String(b.group || ''),
    message: String(b.message || '').replace(/\r\n/g, '\n').trim(), offer: (offerOf(content, b.angebot) || {}).key || null, confirm: b.confirm === 'on',
  };
  const errors = {};
  const tooLong = (k) => `Bitte höchstens ${LIMITS[k].toLocaleString('de-DE')} Zeichen.`;
  const required = { first_name: 'Bitte geben Sie Ihren Vornamen an.', last_name: 'Bitte geben Sie Ihren Nachnamen an.', company: 'Bitte geben Sie Ihr Unternehmen an.', city: 'Bitte geben Sie den Ort an.' };
  for (const [k, message] of Object.entries(required)) {
    if (!form[k]) errors[k] = message;
    else if (form[k].length > LIMITS[k]) errors[k] = tooLong(k);
    else if (URL_RE.test(form[k])) errors[k] = 'Bitte ohne Internetadresse.';
  }
  if (!isEmail(form.email)) errors.email = 'Bitte geben Sie eine gültige E-Mail-Adresse an.';
  else if (form.email.length > LIMITS.email) errors.email = tooLong('email');
  if (form.phone.length > LIMITS.phone) errors.phone = tooLong('phone');
  else if (form.phone && !isPhone(form.phone)) errors.phone = 'Bitte geben Sie eine gültige Telefonnummer an.';
  if (form.website.length > LIMITS.website) errors.website = tooLong('website');
  else if (form.website && !websiteOf(form.website)) errors.website = 'Bitte geben Sie eine gültige Internetadresse an.';
  if (!groupByKey(content, form.group)) errors.group = 'Bitte wählen Sie Ihren Bereich aus.';
  if (form.message.length > LIMITS.message) errors.message = tooLong('message');
  if (!form.confirm) errors.confirm = 'Bitte bestätigen Sie, dass Sie als Unternehmer handeln.';
  return { form, errors };
}

async function create({ site, content, form, origin, source, ip }) {
  // Verknüpfung nur, wenn sie zur gewählten Gruppe passt
  const linked = origin && ((origin.kind === 'entity' && form.group === 'hotel') || (origin.kind === 'camp_provider' && form.group === 'camp')) ? origin : null;
  return db.one(
    `INSERT INTO partner_inquiries (site_id, group_key, offer, source, entity_id, camp_provider_id, name, email, company, message, confirm_text, confirm_version, ip_hash,
        first_name, last_name, phone, city, website)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING *`,
    [site.id, form.group, form.offer, sourceOf(source), linked && linked.kind === 'entity' ? linked.id : null, linked && linked.kind === 'camp_provider' ? linked.id : null,
      `${form.first_name} ${form.last_name}`, form.email, form.company, form.message || null, content.confirm.text, content.confirm.version, ipHash(ip),
      form.first_name, form.last_name, form.phone || null, form.city, websiteOf(form.website)]);
}

// Beide Mails versenden und das Ergebnis je Mail festhalten. Ein Ausfall ändert an der gespeicherten Anfrage nichts.
async function notify(row, site, { send = mailer.send } = {}) {
  const content = contentFor(site);
  const group = groupByKey(content, row.group_key);
  const offer = offerOf(content, row.offer);
  const data = {
    name: row.name, email: row.email, phone: row.phone, company: [row.company, row.city].filter(Boolean).join(', '), website: row.website, message: row.message, source: row.source,
    groupLabel: group ? group.option : row.group_key, offerLabel: offer ? offer.name : '', link: `${sites.urlFor(site)}/admin/partneranfragen/${row.id}`,
  };
  const attempt = async (column, args) => {
    let ok = false;
    try {
      ok = await send({ site, data, ...(await args()) });
    } catch (err) {
      console.error('[partneranfrage] Mail nicht versendet:', err.message);
    }
    await db.query(`UPDATE partner_inquiries SET ${column} = $2 WHERE id = $1`, [row.id, ok ? 'gesendet' : 'fehler']);
    return ok;
  };
  // Eingang kommt persönlich vom Gründer, Antworten landen in seinem Postfach
  const partner = await attempt('mail_partner', async () => ({ to: row.email, template: 'partner-received', persona: await sites.persona(site.id, 'founder') }));
  const admin = await attempt('mail_admin', async () => ({ to: content.notify, template: 'partner-notify', replyTo: row.email }));
  return { partner, admin };
}

// ---------- Admin ----------

const berlinDay = (d) => new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Berlin', weekday: 'short' }).format(d);
const isWorkday = (d) => !['Sat', 'Sun'].includes(berlinDay(d));

// Älter als zwei Werktage (Mo–Fr, ohne Feiertage) und noch neu
function overdue(row, now = new Date()) {
  if (row.status !== 'neu') return false;
  const day = 24 * 60 * 60 * 1000;
  let due = new Date(row.created_at);
  for (let left = 2; left > 0;) {
    due = new Date(due.getTime() + day);
    if (isWorkday(due)) left -= 1;
  }
  return now > due;
}

// Zugeordneter Betrieb im CRM: Objekt (auch über die laufende Meldung), Camp-Anbieter oder Betrieb ohne Profil
const SELECT = `SELECT i.*, s.code AS site_code, c.id AS company_id, c.name AS company_name, c.city AS company_city, c.country AS company_country, k.label AS company_kind,
         sub.status AS submission_status
    FROM partner_inquiries i JOIN sites s ON s.id = i.site_id
    LEFT JOIN submissions sub ON sub.id = i.submission_id
    LEFT JOIN crm_companies c ON c.id = i.crm_company_id OR c.entity_id = COALESCE(i.entity_id, sub.entity_id) OR c.camp_provider_id = i.camp_provider_id
    LEFT JOIN crm_kinds k ON k.id = c.kind_id`;

function decorate(r) {
  const content = contentFor({ code: r.site_code });
  const group = content && groupByKey(content, r.group_key);
  const offer = content && offerOf(content, r.offer);
  // „offen“ ist nur kurz nach dem Absenden normal; danach wurde der Versand unterbrochen
  const missing = (v) => v === 'fehler' || (v === 'offen' && Date.now() - new Date(r.created_at) > 10 * 60 * 1000);
  return {
    ...r, group_label: group ? group.option : r.group_key, offer_label: offer ? offer.name : r.offer, overdue: overdue(r),
    mail_missing: [missing(r.mail_partner) ? 'Eingangsbestätigung an den Partner' : null, missing(r.mail_admin) ? 'Benachrichtigung an dich' : null].filter(Boolean),
  };
}

async function list({ status = null, group = null } = {}) {
  return (await db.many(`${SELECT} WHERE ($1::text IS NULL OR i.status = $1) AND ($2::text IS NULL OR i.group_key = $2) ORDER BY (i.status = 'neu') DESC, i.created_at DESC LIMIT 300`,
    [status, group])).map(decorate);
}

async function get(id) {
  const r = await db.one(`${SELECT} WHERE i.id = $1`, [id]);
  return r ? decorate(r) : null;
}

async function setStatus(id, status, adminId) {
  if (!STATUS[status]) throw new Error('Unbekannter Status.');
  const old = await db.one('SELECT status FROM partner_inquiries WHERE id = $1', [id]);
  if (!old) return false;
  if (old.status === status) return true;
  await db.query(
    `UPDATE partner_inquiries SET status = $2, updated_at = now(), answered_at = CASE WHEN $2 = 'beantwortet' THEN now() WHEN $2 = 'neu' THEN NULL ELSE answered_at END,
            done_at = CASE WHEN $2 = 'erledigt' THEN now() ELSE NULL END WHERE id = $1`, [id, status]);
  await logAction(adminId, 'partner_inquiry', id, 'set_status', { from: old.status, to: status });
  return true;
}

module.exports = {
  SOURCES, STATUS, LIMITS, contentFor, groupBySlug, groupByKey, offerOf, sourceOf, originOf, validate, create, notify, overdue, list, get, setStatus,
};
