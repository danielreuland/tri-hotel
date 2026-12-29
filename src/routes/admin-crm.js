// Admin: CRM – Betriebe, Kontakte und Pipelines. Rechnet und speichert nichts, was Score oder Reihenfolge berührt (services/crm.js).
const express = require('express');
const crm = require('../services/crm');
const pipelines = require('../lib/crm-pipelines');
const { requireAdmin } = require('../middleware/context');

const router = express.Router();
router.use(requireAdmin);
const COUNTRIES = require('../lib/countries');
const postal = require('../lib/postal-address');
const COUNTRY = new Map(COUNTRIES);
router.use((req, res, next) => {
  res.locals.countryName = (code) => COUNTRY.get(String(code || '').trim()) || code || null;
  next();
});
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
router.param('id', (req, res, next, v) => (UUID_RE.test(v) ? next() : next('route')));

const str = (v, max = 100) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
// Rücksprung nur innerhalb des CRM; die Beschriftung ergibt sich aus der Adresse
const backPath = (v) => (/^\/admin\/crm\/(betriebe|kontakte|pipeline)([/?][A-Za-z0-9/?&=%._~+-]*)?$/.test(str(v, 500)) ? str(v, 500) : null);
function backLink(v, kinds, fallback) {
  const path = backPath(v);
  if (!path) return fallback;
  const p = path.match(/^\/admin\/crm\/pipeline\/([a-z0-9-]+)/);
  const kind = p && kinds.find((k) => k.slug === p[1]);
  if (kind) return { href: path, label: `Pipeline ${kind.label}` };
  if (/^\/admin\/crm\/betriebe\/[0-9a-f-]{36}/.test(path)) return { href: path, label: 'zum Betrieb', plain: true };
  if (/^\/admin\/crm\/kontakte\/[0-9a-f-]{36}/.test(path)) return { href: path, label: 'zum Kontakt', plain: true };
  return { href: path, label: path.startsWith('/admin/crm/kontakte') ? 'Kontakte' : 'Betriebe' };
}
const messages = (req) => ({ flash: req.query.ok || null, error: req.query.fehler || null });

// Formular ausführen und mit Rückmeldung zurück: fn liefert { to, ok }, Fehler landen als Hinweis auf derselben Seite
const action = (backOf, fn) => wrap(async (req, res) => {
  const go = (to, key, msg) => {
    const u = new URL(to, 'http://x');
    u.searchParams.set(key, msg);
    if (backPath(req.body.von)) u.searchParams.set('von', backPath(req.body.von));
    res.redirect(`${u.pathname}${u.search}${u.hash}`);
  };
  try {
    const r = await fn(req, req.session.admin.id);
    go(r.to || backOf(req), 'ok', r.ok);
  } catch (err) {
    // Eigene Meldungen sind einfache Fehler; Datenbank- und Programmfehler gehören ins Protokoll, nicht auf die Seite
    if (err.code || err.constructor !== Error) throw err;
    go(backOf(req), 'fehler', err.message);
  }
});
const toCompany = (req) => `/admin/crm/betriebe/${req.params.id}`;
const toContact = (req) => `/admin/crm/kontakte/${req.params.id}`;

router.get('/', (req, res) => res.redirect('/admin/crm/betriebe'));

// Von der Prüfansicht eines Objekts oder der Seite eines Camp-Anbieters zum Betrieb
router.get('/zu/:id', wrap(async (req, res, next) => {
  const id = await crm.companyIdOf(req.params.id);
  return id ? res.redirect(`/admin/crm/betriebe/${id}`) : next();
}));

// --- Betriebe ---------------------------------------------------------------------------------------------------------

router.get('/betriebe', wrap(async (req, res) => {
  const kinds = await crm.kinds();
  const art = kinds.some((k) => k.slug === req.query.art) ? req.query.art : null;
  const q = str(req.query.q);
  const anschrift = Object.hasOwn(postal.STATES, req.query.anschrift) ? req.query.anschrift : null;
  res.render('admin/crm-companies', { title: 'Betriebe', kinds, art, q, anschrift, ADDRESS_STATES: postal.STATES, ...(await crm.listCompanies({ kind: art, q, address: anschrift })), self: req.originalUrl, scripts: ['/static/js/crm.js'], ...messages(req) });
}));

const listBack = () => '/admin/crm/betriebe';
router.post('/betriebe', action(listBack, async (req, admin) => ({ to: `/admin/crm/betriebe/${await crm.addCompany(req.body, admin)}`, ok: 'Betrieb angelegt' })));
router.post('/betriebsarten', action(listBack, async (req, admin) => { await crm.addKind(req.body.label, admin); return { ok: 'Betriebsart angelegt' }; }));
router.post('/betriebsarten/:id/entfernen', action(listBack, async (req, admin) => { await crm.removeKind(req.params.id, admin); return { ok: 'Betriebsart entfernt' }; }));

// Wohin der Knopf „Nächster Schritt“ führt: im Admin vorhandene Stelle oder ein Dialog auf dieser Seite
function stepAction(c, contacts) {
  const area = c.step && c.step.area;
  if (!area || c.step.wait) return null;
  // Wiedervorlage erst kurz vor dem Termin anbieten
  if (area === 'vereinbarung' && c.agreement && new Date(c.step.due) - Date.now() > 60 * 86400000) return null;
  const sub = c.submission_id ? `/admin/meldungen/${c.submission_id}` : null;
  const links = {
    anfragen: sub && `${sub}#anfragen`, fakten: sub && `${sub}#fakten`, bilder: sub && `${sub}#bilder`,
    postfach: '/admin/postfach?status=neu', profil: c.camp_provider_id && `/admin/camps/${c.camp_provider_id}`,
    stammdaten: sub && `${sub}#stammdaten`,
  };
  if (links[area]) return { href: links[area] };
  if (area === 'kontakt') {
    const k = contacts.find(crm.mayAdvertise);
    return k ? { href: `/admin/crm/kontakte/${k.id}` } : null;
  }
  return { dialog: area === 'vereinbarung' ? (c.agreement ? 'd-agreement-review' : 'd-agreement') : area === 'bestaetigt' ? 'd-confirmed' : 'd-contacted' };
}

router.get('/betriebe/:id', wrap(async (req, res, next) => {
  const c = await crm.company(req.params.id);
  if (!c) return next();
  const [kinds, contacts, history] = await Promise.all([crm.kinds(), crm.contactsOf(c.id), crm.history(c)]);
  const def = pipelines.PIPELINES[c.source] || null;
  const coop = contacts.find(crm.mayAdvertise);
  res.render('admin/crm-company', {
    title: c.name, c, kinds, countries: COUNTRIES, contacts, history, def, coop, fullName: crm.fullName, CONSENT: crm.CONSENT, SALUTATIONS: crm.SALUTATIONS, today: crm.todayBerlin(),
    go: stepAction(c, contacts), back: backLink(req.query.von, kinds, { href: '/admin/crm/betriebe', label: 'Betriebe' }), von: backPath(req.query.von) || '', scripts: ['/static/js/crm.js'], ...messages(req),
  });
}));

router.post('/betriebe/:id', action(toCompany, async (req, a) => { await crm.updateCompany(req.params.id, req.body, a); return { ok: 'Gespeichert' }; }));
router.post('/betriebe/:id/anschrift', action(toCompany, async (req, a) => { await crm.saveAddress(req.params.id, req.body, a); return { ok: 'Anschrift gespeichert und als geprüft markiert' }; }));
router.post('/betriebe/:id/eintrag', action(toCompany, async (req, a) => { await crm.addEvent(req.params.id, req.body, a); return { ok: 'Eingetragen' }; }));
router.post('/betriebe/:id/vereinbarung', action(toCompany, async (req, a) => {
  if (req.body.action === 'add') {
    await crm.addAgreement(req.params.id, req.body, a);
    return { ok: 'Vereinbarung eingetragen' };
  }
  await crm.changeAgreement(req.params.id, req.body, a);
  return { ok: req.body.action === 'end' ? 'Vereinbarung beendet' : 'Wiedervorlage um 12 Monate verschoben' };
}));
router.post('/betriebe/:id/abmeldung', action(toCompany, async (req, a) => {
  if (req.body.action === 'undo') {
    await crm.undoOptOut(req.params.id, req.body, a);
    return { ok: 'Abmeldung aufgehoben. Beendete Einwilligungen bleiben beendet.' };
  }
  await crm.optOut(req.params.id, req.body, a);
  return { ok: 'Abmeldung eingetragen, E-Mails sind gesperrt' };
}));
router.post('/betriebe/:id/kontakte', action(toCompany, async (req, a) => { await crm.addContact(req.params.id, req.body, a); return { ok: 'Kontakt hinzugefügt' }; }));

// --- Kontakte ---------------------------------------------------------------------------------------------------------

router.get('/kontakte', wrap(async (req, res) => {
  const filter = Object.hasOwn(crm.CONTACT_FILTERS, req.query.filter) ? req.query.filter : 'alle';
  const q = str(req.query.q);
  res.render('admin/crm-contacts', { title: 'Kontakte', filter, q, ...(await crm.listContacts({ q, filter })), FILTERS: crm.CONTACT_FILTERS, CONSENT: crm.CONSENT, fullName: crm.fullName, self: req.originalUrl, ...messages(req) });
}));

router.get('/kontakte/:id', wrap(async (req, res, next) => {
  const k = await crm.contact(req.params.id);
  if (!k) return next();
  const [kinds, c, others, related] = await Promise.all([crm.kinds(), crm.company(k.company_id), crm.contactsOf(k.company_id), crm.related(k.email)]);
  res.render('admin/crm-contact', {
    title: crm.fullName(k), k, c, others: others.filter((o) => o.id !== k.id), related, fullName: crm.fullName, CONSENT: crm.CONSENT, LEGAL_BASIS: crm.LEGAL_BASIS, SALUTATIONS: crm.SALUTATIONS,
    mayAdvertise: crm.mayAdvertise(k), today: crm.todayBerlin(), back: backLink(req.query.von, kinds, { href: '/admin/crm/kontakte', label: 'Kontakte' }), von: backPath(req.query.von) || '',
    scripts: ['/static/js/crm.js'], ...messages(req),
  });
}));

router.post('/kontakte/:id', action(toContact, async (req, a) => { await crm.updateContact(req.params.id, req.body, a); return { ok: 'Gespeichert' }; }));
router.post('/kontakte/:id/hauptkontakt', action(toContact, async (req, a) => { await crm.makePrimary(req.params.id, a); return { ok: 'Ist jetzt Hauptkontakt' }; }));
router.post('/kontakte/:id/einwilligung', action(toContact, async (req, a) => {
  if (req.body.action === 'grant') {
    await crm.grantConsent(req.params.id, req.body, a);
    return { ok: 'Einwilligung eingetragen' };
  }
  const objection = req.body.action === 'objection';
  await crm.endConsent(req.params.id, { objection }, a);
  return { ok: objection ? 'Widerspruch eingetragen, die Adresse ist gesperrt' : 'Einwilligung beendet' };
}));
router.post('/kontakte/:id/loeschen', action(toContact, async (req, a) => {
  const companyId = await crm.removeContact(req.params.id, { keepBlocked: req.body.block === 'on' }, a);
  return { to: `/admin/crm/betriebe/${companyId}`, ok: 'Kontakt gelöscht' };
}));
// Auskunft (Art. 15 DSGVO) als Datei; POST, weil die Erstellung protokolliert wird
router.post('/kontakte/:id/auskunft', wrap(async (req, res, next) => {
  const data = await crm.exportContact(req.params.id, req.session.admin.id);
  if (!data) return next();
  res.set({ 'Content-Disposition': `attachment; filename="auskunft-${crm.todayBerlin()}.json"`, 'Cache-Control': 'no-store' });
  res.type('application/json').send(JSON.stringify(data, null, 2));
}));

// --- Pipelines --------------------------------------------------------------------------------------------------------

router.get('/pipeline/:slug', wrap(async (req, res, next) => {
  const kind = (await crm.kinds()).find((k) => k.slug === req.params.slug && k.source);
  if (!kind) return next();
  const q = str(req.query.q);
  const schritt = str(req.query.schritt);
  const p = await crm.pipeline(kind, { stage: req.query.stufe, step: schritt || null, q });
  res.render('admin/crm-pipeline', { title: `Pipeline ${kind.label}`, kind, ...p, q, schritt, self: req.originalUrl, now: new Date(), ...messages(req) });
}));

module.exports = router;
