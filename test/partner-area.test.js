if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.MAIL_PROVIDER = 'console'; // nie echte Mails aus dem Test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const area = require('../src/services/partner-area');

const ROOT = path.join(__dirname, '..');
const src = (f) => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8');
const content = area.contentFor({ code: 'tri-hotel' });
const good = { first_name: 'Anna', last_name: 'Beispiel', email: 'anna@example.com', company: 'Hotel Test', city: 'Palma', group: 'hotel', confirm: 'on' };

test('Neutralität: Score, Reihenfolge, Faktenprüfung und Listen lesen keine Partneranfragen', () => {
  for (const f of ['services/scoring.js', 'services/rankings.js', 'services/reviewlist.js', 'services/extractor.js', 'services/areas.js', 'services/memberships.js', 'services/ai-search.js', 'routes/public.js', 'routes/regions.js', 'routes/camps.js', 'lib/seo.js']) {
    assert.doesNotMatch(src(f), /partner_inquiries|partner-area|partner-links/, f);
  }
  for (const f of ['partials/rank-row.ejs', 'public/method.ejs', 'public/ranking.ejs']) {
    assert.doesNotMatch(src(`views/${f}`), /partnerArea|href="\/partner/, f);
  }
});

test('Vorlagen der Partnerseite: kein Hex-Farbwert, keine Preise', () => {
  for (const f of ['public/partner.ejs', 'partials/partner-header.ejs', 'partials/partner-footer.ejs', 'partials/partner-teaser.ejs']) {
    assert.doesNotMatch(src(`views/${f}`), /#[0-9a-f]{3}(?:[0-9a-f]{3})?\b(?![\w-])|rgba?\(|hsl/i, f);
    assert.doesNotMatch(src(`views/${f}`), /\d\s?€/, f);
  }
  const css = fs.readFileSync(path.join(ROOT, 'public/css/style.css'), 'utf8');
  const block = css.slice(css.indexOf('/* Partnerbereich „Für Partner“'), css.indexOf('/* Verweise auf den Partnerbereich'));
  assert.ok(block.length > 500);
  assert.doesNotMatch(block, /#[0-9a-f]{3,8}\b/i);
});

test('Texte und Preise stehen wörtlich im Auftrag (Abschnitt E)', () => {
  const plain = (s) => s.replace(/\*/g, '').replace(/\s+/g, ' ');
  const spec = plain(fs.readFileSync(path.join(ROOT, 'docs/partnerbereich-umsetzung.md'), 'utf8').split('## E. Seitentexte')[1].split('## F. Mailtexte')[0]);
  const has = (s) => assert.ok(spec.includes(plain(s)), s);
  [content.tax_note, content.h1, content.intro, content.confirm.text, content.neutral.heading, ...content.neutral.paragraphs].forEach(has);
  content.faq.forEach((f) => has(`${f.q} ${f.a}`));
  for (const g of content.groups) {
    has(`${g.name}: ${g.hint}`);
    has(g.text);
    for (const o of g.offers) {
      has([o.name, [o.price, o.unit].filter(Boolean).join(' ')].join(', '));
      o.items.forEach(has);
      has(`Knopf: ${o.button}`);
      if (o.note) has(o.note);
      if (o.box) has(`${o.box.strong} ${o.box.text}`);
    }
    if (g.terms) has(g.terms);
    (g.singles || []).forEach((s) => has(`${s.name}, ${s.price}: ${s.text}`));
    (g.topics || []).forEach((t) => has(`${t.name}: ${t.text}`));
  }
});

test('Formular: Pflichtfelder, Längen, Bestätigung, unbekannte Werte', () => {
  const v = (o) => area.validate({ ...good, ...o }, content);
  assert.deepEqual(v({}).errors, {});
  assert.deepEqual(Object.keys(area.validate({}, content).errors).sort(), ['city', 'company', 'confirm', 'email', 'first_name', 'group', 'last_name']);
  assert.ok(v({ confirm: '' }).errors.confirm);
  assert.ok(v({ last_name: 'x'.repeat(101) }).errors.last_name);
  assert.ok(!v({ last_name: 'x'.repeat(100) }).errors.last_name);
  assert.ok(v({ company: 'x'.repeat(121) }).errors.company);
  assert.ok(v({ city: 'www.spam.example' }).errors.city);
  for (const phone of ['+49 170 123456', '(0681) 12345-0']) assert.ok(!v({ phone }).errors.phone, phone);
  for (const phone of ['ruf mich an', '12']) assert.ok(v({ phone }).errors.phone, phone);
  for (const website of ['hotel.example', 'https://www.hotel.example/de']) assert.ok(!v({ website }).errors.website, website);
  for (const website of ['hotel', 'javascript:alert(1)', 'kein link']) assert.ok(v({ website }).errors.website, website);
  assert.ok(v({ message: 'x'.repeat(2001) }).errors.message);
  assert.ok(!v({ message: 'x'.repeat(2000) }).errors.message);
  assert.ok(v({ email: 'keine-adresse' }).errors.email);
  assert.ok(v({ group: 'verein' }).errors.group);
  assert.equal(v({ angebot: 'erfunden' }).form.offer, null);
  assert.equal(v({ angebot: 'partnerpaket' }).form.offer, 'partnerpaket');
  assert.equal(area.sourceOf('newsletter'), 'direkt');
  assert.equal(area.sourceOf('hotelseite'), 'hotelseite');
});

test('Betrieb vorschlagen: Adresse, Website, Name; Freemail und gemeinsame Seiten zählen nicht', () => {
  const { rank } = require('../src/services/partner-links');
  const companies = [
    { name: 'Beispiel Camps GmbH', website: 'https://www.beispiel-camps.example/start', emails: [] },
    { name: 'Tri Team Süd', website: 'https://instagram.com/triteam', emails: ['anna@gmail.com'] },
    { name: 'Hotel Anders', website: 'https://gmail.com', emails: [] },
  ];
  const names = (i) => rank({ email: 'x@y.example', company: 'Unbekannt', city: 'Ort', website: null, ...i }, companies).map((c) => c.name);
  assert.deepEqual(names({}), []);
  assert.deepEqual(names({ website: 'https://beispiel-camps.example' }), ['Beispiel Camps GmbH']);
  assert.deepEqual(names({ email: 'info@beispiel-camps.example' }), ['Beispiel Camps GmbH']);
  assert.deepEqual(names({ company: 'Beispiel-Camps' }), ['Beispiel Camps GmbH']);
  assert.deepEqual(names({ company: 'Beispiel Camps, Darmstadt', city: null }), ['Beispiel Camps GmbH']);
  assert.deepEqual(names({ email: 'anna@gmail.com' }), ['Tri Team Süd']);
  assert.deepEqual(names({ website: 'https://instagram.com/anderes' }), []);
});

test('Älter als zwei Werktage: Wochenende zählt nicht, nur Status „neu“', () => {
  const fri = new Date('2026-12-11T10:00:00Z');
  const row = { status: 'neu', created_at: fri };
  assert.equal(area.overdue(row, new Date('2026-12-14T12:00:00Z')), false);
  assert.equal(area.overdue(row, new Date('2026-12-15T12:00:00Z')), true);
  assert.equal(area.overdue({ ...row, status: 'beantwortet' }, new Date('2026-12-30T12:00:00Z')), false);
});

test('Site ohne partner.json hat keine Partnerseite', () => {
  assert.equal(area.contentFor({ code: 'fitnessracing-hotel' }), null);
  assert.equal(area.contentFor({ code: '../tri-hotel' }), null);
});

// ---------- Mit Datenbank: echte App ----------
// Läuft nur mit TEST_DATABASE_URL (alle Migrationen). Testdaten tragen die Domain partner-test.example und werden gelöscht.
const DB_URL = process.env.TEST_DATABASE_URL;

test('Datenbank: Seite, Anfrage, Mails, Admin, Löschfrist', { skip: !DB_URL && 'TEST_DATABASE_URL nicht gesetzt' }, async (t) => {
  const db = require('../src/db');
  const tasks = require('../src/services/tasks');
  const retention = require('../src/services/retention');
  const app = require('../src/server');
  app.set('trust proxy', 1); // eigene Test-IP je Block, damit das Rate-Limit nur seinen Block trifft
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (p) => { const r = await fetch(base + p, { redirect: 'manual' }); return { status: r.status, location: r.headers.get('location'), html: await r.text() }; };
  const post = async (p, body, ip = '10.0.0.1') => {
    const r = await fetch(base + p, { method: 'POST', redirect: 'manual', headers: { 'x-forwarded-for': ip }, body: new URLSearchParams(body) });
    return { status: r.status, location: r.headers.get('location'), html: await r.text() };
  };
  const mail = (n) => `${n}@partner-test.example`;
  const rowOf = (n) => db.one('SELECT * FROM partner_inquiries WHERE email = $1', [mail(n)]);
  const settled = async (n) => {
    for (let i = 0; i < 100; i += 1) {
      const r = await rowOf(n);
      if (r && r.mail_partner !== 'offen' && r.mail_admin !== 'offen') return r;
      await new Promise((res) => setTimeout(res, 30));
    }
    throw new Error('Mailversand nicht abgeschlossen');
  };
  const clean = async () => {
    await db.query(`DELETE FROM admin_tasks WHERE source_key IN (SELECT 'partner-inquiry:' || id FROM partner_inquiries WHERE email LIKE '%@partner-test.example')`);
    await db.query(`DELETE FROM partner_inquiries WHERE email LIKE '%@partner-test.example'`);
    await db.query(`DELETE FROM email_log WHERE recipient LIKE '%@partner-test.example' OR template = 'partner-notify'`);
  };
  const site = await db.one(`SELECT * FROM sites WHERE code = 'tri-hotel'`);
  // Eigenes Hotel, und Vergleich nur über ältere Objekte: Andere Testdateien laufen gleichzeitig auf derselben Datenbank
  const removeHotel = async () => {
    await db.query(`DELETE FROM crm_agreements WHERE company_id IN (SELECT c.id FROM crm_companies c JOIN entities e ON e.id = c.entity_id WHERE e.slug = 'partner-test-hotel')`);
    await db.query(`DELETE FROM crm_companies WHERE entity_id IN (SELECT id FROM entities WHERE slug = 'partner-test-hotel')`);
    await db.query(`DELETE FROM entities WHERE slug = 'partner-test-hotel'`);
  };
  const stable = `e.created_at < now() - interval '10 minutes' AND e.slug NOT LIKE '%-test-%'`;
  const scores = () => db.many(`SELECT er.entity_id, er.ranking_id, er.score, er.status, er.completeness FROM entity_rankings er JOIN entities e ON e.id = er.entity_id WHERE ${stable} ORDER BY er.ranking_id, er.score DESC NULLS LAST, er.entity_id`);
  const listOrder = async () => {
    const known = new Set((await db.many(`SELECT e.slug FROM entities e WHERE ${stable}`)).map((e) => e.slug));
    return [...(await get('/hotels')).html.matchAll(/href="\/hotel\/([a-z0-9-]+)/g)].map((m) => m[1]).filter((x) => known.has(x)).join();
  };
  await clean();
  await removeHotel();
  const hotel = await db.one(`INSERT INTO entities (entity_type, name, slug, city, country) VALUES ('hotel', 'Partner Testhotel', 'partner-test-hotel', 'Palma', 'ES') RETURNING id, slug`);
  await db.query(`INSERT INTO entity_rankings (entity_id, ranking_id, status) SELECT $1, id, 'live' FROM rankings WHERE is_default`, [hotel.id]);
  const before = JSON.stringify(await scores());
  try {
    await t.test('vier Adressen: richtige Auswahl, Canonical, noindex, eigener Kopf', async () => {
      for (const [p, slug, heading] of [['/partner', 'hotels', 'Angebote für Hotels'], ['/partner/hotels', 'hotels', 'Angebote für Hotels'], ['/partner/camps', 'camps', 'Angebote für Camp-Anbieter'], ['/partner/kooperation', 'kooperation', 'Kooperationen']]) {
        const { status, html } = await get(p);
        assert.equal(status, 200, p);
        assert.ok(html.includes(`<link rel="canonical" href="https://tri-hotel.de/partner/${slug}">`) || new RegExp(`rel="canonical" href="[^"]*/partner/${slug}"`).test(html), p);
        assert.match(html, new RegExp(`href="/partner/${slug}#angebote" aria-current="page"`), p);
        assert.ok(html.includes(`id="h-angebote">${heading}</h2>`), p);
        if (!content.released) assert.match(html, /<meta name="robots" content="noindex/, p);
        assert.doesNotMatch(html, /id="site-nav"/, p);
        assert.doesNotMatch(html, /name="confirm"[^>]* checked/, p);
      }
      assert.equal((await get('/partner/unbekannt')).status, 404);
      if (content.released) return;
      assert.doesNotMatch((await get('/sitemap.xml')).html, /<loc>[^<]*\/partner[\/<]/);
      content.released = true;
      try {
        assert.match((await get('/sitemap.xml')).html, /<loc>[^<]*\/partner\/hotels</);
        assert.doesNotMatch((await get('/partner/hotels')).html, /name="robots"/);
      } finally { content.released = false; }
    });

    await t.test('Angebot und Herkunft ohne JavaScript, unbekannte Werte verworfen', async () => {
      const ok = (await get(`/partner/hotels?hotel=${hotel.slug}&von=hotelseite&angebot=partnerpaket`)).html;
      assert.match(ok, /name="angebot" value="partnerpaket"/);
      assert.match(ok, new RegExp(`name="hotel" value="${hotel.slug}"`));
      assert.match(ok, /name="von" value="hotelseite"/);
      assert.match(ok, /id="p-company"[^>]*value="Partner Testhotel"/);
      assert.match(ok, /id="p-city"[^>]*value="Palma"/);
      const bad = (await get('/partner/hotels?hotel=gibt-es-nicht&von=xyz&angebot=erfunden')).html;
      assert.doesNotMatch(bad, /name="hotel"|gibt-es-nicht|erfunden"/);
      assert.match(bad, /name="angebot" value=""/);
      assert.match(bad, /name="von" value="direkt"/);
      assert.doesNotMatch((await get('/partner/camps?anbieter=gibt-es-nicht')).html, /name="anbieter"/);
    });

    await t.test('Anfrage wird gespeichert, beide Mails protokolliert, Aufgabe entsteht und erledigt sich', async () => {
      const r = await post('/partner/hotels', { ...good, email: mail('ok'), angebot: 'partnerpaket', von: 'hotelseite', hotel: hotel.slug, message: 'Hallo' });
      assert.equal(r.status, 303);
      assert.equal(r.location, '/partner/hotels?gesendet=1&von=hotelseite#anfrage');
      assert.match((await get('/partner/hotels?gesendet=1')).html, /Danke für Ihre Anfrage\./);
      const row = await settled('ok');
      assert.deepEqual([row.group_key, row.offer, row.source, row.entity_id, row.status, row.mail_partner, row.mail_admin], ['hotel', 'partnerpaket', 'hotelseite', hotel.id, 'neu', 'gesendet', 'gesendet']);
      assert.equal(row.confirm_text, content.confirm.text);
      const notify = await db.one(`SELECT recipient, subject FROM email_log WHERE template = 'partner-notify' ORDER BY created_at DESC LIMIT 1`);
      assert.deepEqual(notify, { recipient: 'daniel@tri-hotel.de', subject: 'Partneranfrage: Hotel Test, Palma (Hotel)' });
      const card = () => db.one('SELECT * FROM admin_tasks WHERE source_key = $1', [`partner-inquiry:${row.id}`]);
      await tasks.sync();
      assert.equal((await card()).status, 'open');
      const admin = await db.one('SELECT id FROM admin_users LIMIT 1');
      await area.setStatus(row.id, 'beantwortet', admin && admin.id);
      assert.ok((await rowOf('ok')).answered_at);
      await tasks.sync();
      assert.equal((await card()).status, 'done');
      await db.query(`DELETE FROM admin_actions WHERE entity_type = 'partner_inquiry' AND entity_id = $1`, [row.id]);
    });

    await t.test('Fehler am Feld, Eingaben bleiben; Honeypot speichert nichts', async () => {
      const r = await post('/partner/camps', { ...good, group: 'camp', email: 'falsch', company: 'Camp <b>X</b>', confirm: '' }, '10.0.0.2');
      assert.equal(r.status, 422);
      assert.match(r.html, /id="e-email"/);
      assert.match(r.html, /id="e-confirm"/);
      assert.match(r.html, /value="Camp &lt;b&gt;X&lt;\/b&gt;"/);
      const hp = await post('/partner/hotels', { ...good, email: mail('bot'), company_url: 'https://spam.example' }, '10.0.0.2');
      assert.equal(hp.status, 303);
      assert.equal(await rowOf('bot'), null);
    });

    await t.test('Admin: verknüpfen, lösen, anlegen, Kontakt übernehmen', async () => {
      const links = require('../src/services/partner-links');
      const crm = require('../src/services/crm');
      const admin = (await db.one('SELECT id FROM admin_users LIMIT 1') || {}).id || null;
      const make = (n, o = {}) => area.create({ site, content, form: area.validate({ ...good, email: mail(n), phone: '+49 170 123456', ...o }, content).form, origin: null, source: 'direkt', ip: '10.0.0.4' });
      const made = {};
      try {
        const row = await make('link', { company: 'Partner Testhotel' });
        assert.equal(row.name, 'Anna Beispiel');
        const company = await db.one('SELECT id FROM crm_companies WHERE entity_id = $1', [hotel.id]);
        assert.ok((await links.suggestions(row)).some((c) => c.id === company.id));
        assert.ok((await links.search('Partner Testh')).some((c) => c.id === company.id));
        assert.deepEqual(await links.search('%%'), []);
        await assert.rejects(links.takeContact(row.id, { last_name: 'Beispiel' }, admin), /zuerst einen Betrieb/);
        await links.link(row.id, company.id, admin);
        let i = await area.get(row.id);
        assert.deepEqual([i.entity_id, i.company_id, i.crm_company_id], [hotel.id, company.id, null]);
        await links.takeContact(row.id, { first_name: 'Anna', last_name: 'Beispiel', email: mail('link'), phone: row.phone }, admin);
        const k = await links.contactOf(await area.get(row.id));
        made.contact = k.id;
        const contact = await crm.contact(k.id);
        assert.deepEqual([contact.company_id, contact.phone, contact.email_consent], [company.id, '+49 170 123456', 'none']);
        assert.match(contact.source, /^Partneranfrage vom \d\d\.\d\d\.\d{4}$/);
        await assert.rejects(links.takeContact(row.id, { last_name: 'Beispiel' }, admin), /schon im CRM/);
        await links.unlink(row.id, admin);
        i = await area.get(row.id);
        assert.deepEqual([i.company_id, i.linked_at], [null, null]);

        const camp = await make('camp', { group: 'camp', company: 'Partner Testcamp' });
        await assert.rejects(links.createCompany(camp.id, { art: 'camp', name: 'Partner Testcamp', website: '' }, admin), /Website/);
        await links.createCompany(camp.id, { art: 'camp', name: 'Partner Testcamp', city: 'Darmstadt', website: 'partner-test-camp.example' }, admin);
        i = await area.get(camp.id);
        made.provider = i.camp_provider_id;
        const p = await db.one('SELECT status, seat, name FROM camp_providers WHERE id = $1', [i.camp_provider_id]);
        assert.deepEqual(p, { status: 'draft', seat: 'Darmstadt', name: 'Partner Testcamp' });
        assert.equal(i.company_name, 'Partner Testcamp');
        await assert.rejects(links.createCompany(camp.id, { art: 'camp', name: 'X', website: 'x.example' }, admin), /schon verknüpft/);

        const other = await make('sonst', { group: 'kooperation' });
        const kind = await db.one('SELECT id FROM crm_kinds WHERE source IS NULL LIMIT 1');
        await links.createCompany(other.id, { art: kind.id, name: 'Partner Testverband', city: 'Mainz' }, admin);
        i = await area.get(other.id);
        made.company = i.crm_company_id;
        assert.deepEqual([i.company_name, i.company_id], ['Partner Testverband', i.crm_company_id]);

        const neu = await make('neu');
        await assert.rejects(links.createCompany(neu.id, { art: 'objekt', name: 'Partner Neuhotel', city: 'Palma', website: 'partner-neu.example' }, admin), /Land/);
        if (admin) {
          await links.createCompany(neu.id, { art: 'objekt', name: 'Partner Neuhotel', city: 'Palma', country: 'ES', website: 'partner-neu.example' }, admin);
          i = await area.get(neu.id);
          made.submission = i.submission_id;
          assert.ok(i.submission_id && !i.company_id);
          await db.query('UPDATE submissions SET entity_id = $2 WHERE id = $1', [i.submission_id, hotel.id]);
          assert.equal((await area.get(neu.id)).company_id, company.id);
        }
      } finally {
        if (made.contact) await db.query('DELETE FROM crm_contacts WHERE id = $1', [made.contact]);
        if (made.submission) await db.query('DELETE FROM submissions WHERE id = $1', [made.submission]);
        if (made.provider) await db.query('DELETE FROM camp_providers WHERE id = $1', [made.provider]);
        if (made.company) await db.query('DELETE FROM crm_companies WHERE id = $1', [made.company]);
        await db.query(`DELETE FROM admin_actions WHERE action LIKE 'partner_inquiry.%'`);
      }
    });

    await t.test('Mailausfall verliert keine Anfrage und steht im Admin', async () => {
      const row = await area.create({ site, content, form: area.validate({ ...good, email: mail('ausfall') }, content).form, origin: null, source: 'direkt', ip: '10.0.0.3' });
      const err = console.error;
      console.error = () => {};
      try { await area.notify(row, site, { send: async ({ template }) => { if (template === 'partner-received') throw new Error('SMTP weg'); return false; } }); } finally { console.error = err; }
      assert.equal((await area.get(row.id)).mail_missing.length, 2);
    });

    await t.test('Rate-Limit: 429 mit erhaltenen Eingaben', async () => {
      let last;
      for (let i = 0; i < 11; i += 1) last = await post('/partner/hotels', { ...good, email: 'falsch', last_name: 'Bleibt Stehen' }, '10.0.0.9');
      assert.equal(last.status, 429);
      assert.match(last.html, /value="Bleibt Stehen"/);
    });

    await t.test('Alte Anbieterseite leitet weiter', async () => {
      const p = await db.one(`SELECT id, slug FROM camp_providers WHERE status = 'active' AND site_id = $1 LIMIT 1`, [site.id]);
      assert.deepEqual([(await get('/trainingscamp/fuer-anbieter')).status, (await get('/trainingscamp/fuer-anbieter')).location], [301, '/partner/camps']);
      if (p) assert.equal((await get(`/trainingscamp/fuer-anbieter?anbieter=${p.id}`)).location, `/partner/camps?anbieter=${p.slug}`);
    });

    await t.test('Zweite Site ohne Partnerinhalte: 404', async () => {
      const other = { ...site, id: '00000000-0000-0000-0000-000000000000', code: 'partner-test-site' };
      const express = require('express');
      const mini = express();
      mini.use((req, res, next) => { req.site = other; next(); });
      mini.use('/', require('../src/routes/partner-area'));
      mini.use((req, res) => res.status(404).send('nicht gefunden'));
      const s2 = mini.listen(0, '127.0.0.1');
      await new Promise((r) => s2.once('listening', r));
      try {
        for (const p of ['/partner', '/partner/hotels', '/partner/camps', '/partner/kooperation']) assert.equal((await fetch(`http://127.0.0.1:${s2.address().port}${p}`)).status, 404, p);
      } finally { s2.close(); }
    });

    await t.test('Löschjob: nach 12 Monaten weg, mit laufender Vereinbarung bleibt sie, IP-Hash nach 30 Tagen', async () => {
      const add = async (n, months, entityId = null) => db.query(
        `INSERT INTO partner_inquiries (site_id, group_key, name, email, company, confirm_text, confirm_version, ip_hash, entity_id, created_at, updated_at)
         VALUES ($1, 'hotel', 'T', $2, 'T', 'x', 'x', 'hash', $3, now() - make_interval(months => $4), now() - make_interval(months => $4))`, [site.id, mail(n), entityId, months]);
      await add('alt', 13); await add('jung', 11); await add('vertrag', 13, hotel.id);
      const company = await db.one('SELECT id FROM crm_companies WHERE entity_id = $1', [hotel.id]);
      assert.ok(company, 'Betrieb zum Hotel');
      const a = await db.one(`INSERT INTO crm_agreements (company_id, model, agreed_on, proof, review_on) VALUES ($1, 'partner', '2026-01-01', 'Test', '2027-01-01') RETURNING id`, [company.id]);
      try {
        await retention.run();
        assert.equal(await rowOf('alt'), null);
        assert.equal((await rowOf('jung')).ip_hash, null);
        assert.ok(await rowOf('vertrag'));
        await db.query('UPDATE crm_agreements SET ended_on = CURRENT_DATE WHERE id = $1', [a.id]);
        await retention.run();
        assert.equal(await rowOf('vertrag'), null);
      } finally { await db.query('DELETE FROM crm_agreements WHERE id = $1', [a.id]); }
    });

    await t.test('Reihenfolge und Score sind mit und ohne Anfragen gleich', async () => {
      const order = await listOrder();
      assert.equal(JSON.stringify(await scores()), before);
      await clean();
      assert.equal(await listOrder(), order);
      assert.equal(JSON.stringify(await scores()), before);
    });
  } finally {
    await clean();
    await removeHotel();
    server.close();
    await db.pool.end();
  }
});
