// Einmaliger Import der Kontaktverwaltung aus dem Hub danielreuland.com ins CRM von tri-hotel.
//   HUB_DATABASE_URL=postgres://… node scripts/import-hub-crm.js            Probelauf: rechnet alles durch, speichert nichts
//   HUB_DATABASE_URL=postgres://… node scripts/import-hub-crm.js --apply    speichert
// Übernimmt Kontakte mit Einwilligung und Nachweis, Hinweisdatum, Widersprüche und die Sperrliste. Liest den Hub nur.
// Mehrfach ausführbar: Vorhandene Kontakte (gleiche E-Mail oder Hub-Kennung) werden ergänzt, nie überschrieben.
// Nicht übernommen: automatische Vermerke (der Verlauf ergibt sich in tri-hotel aus Anfragen und Mails).
// Die Ausgabe enthält nur Zahlen und Kennungen, keine Namen oder Adressen.
require('dotenv').config();
const { Client } = require('pg');
const db = require('../src/db');
const crm = require('../src/services/crm');

const lower = (v) => String(v || '').trim().toLowerCase() || null;

// Hub-Zeile → Kontakt in tri-hotel (rein, für Tests)
function mapContact(k) {
  const granted = Boolean(k.email_consent === 'granted' && k.email_consent_at && k.email_consent_proof);
  const revoked = k.email_consent === 'revoked' || (k.email_consent === 'granted' && !granted);
  const extra = [
    k.role_label && k.position ? `Rolle: ${k.role_label}` : null,
    k.department ? `Abteilung: ${k.department}` : null,
    k.title ? `Titel: ${k.title}` : null,
    k.phone_permission && k.phone_permission !== 'none'
      ? `Telefon (${k.phone_permission === 'granted' ? 'Einwilligung' : 'mutmaßliches Interesse'}): ${k.phone_permission_note || 'ohne Begründung'}` : null,
    (k.tags || []).length ? `Schlagworte: ${k.tags.join(', ')}` : null,
    k.notes,
  ].filter(Boolean);
  return {
    hub_id: k.id, salutation: k.salutation, first_name: k.first_name, last_name: k.last_name, position: k.position || k.role_label || null,
    email: lower(k.email), phone: k.phone, mobile: k.mobile, linkedin_url: k.linkedin_url,
    language: /^[a-z]{2}$/.test(k.language || '') ? k.language : null, notes: extra.join('\n') || null,
    status: k.status === 'left' ? 'left' : 'active', left_at: k.status === 'left' ? k.left_at : null,
    source: [k.source, k.source_detail].filter(Boolean).join(': ') || 'Hub danielreuland.com', informed_at: k.art14_informed_at,
    email_consent: granted ? 'granted' : revoked ? 'revoked' : 'none', email_consent_at: k.email_consent_at, email_consent_proof: k.email_consent_proof,
    email_consent_ended_at: revoked ? k.objection_at || k.updated_at : null,
    // Die Einwilligung ist die Rechtsgrundlage, auch wenn der Hub sie später mit „berechtigtes Interesse“ überschrieben hat
    legal_basis: granted ? 'art6_1a' : k.legal_basis === 'art6_1b' ? 'art6_1b' : 'art6_1f',
    objection_at: k.objection_at, created_at: k.created_at,
  };
}

// Vorhandenen Kontakt ergänzen: Lücken füllen; Einwilligung nur, wenn hier noch keine Entscheidung steht
async function merge(client, old, d) {
  const fill = ['salutation', 'first_name', 'position', 'phone', 'mobile', 'linkedin_url', 'language', 'notes', 'informed_at', 'objection_at', 'hub_id'];
  await client.query(
    `UPDATE crm_contacts SET ${fill.map((f, i) => `${f} = COALESCE(${f}, $${i + 2})`).join(', ')} WHERE id = $1`,
    [old.id, ...fill.map((f) => d[f])]);
  if (old.email_consent === 'none' && d.email_consent !== 'none') {
    await client.query(
      `UPDATE crm_contacts SET email_consent = $2, email_consent_at = $3, email_consent_proof = $4, email_consent_ended_at = $5, legal_basis = $6 WHERE id = $1`,
      [old.id, d.email_consent, d.email_consent_at, d.email_consent_proof, d.email_consent_ended_at, d.legal_basis]);
  }
}

async function readHub(url) {
  const hub = new Client({ connectionString: url });
  await hub.connect();
  try {
    await hub.query('BEGIN READ ONLY');
    const contacts = (await hub.query(
      `SELECT k.*, r.label AS role_label, l.kind AS link_kind, l.external_id FROM contacts k
         LEFT JOIN contact_roles r ON r.id = k.role_id
         LEFT JOIN LATERAL (SELECT kind, external_id FROM company_links WHERE company_id = k.company_id AND app = 'tri-hotel' ORDER BY id LIMIT 1) l ON true
        ORDER BY k.company_id, k.is_primary DESC, k.id`)).rows;
    const suppressions = (await hub.query('SELECT email_hash, reason, created_at FROM suppressions')).rows;
    const manualNotes = (await hub.query(`SELECT count(*)::int AS n FROM company_notes WHERE source IS DISTINCT FROM 'tri-hotel'`)).rows[0].n;
    return { contacts, suppressions, manualNotes };
  } finally {
    await hub.end();
  }
}

async function importAll(client, { contacts, suppressions }) {
  const r = { added: 0, merged: 0, noCompany: [], blocked: 0, diffs: [] };
  for (const k of contacts) {
    const col = k.link_kind === 'camp_provider' ? 'camp_provider_id' : 'entity_id';
    const company = k.external_id ? (await client.query(`SELECT id FROM crm_companies WHERE ${col}::text = $1`, [k.external_id])).rows[0] : null;
    if (!company) {
      r.noCompany.push(k.id);
      continue;
    }
    const d = mapContact(k);
    const old = (await client.query('SELECT * FROM crm_contacts WHERE hub_id = $1 OR ($2::text IS NOT NULL AND lower(email) = $2) LIMIT 1', [k.id, d.email])).rows[0];
    if (old) {
      await merge(client, old, d);
      r.merged += 1;
    } else {
      await crm.insertContact(client, company.id, d);
      r.added += 1;
    }
  }
  for (const s of suppressions) {
    // Gehört die Adresse zu einem abgemeldeten Betrieb, endet die Sperre mit dessen Abmeldung; sonst gilt sie als persönlicher Widerspruch
    const c = (await client.query(
      `SELECT c.id FROM crm_contacts k JOIN crm_companies c ON c.id = k.company_id LEFT JOIN entities e ON e.id = c.entity_id
        WHERE encode(sha256(convert_to(lower(k.email), 'UTF8')), 'hex') = $1 AND COALESCE(e.inquiry_opt_out_at, c.opted_out_at) IS NOT NULL`, [s.email_hash])).rows[0];
    r.blocked += (await client.query(
      `INSERT INTO crm_suppressions (email_hash, reason, company_id, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [s.email_hash, c ? 'opt_out' : 'objection', c ? c.id : null, s.created_at])).rowCount;
  }
  // Abgleich: jeder Hub-Kontakt ist da, mit gleichem Stand der Einwilligung; jede Sperre ist da
  for (const k of contacts.filter((x) => !r.noCompany.includes(x.id))) {
    const row = (await client.query('SELECT email, email_consent, email_consent_proof FROM crm_contacts WHERE hub_id = $1', [k.id])).rows[0];
    const want = mapContact(k);
    if (!row) r.diffs.push(`Kontakt ${k.id}: fehlt`);
    else if (row.email !== want.email) r.diffs.push(`Kontakt ${k.id}: andere E-Mail-Adresse`);
    else if (row.email_consent !== want.email_consent) r.diffs.push(`Kontakt ${k.id}: Einwilligung hier „${row.email_consent}“, im Hub „${want.email_consent}“`);
    else if (k.email_consent === 'granted' && !row.email_consent_proof) r.diffs.push(`Kontakt ${k.id}: Nachweis der Einwilligung fehlt`);
  }
  for (const s of suppressions) {
    if (!(await client.query('SELECT 1 FROM crm_suppressions WHERE email_hash = $1', [s.email_hash])).rows.length) r.diffs.push('Eine Sperre fehlt');
  }
  return r;
}

async function main() {
  const url = process.env.HUB_DATABASE_URL;
  if (!url) throw new Error('HUB_DATABASE_URL fehlt.');
  const apply = process.argv.includes('--apply');
  const hub = await readHub(url);
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const r = await importAll(client, hub);
    const ok = !r.diffs.length && !r.noCompany.length;
    // Bei offenen Punkten nichts speichern, außer ausdrücklich gewünscht
    const save = apply && (ok || process.argv.includes('--trotzdem'));
    await client.query(save ? 'COMMIT' : 'ROLLBACK');
    console.log(`Hub: ${hub.contacts.length} Kontakte, davon ${hub.contacts.filter((k) => k.email_consent === 'granted').length} mit Einwilligung; `
      + `${hub.suppressions.length} Sperren; ${hub.manualNotes} Vermerke von Hand (werden nicht übernommen)`);
    console.log(`tri-hotel: ${r.added} neu, ${r.merged} ergänzt, ${r.blocked} Sperren neu`);
    if (r.noCompany.length) console.log(`Ohne passenden Betrieb, nicht übernommen: Hub-Kontakte ${r.noCompany.join(', ')}`);
    r.diffs.forEach((a) => console.log(`Abweichung – ${a}`));
    if (save) console.log('✓ gespeichert');
    else if (apply) console.log('✗ nicht gespeichert (offene Punkte, siehe oben; trotzdem speichern mit --trotzdem)');
    else console.log('Probelauf – nichts gespeichert (mit --apply speichern)');
    if (!ok) process.exitCode = 1;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { mapContact, importAll };

if (require.main === module) {
  main()
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    })
    .finally(() => db.pool.end());
}
