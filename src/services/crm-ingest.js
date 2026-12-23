// Ereignisse aus Anfragen und Postfach → eigenes CRM: neuer Ansprechpartner, Einwilligung, unzustellbare Adresse.
// Aufgerufen von hub-events.emit() direkt nach dem Speichern; Fehlschläge holt hub-events.maintenance() nach (hub_events.crm_at leer).
const db = require('../db');
const crm = require('./crm');

const HANDLED = new Set(['contact.profile', 'contact.consent', 'mail.bounced']);

async function companyOf(client, subject) {
  const col = subject.kind === 'camp_provider' ? 'camp_provider_id' : 'entity_id';
  return (await client.query(`SELECT id, name FROM crm_companies WHERE ${col} = $1`, [subject.id])).rows[0] || null;
}

// Nachweis der Einwilligung in einem Satz: wie erteilt, Fassung und Wortlaut
function proofOf(c) {
  const day = (d) => new Date(d).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' });
  const how = c.doubleOptIn
    ? `Double-Opt-in, bestätigt am ${day(c.doubleOptIn.confirmedAt)}`
    : `Häkchen im Antwortformular über den persönlichen Link vom ${day(c.verification.linkSentAt)}`;
  return `${how}. Fassung ${c.textVersion}: „${c.text}“`;
}

// Kontakt zur Adresse finden oder anlegen. Vorhandene Angaben gewinnen immer, nur Lücken werden gefüllt.
async function upsertPerson(client, company, person, { source, informedAt }) {
  const email = crm.cleanEmail(person.email);
  const old = (await client.query('SELECT * FROM crm_contacts WHERE lower(email) = $1 FOR UPDATE', [email])).rows[0];
  const d = { salutation: person.salutation, first_name: person.firstName, position: person.position, phone: person.phone, language: person.language };
  if (old) {
    await client.query(
      `UPDATE crm_contacts SET salutation = COALESCE(salutation, $2), first_name = COALESCE(first_name, $3), position = COALESCE(position, $4), phone = COALESCE(phone, $5),
              language = COALESCE(language, $6), informed_at = COALESCE(informed_at, $7), bounced_at = NULL, updated_at = now() WHERE id = $1`,
      [old.id, ...Object.values(d).map((v) => v || null), informedAt]);
    return { ...old, isNew: false };
  }
  const id = await crm.insertContact(client, company.id, { ...d, last_name: person.lastName || company.name, email, source, informed_at: informedAt });
  return { id, email_consent: 'none', isNew: true };
}

const grant = (client, id, at, proof) => client.query(
  `UPDATE crm_contacts SET email_consent = 'granted', email_consent_at = $2, email_consent_proof = $3, email_consent_ended_at = NULL, legal_basis = 'art6_1a', updated_at = now()
    WHERE id = $1 AND email_consent <> 'granted'`, [id, at, proof]);

async function handle(client, ev) {
  const { data, subject } = ev;
  if (ev.type === 'mail.bounced') {
    await client.query('UPDATE crm_contacts SET bounced_at = $2 WHERE lower(email) = ANY($1::text[])', [data.emails.map(crm.cleanEmail), data.bouncedAt]);
    return;
  }
  const company = await companyOf(client, subject);
  if (!company) return;
  // Nach einem persönlichen Widerspruch legt nichts den Kontakt von selbst wieder an
  const hash = crm.emailHash(data.person.email);
  const objected = (await client.query(`SELECT 1 FROM crm_suppressions WHERE email_hash = $1 AND reason = 'objection'`, [hash])).rows.length > 0;
  if (objected) return;
  if (ev.type === 'contact.profile') {
    await upsertPerson(client, company, data.person, { source: data.inquiryId ? 'Antwort auf eine Anfrage' : 'Antwort per E-Mail', informedAt: ev.occurredAt });
    return;
  }
  // contact.consent
  const c = data.consent;
  const at = (c.doubleOptIn && c.doubleOptIn.confirmedAt) || c.givenAt;
  const k = await upsertPerson(client, company, data.person, { source: 'Einwilligung im Antwortformular', informedAt: at });
  // Älter als ein späterer Widerruf: Der Widerruf gilt
  if (k.email_consent_ended_at && new Date(k.email_consent_ended_at) >= new Date(at)) return;
  if (k.email_consent === 'granted') return;
  await grant(client, k.id, at, proofOf(c));
}

// Einwilligung, die der Admin am Objekt einträgt (Prüfansicht → Einwilligungen)
async function grantByAdmin({ entityId, email, person, proof }) {
  const at = new Date();
  await db.tx(async (client) => {
    const company = await companyOf(client, { kind: 'entity', id: entityId });
    if (!company) return;
    const k = await upsertPerson(client, company, { ...person, email }, { source: 'Einwilligung im Admin eingetragen', informedAt: null });
    await grant(client, k.id, at, proof);
  });
}

// Genau einmal je Ereignis: Verarbeitung und Merker in einer Transaktion
async function apply(ev) {
  await db.tx(async (client) => {
    const r = await client.query('UPDATE hub_events SET crm_at = now() WHERE id = $1 AND crm_at IS NULL', [ev.id]);
    if (r.rowCount) await handle(client, ev);
  });
}

// Liegengebliebene Ereignisse nachholen
async function retry() {
  let n = 0;
  for (const r of await db.many('SELECT payload FROM hub_events WHERE crm_at IS NULL AND payload IS NOT NULL ORDER BY created_at LIMIT 500')) {
    try {
      await apply(r.payload);
      n += 1;
    } catch (err) {
      console.error('[crm]', r.payload.type, err.message);
    }
  }
  return n;
}

module.exports = { HANDLED, handle, apply, retry, proofOf, grantByAdmin };
