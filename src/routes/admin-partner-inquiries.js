// Admin: Partneranfragen von der Seite „Für Partner“ – Liste, Detailseite, Status, Betrieb und Kontakt (Eingang → Partneranfragen).
const express = require('express');
const db = require('../db');
const area = require('../services/partner-area');
const links = require('../services/partner-links');
const crm = require('../services/crm');
const { requireAdmin } = require('../middleware/context');

const router = express.Router();
router.use(requireAdmin);
const COUNTRY = new Map(require('../lib/countries'));
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MESSAGES = { status: 'Status gespeichert', verknuepft: 'Betrieb verknüpft', geloest: 'Verknüpfung gelöst', angelegt: 'Betrieb angelegt und verknüpft', kontakt: 'Kontakt ins CRM übernommen' };

router.get('/', wrap(async (req, res) => {
  const content = area.contentFor(req.site);
  const groups = content ? content.groups : [];
  const status = area.STATUS[req.query.status] ? req.query.status : null;
  const group = groups.some((g) => g.key === req.query.gruppe) ? req.query.gruppe : null;
  const rows = await area.list({ status, group });
  res.render('admin/partner-inquiries', { title: 'Partneranfragen', rows, groups, status, group, STATUS: area.STATUS, released: Boolean(content && content.released) });
}));

// draft/contactDraft: Eingaben nach einem Fehler, damit nichts neu getippt werden muss
async function show(req, res, next, { draft = null, contactDraft = null, error = null } = {}) {
  const row = UUID_RE.test(req.params.id) ? await area.get(req.params.id) : null;
  if (!row) return next();
  const open = !row.company_id && !row.submission_id;
  const q = open && typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const [suggestions, found, kinds, contact, ranking] = await Promise.all([
    open ? links.suggestions(row) : [], links.search(q), crm.kinds(), links.contactOf(row),
    db.one('SELECT entity_label_sg FROM rankings WHERE site_id = $1 ORDER BY is_default DESC, created_at LIMIT 1', [row.site_id]),
  ]);
  res.status(error ? 422 : 200).render('admin/partner-inquiry', {
    title: 'Partneranfrage', countryName: (code) => COUNTRY.get(String(code || '').trim()) || code || null, i: row, STATUS: area.STATUS, SALUTATIONS: crm.SALUTATIONS, q, suggestions, found, contact, draft, contactDraft, error,
    kinds: kinds.filter((k) => !k.source), objectLabel: ranking ? ranking.entity_label_sg : null, flash: MESSAGES[req.query.ok] || null,
  });
}
router.get('/:id', wrap((req, res, next) => show(req, res, next)));

// Eigene Meldungen sind einfache Fehler und erscheinen auf der Seite; Datenbank- und Programmfehler gehen ins Protokoll
const action = (key, hash, fn, keep = () => ({})) => wrap(async (req, res, next) => {
  if (!UUID_RE.test(req.params.id)) return next();
  try {
    await fn(req.params.id, req.body, req.session.admin.id);
  } catch (err) {
    if (err.code || err.constructor !== Error) throw err;
    return show(req, res, next, { error: err.message, ...keep(req.body) });
  }
  res.redirect(303, `/admin/partneranfragen/${req.params.id}?ok=${key}${hash}`);
});
router.post('/:id/verknuepfen', action('verknuepft', '#betrieb', (id, b, a) => links.link(id, b.company_id, a)));
router.post('/:id/loesen', action('geloest', '#betrieb', (id, b, a) => links.unlink(id, a)));
router.post('/:id/anlegen', action('angelegt', '#betrieb', links.createCompany, (b) => ({ draft: { name: '', city: '', website: '', ...b } })));
router.post('/:id/kontakt', action('kontakt', '#kontakt', links.takeContact, (b) => ({ contactDraft: b })));

router.post('/:id/status', wrap(async (req, res, next) => {
  if (!UUID_RE.test(req.params.id) || !area.STATUS[req.body.status]) return next();
  if (!(await area.setStatus(req.params.id, req.body.status, req.session.admin.id))) return next();
  res.redirect(303, `/admin/partneranfragen/${req.params.id}?ok=status`);
}));

module.exports = router;
