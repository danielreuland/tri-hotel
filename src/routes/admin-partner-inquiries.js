// Admin: Partneranfragen von der Seite „Für Partner“ – Liste, Detailseite, Status (Eingang → Partneranfragen).
const express = require('express');
const area = require('../services/partner-area');
const { requireAdmin } = require('../middleware/context');

const router = express.Router();
router.use(requireAdmin);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.get('/', wrap(async (req, res) => {
  const content = area.contentFor(req.site);
  const groups = content ? content.groups : [];
  const status = area.STATUS[req.query.status] ? req.query.status : null;
  const group = groups.some((g) => g.key === req.query.gruppe) ? req.query.gruppe : null;
  const rows = await area.list({ status, group });
  res.render('admin/partner-inquiries', { title: 'Partneranfragen', rows, groups, status, group, STATUS: area.STATUS, released: Boolean(content && content.released) });
}));

router.get('/:id', wrap(async (req, res, next) => {
  const row = UUID_RE.test(req.params.id) ? await area.get(req.params.id) : null;
  if (!row) return next();
  res.render('admin/partner-inquiry', { title: 'Partneranfrage', i: row, STATUS: area.STATUS, flash: req.query.ok ? 'Status gespeichert' : null });
}));

router.post('/:id/status', wrap(async (req, res, next) => {
  if (!UUID_RE.test(req.params.id) || !area.STATUS[req.body.status]) return next();
  if (!(await area.setStatus(req.params.id, req.body.status, req.session.admin.id))) return next();
  res.redirect(303, `/admin/partneranfragen/${req.params.id}?ok=1`);
}));

module.exports = router;
