// Recherchierte Postanschriften als Vorschläge ins CRM übernehmen (ungeprüft, je mit Fundstelle).
//   node scripts/import-postal-addresses.js <datei.tsv>            Probelauf, speichert nichts
//   node scripts/import-postal-addresses.js <datei.tsv> --apply    speichert
// Spalten: slug, street, postal_code, postal_city, source. Im CRM geprüfte Anschriften werden nie überschrieben.
require('dotenv').config();
const fs = require('fs');
const db = require('../src/db');
const postal = require('../src/lib/postal-address');

function parse(tsv) {
  return tsv.split('\n').slice(1).filter((l) => l.trim()).map((l) => {
    const [slug, street, postal_code, postal_city, source] = l.split('\t').map((v) => v.trim() || null);
    if (!slug || !postal_city || !/^https:\/\//.test(source || '')) throw new Error(`Zeile unvollständig: ${l}`);
    return { slug, street, postal_code, postal_city, source };
  });
}

async function importAll(rows, { apply = false, log = console.log } = {}) {
  const n = { saved: 0, checked: 0, unknown: 0 };
  await db.tx(async (client) => {
    for (const r of rows) {
      const c = (await client.query(
        `SELECT c.id, c.country, c.address_checked_at FROM crm_companies c JOIN entities e ON e.id = c.entity_id WHERE e.slug = $1`, [r.slug])).rows[0];
      if (!c) { n.unknown++; log(`unbekannt: ${r.slug}`); continue; }
      if (c.address_checked_at) { n.checked++; log(`schon geprüft: ${r.slug}`); continue; }
      const { missing, hints } = postal.check({ ...r, country: c.country });
      if (missing.length || hints.length) log(`${r.slug}: ${[missing.length ? `es fehlt ${missing.join(', ')}` : null, ...hints].filter(Boolean).join(' ')}`);
      n.saved++;
      if (apply) {
        await client.query('UPDATE crm_companies SET street = $2, postal_code = $3, postal_city = $4, address_source = $5, updated_at = now() WHERE id = $1',
          [c.id, r.street, r.postal_code, r.postal_city, r.source]);
      }
    }
  });
  log(`${apply ? 'Gespeichert' : 'Probelauf, würde speichern'}: ${n.saved}, schon geprüft: ${n.checked}, unbekannt: ${n.unknown}`);
  return n;
}

module.exports = { parse, importAll };

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('Aufruf: node scripts/import-postal-addresses.js <datei.tsv> [--apply]'); process.exit(1); }
  importAll(parse(fs.readFileSync(file, 'utf8')), { apply: process.argv.includes('--apply') })
    .then(() => process.exit(0)).catch((e) => { console.error(e.message); process.exit(1); });
}
