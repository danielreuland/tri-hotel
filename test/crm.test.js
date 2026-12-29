const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crm = require('../src/services/crm');
const ingest = require('../src/services/crm-ingest');
const { mapContact, importAll } = require('../scripts/import-hub-crm');
const { withPipelines, locate } = require('../src/lib/adminnav');

const src = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');

test('Neutralität: Score, Ranglisten, Suche und öffentliche Seiten lesen nichts aus dem CRM', () => {
  const files = ['services/scoring.js', 'services/rankings.js', 'services/finder.js', 'routes/public.js', 'routes/regions.js', 'routes/camps.js', 'routes/seo.js', 'lib/seo.js']
    .filter((f) => fs.existsSync(path.join(__dirname, '..', 'src', f)));
  assert.ok(files.length >= 6);
  for (const f of files) assert.doesNotMatch(src(f), /crm[_-]|services\/crm|require\('\.\/crm/, f);
  // Umgekehrt schreibt das CRM nichts an Fakten, Rankings oder Bildern
  for (const f of ['services/crm.js', 'services/crm-ingest.js', 'lib/crm-pipelines.js', 'routes/admin-crm.js']) {
    assert.doesNotMatch(src(f), /(UPDATE|INSERT INTO|DELETE FROM)\s+(entity_facts|entity_rankings|entity_images|entity_features|entities|criteria|rankings)\b/i, f);
    assert.doesNotMatch(src(f), /recompute/, f);
  }
});

test('Navigation: je Betriebsart mit Pipeline ein Reiter', () => {
  const s = withPipelines([{ slug: 'hotel', label: 'Hotel' }, { slug: 'camp-anbieter', label: 'Camp-Anbieter' }]);
  assert.deepEqual(s.find((x) => x.key === 'crm').tabs.map((t) => t.label), ['Betriebe', 'Kontakte', 'Pipeline Hotel', 'Pipeline Camp-Anbieter']);
  assert.deepEqual(locate('/admin/crm/pipeline/hotel', s), { section: 'crm', tab: '/admin/crm/pipeline/hotel' });
  assert.deepEqual(locate('/admin/crm/betriebe/abc', s), { section: 'crm', tab: '/admin/crm/betriebe' });
  assert.deepEqual(locate('/admin/crm/kontakte/abc', s), { section: 'crm', tab: '/admin/crm/kontakte' });
});

test('Eingaben: Datum, Kontakt und Werbeerlaubnis', () => {
  assert.equal(crm.pastDate('2026-12-01'), '2026-12-01');
  assert.throws(() => crm.pastDate('2999-01-01'), /Zukunft/);
  assert.throws(() => crm.pastDate('2026-02-30'), /gültiges Datum/);
  assert.throws(() => crm.contactInput({ last_name: ' ' }), /Nachnamen/);
  assert.throws(() => crm.contactInput({ last_name: 'A', email: 'kaputt' }), /ungültig/);
  assert.throws(() => crm.contactInput({ last_name: 'A', linkedin_url: 'https://linkedin.com.example.org/x' }), /LinkedIn/);
  assert.equal(crm.contactInput({ last_name: 'A', email: ' Ana@Example.COM ' }).email, 'ana@example.com');
  const ok = { status: 'active', email_consent: 'granted', email: 'a@example.com', suppressed: false };
  assert.equal(crm.mayAdvertise(ok), true);
  for (const x of [{ suppressed: true }, { status: 'left' }, { email_consent: 'none' }, { email_consent: 'revoked' }, { email: null }]) assert.equal(crm.mayAdvertise({ ...ok, ...x }), false, JSON.stringify(x));
});

test('Import: Einwilligung bleibt Rechtsgrundlage, ohne Nachweis gilt sie als beendet', () => {
  const base = { id: 2, last_name: 'Beispiel', email: 'Ana@Example.com', status: 'active', source: 'tri-hotel', email_consent: 'granted', email_consent_at: '2026-12-02', email_consent_proof: 'Link', legal_basis: 'art6_1f', tags: [] };
  assert.equal(mapContact(base).legal_basis, 'art6_1a');
  assert.equal(mapContact(base).email, 'ana@example.com');
  assert.equal(mapContact({ ...base, email_consent_proof: null }).email_consent, 'revoked');
  assert.equal(mapContact({ ...base, role_label: 'Direktion' }).position, 'Direktion');
});

test('Postanschrift: fehlt, unvollständig, auffällig, geprüft', () => {
  const { check } = require('../src/lib/postal-address');
  const ok = { street: 'Dorfplatz 3', postal_code: '5330', postal_city: 'Fuschl am See', country: 'AT' };
  assert.equal(check({ country: 'AT' }).state, 'missing');
  assert.deepEqual(check(ok), { state: 'unchecked', label: 'ungeprüft', missing: [], hints: [] });
  assert.equal(check({ ...ok, address_checked_at: new Date() }).state, 'checked');
  assert.deepEqual(check({ ...ok, postal_code: null }).missing, ['Postleitzahl']);
  assert.equal(check({ ...ok, postal_code: null, country: 'EG' }).state, 'unchecked', 'Land ohne Regel: PLZ darf fehlen');
  assert.match(check({ ...ok, postal_code: '35508' }).hints[0], /passt nicht zum Land/);
  assert.match(check({ ...ok, street: 'Avda del Mar 6', postal_city: 'Avda. del Mar 6' }).hints[0], /gleich/);
  assert.match(check({ ...ok, street: 'Les Granges' }).hints[0], /Hausnummer/);
  assert.deepEqual(check({ ...ok, street: 'Urb. Puerto Calero S/N' }).hints, []);
  assert.deepEqual(check({ ...ok, street: 'Les Granges', address_checked_at: new Date() }).hints, [], 'geprüft: keine Hinweise mehr');
});

// ---------- Mit Datenbank (TEST_DATABASE_URL, alle Migrationen). Testdaten mit Präfix „crm-test-“, werden am Ende gelöscht. ----------
const DB_URL = process.env.TEST_DATABASE_URL;

test('Datenbank: Postanschrift kommt aus dem Objekt und bleibt nach der Prüfung unverändert', { skip: !DB_URL && 'TEST_DATABASE_URL nicht gesetzt' }, async () => {
  process.env.DATABASE_URL = DB_URL;
  const db = require('../src/db');
  const clean = async () => {
    await db.query(`DELETE FROM entities WHERE slug = 'crm-test-post'`);
    await db.query(`DELETE FROM crm_companies WHERE name LIKE 'crm-test-post%'`);
  };
  const setAddress = (a) => db.query(`UPDATE entities SET attributes = attributes || jsonb_build_object('address', $1::jsonb) WHERE slug = 'crm-test-post'`, [JSON.stringify(a)]);
  await clean();
  try {
    const e = await db.one(`INSERT INTO entities (entity_type, slug, name, city, country, attributes) VALUES ('hotel', 'crm-test-post', 'crm-test-post', 'Mallorca', 'ES',
      '{"address": {"street": "Calle A 1", "postal_code": "07400", "city": "Alcúdia", "url": "https://example.com/"}}') RETURNING id`);
    const id = await crm.companyIdOf(e.id);
    let c = await crm.company(id);
    assert.deepEqual([c.street, c.postal_code, c.postal_city, c.city, c.address.state], ['Calle A 1', '07400', 'Alcúdia', 'Mallorca', 'unchecked']);
    await setAddress({ street: 'Calle B 2', postal_code: '07400', city: 'Alcúdia' });
    assert.equal((await crm.company(id)).street, 'Calle B 2', 'ungeprüft: folgt dem Objekt');
    await assert.rejects(crm.saveAddress(id, { street: 'Calle C 3', postal_city: 'Alcúdia', address_source: 'Impressum' }, null), /Postleitzahl/);
    await assert.rejects(crm.saveAddress(id, { street: 'Calle C 3', postal_code: '07400', postal_city: 'Alcúdia' }, null), /Fundstelle/);
    await crm.saveAddress(id, { street: 'Calle C 3', postal_code: '07400', postal_city: 'Alcúdia', address_source: 'Impressum', country: 'DE' }, null);
    await setAddress({ street: 'Calle D 4', postal_code: '07400', city: 'Alcúdia' });
    c = await crm.company(id);
    assert.deepEqual([c.street, c.country.trim(), c.address.state], ['Calle C 3', 'ES', 'checked'], 'geprüft: kein Überschreiben, Land aus dem Objekt');
    assert.equal((await db.one(`SELECT attributes->'address'->>'street' AS s FROM entities WHERE id = $1`, [e.id])).s, 'Calle D 4', 'CRM ändert das Objekt nicht');
    const list = await crm.listCompanies({ q: 'crm-test-post', address: 'checked' });
    assert.equal(list.rows.length, 1);
    assert.equal(list.addressCounts.checked, 1);
    // Vorschläge einspielen: nur ungeprüfte, Probelauf speichert nichts
    const { parse, importAll } = require('../scripts/import-postal-addresses');
    const rows = parse('kopf\ncrm-test-post\tCalle E 5\t07400\tAlcúdia\thttps://example.com/i');
    const quiet = { log: () => {} };
    assert.deepEqual(await importAll(rows, { ...quiet, apply: true }), { saved: 0, checked: 1, unknown: 0 });
    await db.query('UPDATE crm_companies SET address_checked_at = NULL WHERE id = $1', [id]);
    await importAll(rows, quiet);
    assert.equal((await crm.company(id)).street, 'Calle C 3');
    await importAll(rows, { ...quiet, apply: true });
    c = await crm.company(id);
    assert.deepEqual([c.street, c.address.state], ['Calle E 5', 'unchecked']);
    // Von Hand angelegter Betrieb: Land gehört zur Anschrift
    const kind = await db.one('SELECT id FROM crm_kinds WHERE source IS NULL LIMIT 1');
    const own = await crm.addCompany({ name: 'crm-test-post-gruppe', kind_id: kind.id }, null);
    const body = { street: 'Weg 1', postal_code: '1010', postal_city: 'Wien', address_source: 'Impressum' };
    await assert.rejects(crm.saveAddress(own, body, null), /Land/);
    await assert.rejects(crm.saveAddress(own, { ...body, country: 'XX' }, null), /Liste/);
    await crm.saveAddress(own, { ...body, country: 'AT' }, null);
    assert.equal((await crm.company(own)).address.state, 'checked');
  } finally {
    await clean();
  }
});

// Zuletzt: Dieser Test schließt die Datenbankverbindung
test('Datenbank: Kontakte, Einwilligung, Abmeldung, Pipeline, Auskunft, Löschen, Import', { skip: !DB_URL && 'TEST_DATABASE_URL nicht gesetzt' }, async () => {
  process.env.DATABASE_URL = DB_URL;
  const db = require('../src/db');
  const mailer = require('../src/services/mailer');
  const hub = require('../src/services/hub-events');
  const site = await db.one(`SELECT * FROM sites ORDER BY is_default DESC LIMIT 1`);
  // nicht das Standard-Ranking: Andere Datenbanktests laufen gleichzeitig und prüfen dessen öffentliche Seiten
  const rk = await db.one(`SELECT id FROM rankings WHERE entity_type = 'hotel' AND NOT is_default LIMIT 1`);
  const admin = (await db.one('SELECT id FROM admin_users LIMIT 1') || {}).id || null;
  const today = crm.todayBerlin();
  const mails = ['info', 'ana', 'ben', 'neu', 'camp', 'hub'].map((x) => `crm-test-${x}@example.com`);
  const clean = async () => {
    const ids = (await db.many(`SELECT id FROM crm_companies WHERE name LIKE 'crm-test-%'`)).map((r) => r.id);
    await db.query('DELETE FROM crm_events WHERE company_id = ANY($1)', [ids]);
    await db.query('DELETE FROM crm_agreements WHERE company_id = ANY($1)', [ids]);
    await db.query('DELETE FROM crm_contacts WHERE company_id = ANY($1)', [ids]);
    await db.query('DELETE FROM crm_suppressions WHERE email_hash = ANY($1)', [mails.map(crm.emailHash)]);
    await db.query(`DELETE FROM hub_events WHERE payload->'subject'->>'name' LIKE 'crm-test-%'`);
    await db.query(`DELETE FROM camp_providers WHERE slug LIKE 'crm-test-%'`);
    await db.query(`DELETE FROM entities WHERE slug LIKE 'crm-test-%'`);
    await db.query(`DELETE FROM crm_companies WHERE name LIKE 'crm-test-%'`);
    await db.query(`DELETE FROM crm_kinds WHERE slug LIKE 'crm-test-%'`);
  };
  await clean();
  try {
    // Objekt anlegen → Betrieb entsteht von selbst und folgt Umbenennungen
    const e = await db.one(`INSERT INTO entities (entity_type, name, slug, city, country, contact_email) VALUES ('hotel', 'crm-test-Alt', 'crm-test-a', 'Palma', 'ES', $1) RETURNING *`, [mails[0]]);
    await db.query(`UPDATE entities SET name = 'crm-test-Hotel' WHERE id = $1`, [e.id]);
    const { id } = await db.one('SELECT id FROM crm_companies WHERE entity_id = $1', [e.id]);
    let c = await crm.company(id);
    assert.equal(c.name, 'crm-test-Hotel');
    assert.equal(c.stage, null, 'nicht veröffentlicht: keine Stufe');
    await db.query(`INSERT INTO entity_rankings (entity_id, ranking_id, status) VALUES ($1, $2, 'live')`, [e.id, rk.id]);
    c = await crm.company(id);
    assert.deepEqual([c.stage.key, c.step.label], ['qualifiziert', 'Anfrage entwerfen']);
    const scoreBefore = await db.one('SELECT * FROM entity_rankings WHERE entity_id = $1', [e.id]);

    // Antwortformular: Ansprechpartner und Einwilligung kommen ohne Hub an; ein späteres Profil überschreibt die Einwilligung nicht
    const entity = { id: e.id, name: 'crm-test-Hotel' };
    const person = { firstName: 'Ana', lastName: 'Beispiel', email: mails[1], language: 'es' };
    const profile = (p, at) => hub.emitSafe(hub.contactProfile, { inquiry: { id: null }, entity, site, person: p, collectedAt: at, notice: { text: 'x', version: 'v' } });
    await hub.emitSafe(hub.contactConsent, { entity, site, person, purpose: 'Kooperation', text: 'Ja, gern', textVersion: 'v1', givenAt: new Date(), personalLinkSentAt: new Date() });
    await profile({ ...person, firstName: 'Anders', phone: '+34 1' });
    let ks = await crm.contactsOf(id);
    assert.equal(ks.length, 1);
    assert.deepEqual([ks[0].first_name, ks[0].phone, ks[0].email_consent, ks[0].legal_basis, ks[0].is_primary], ['Ana', '+34 1', 'granted', 'art6_1a', true]);
    assert.match(ks[0].email_consent_proof, /persönlichen Link.*„Ja, gern“/s);

    // Zweiter Kontakt, Dublette, Hauptkontakt, Adresse mit Einwilligung ist geschützt
    const ben = await crm.addContact(id, { last_name: 'Muster', email: mails[2], source: 'Messe' }, admin);
    await assert.rejects(crm.addContact(id, { last_name: 'X', email: mails[2].toUpperCase(), source: 'Messe' }, admin), /gehört schon zu/);
    await crm.makePrimary(ben, admin);
    ks = await crm.contactsOf(id);
    assert.deepEqual(ks.map((k) => [k.last_name, k.is_primary]), [['Muster', true], ['Beispiel', false]]);
    await assert.rejects(crm.updateContact(ks[1].id, { last_name: 'Beispiel', email: mails[3] }, admin), /bisherige Adresse/);

    // Unzustellbar
    await hub.emitSafe(hub.mailBounced, { entity, site, emails: [mails[2]], bouncedAt: new Date() });
    assert.ok((await crm.contact(ben)).bounced_at);

    // Vereinbarung → Partner; Abmeldung sperrt alle Adressen, beendet Einwilligungen, Partner bleibt Partner
    await assert.rejects(crm.addAgreement(id, { model: 'Provision', date: today, proof: '' }, admin), /Nachweis/);
    await crm.addAgreement(id, { model: 'Provision', date: today, proof: 'Vertrag' }, admin);
    await assert.rejects(crm.addAgreement(id, { model: 'Provision', date: today, proof: 'Vertrag' }, admin), /bereits/);
    assert.equal((await crm.company(id)).stage.key, 'partner');
    assert.equal(await mailer.optedOut(mails[1]), false);
    await crm.optOut(id, { date: today, note: 'Telefon' }, admin);
    c = await crm.company(id);
    assert.equal(c.stage.key, 'partner');
    assert.ok(c.opted_out_at);
    for (const m of mails.slice(0, 3)) assert.equal(await mailer.optedOut(m), true, m);
    ks = await crm.contactsOf(id);
    assert.deepEqual([ks[1].email_consent, ks[1].legal_basis], ['revoked', 'art6_1f']);
    await crm.changeAgreement(id, { action: 'end', date: today, note: 'Kündigung' }, admin);
    assert.equal((await crm.company(id)).stage.key, 'abgemeldet');
    // Persönlicher Widerspruch überlebt die Aufhebung der Abmeldung
    await crm.endConsent(ben, { objection: true }, admin);
    await crm.undoOptOut(id, { note: 'bittet wieder um Kontakt' }, admin);
    assert.equal(await mailer.optedOut(mails[1]), false);
    assert.equal(await mailer.optedOut(mails[2]), true);
    assert.equal((await crm.company(id)).stage.key, 'qualifiziert');

    // Auskunft und Löschen: Sperre bleibt, der Kontakt entsteht nicht von selbst neu
    const out = await crm.exportContact(ben, admin);
    assert.equal(out.kontakt.email, mails[2]);
    await crm.removeContact(ben, { keepBlocked: true }, admin);
    await profile({ lastName: 'Muster', email: mails[2] });
    assert.equal((await crm.contactsOf(id)).length, 1);
    assert.equal(await mailer.optedOut(mails[2]), true);

    // Fehlgeschlagene Verarbeitung wird nachgeholt
    const ev = hub.contactProfile({ entity, site, person: { lastName: 'Neu', email: mails[3] }, notice: { text: 'x', version: 'v' } });
    await db.query(`INSERT INTO hub_events (id, type, entity_id, payload, status) VALUES ($1, $2, $3, $4, 'skipped')`, [ev.id, ev.type, e.id, JSON.stringify(ev)]);
    await ingest.retry();
    await ingest.apply(ev);
    assert.equal((await crm.contactsOf(id)).length, 2, 'genau einmal verarbeitet');

    // Der Score-Eintrag ist unverändert
    assert.deepEqual(await db.one('SELECT * FROM entity_rankings WHERE entity_id = $1', [e.id]), scoreBefore);

    // Camp-Anbieter: Stufen von Hand, Abmeldung sperrt auch im Mailversand
    const p = await db.one(`INSERT INTO camp_providers (site_id, slug, name, model, website, status, contact_email) VALUES ($1, 'crm-test-c', 'crm-test-Camp', 'coach', 'https://example.org', 'active', $2) RETURNING id`, [site.id, mails[4]]);
    const camp = (await db.one('SELECT id FROM crm_companies WHERE camp_provider_id = $1', [p.id])).id;
    assert.equal((await crm.company(camp)).stage.key, 'gelistet');
    await crm.addEvent(camp, { type: 'contacted', date: today, note: 'Mail' }, admin);
    assert.equal((await crm.company(camp)).step.label, 'Nachfassen');
    await crm.addEvent(camp, { type: 'confirmed', date: today, note: 'Mail' }, admin);
    assert.equal((await crm.company(camp)).stage.key, 'verifiziert');
    await assert.rejects(crm.addEvent(id, { type: 'confirmed', date: today, note: 'x' }, admin), /aus den Daten/);
    await crm.optOut(camp, { date: today, note: 'Mail' }, admin);
    assert.equal(await mailer.optedOut('andere@example.net', null, p.id), true);
    assert.equal(await mailer.optedOut(mails[4]), true);
    await crm.undoOptOut(camp, { note: 'wieder da' }, admin);
    assert.equal(await mailer.optedOut(mails[4], null, p.id), false);

    // Betriebsart anlegen, verwenden, erst danach entfernen
    const kind = await crm.addKind('crm-test-Verein', admin);
    await assert.rejects(crm.addKind('CRM-Test-Verein', admin), /gibt es schon/);
    const own = await crm.addCompany({ name: 'crm-test-Verein 1', kind_id: kind, next_step: 'anrufen' }, admin);
    assert.equal((await crm.company(own)).stage, null);
    await assert.rejects(crm.removeKind(kind, admin), /verwendet/);
    await assert.rejects(crm.addCompany({ name: 'crm-test-X', kind_id: c.kind_id }, admin), /Inhalte/);

    // Import: neu, ergänzt, Sperre, zweiter Lauf ändert nichts
    const k = (x) => ({ last_name: 'Hub', status: 'active', source: 'tri-hotel', email_consent: 'none', legal_basis: 'art6_1f', tags: [], link_kind: 'entity', external_id: e.id, created_at: new Date(), ...x });
    const data = {
      contacts: [k({ id: 900001, email: mails[5], email_consent: 'granted', email_consent_at: new Date(), email_consent_proof: 'Link' }), k({ id: 900002, email: mails[3], phone: '+49 1' }), k({ id: 900003, email: 'x@example.com', external_id: 'fehlt' })],
      suppressions: [{ email_hash: crm.emailHash(mails[2]), reason: 'objection', created_at: new Date() }],
    };
    let r = await db.tx((client) => importAll(client, data));
    assert.deepEqual([r.added, r.merged, r.noCompany, r.diffs], [1, 1, [900003], []]);
    r = await db.tx((client) => importAll(client, data));
    assert.deepEqual([r.added, r.merged, r.blocked, r.diffs], [0, 2, 0, []]);
    assert.equal((await crm.history(await crm.company(id))).some((h) => h.label.startsWith('Vereinbarung')), true);
  } finally {
    await clean();
    await db.pool.end();
  }
});
