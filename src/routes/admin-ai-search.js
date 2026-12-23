// Admin: KI-Suche – Schalter, eigenes Budget, Grenze je Besucher, Datenschutztext und Reisedaten-Regel je Partnerprogramm.
const express = require('express');
const db = require('../db');
const config = require('../config');
const llm = require('../lib/llm');
const service = require('../services/ai-search');
const partners = require('../services/partners');
const { logAction } = require('../lib/audit');
const { requireAdmin } = require('../middleware/context');

const router = express.Router();
router.use(requireAdmin);
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const back = (kind, msg) => `/admin/ki-suche?${kind}=${encodeURIComponent(msg)}`;

// Regel „checkin={checkin}&…“: nur Parameterpaare mit bekannten Platzhaltern, mindestens An- und Abreise bzw. Nächte
function checkDateParams(raw) {
  const v = String(raw || '').trim().replace(/^[?&]+/, '');
  if (!v) return { value: null };
  if (v.length > 300 || !/^[\w.[\]-]+=[\w.{}-]*(&[\w.[\]-]+=[\w.{}-]*)*$/.test(v)) return { error: 'Regel als Parameter schreiben, z. B. checkin={checkin}&checkout={checkout}.' };
  const used = [...v.matchAll(/\{([^}]*)\}/g)].map((m) => m[1]);
  if (used.some((k) => !['checkin', 'checkout', 'nights', 'adults'].includes(k))) return { error: 'Erlaubte Platzhalter: {checkin}, {checkout}, {nights}, {adults}.' };
  if (!used.includes('checkin') || !(used.includes('checkout') || used.includes('nights'))) return { error: 'Die Regel braucht {checkin} und dazu {checkout} oder {nights}.' };
  return { value: v };
}

router.get('/', wrap(async (req, res) => {
  const [settings, month, programs] = await Promise.all([service.settings(), service.spend(), partners.programs({ activeOnly: true })]);
  res.render('admin/ai-search', {
    title: 'KI-Suche', settings, month, limits: service.LIMITS, available: service.available(), model: llm.modelFor('search'), provider: config.llm.provider,
    programs: programs.filter((p) => partners.monetized(p)), flash: req.query.ok || null, error: req.query.fehler || null,
  });
}));

router.post('/', wrap(async (req, res) => {
  try {
    const r = await service.saveSettings({ on: req.body.on === '1', monthly_usd: req.body.monthly_usd, per_day: req.body.per_day, privacyOk: req.body.privacy_ok === '1' }, req.session.admin.id);
    await logAction(req.session.admin.id, 'setting', req.session.admin.id, 'set_ai_search', { old: r.before, new: r.after });
    res.redirect(back('ok', r.after.on ? 'Gespeichert – die KI-Suche ist öffentlich' : 'Gespeichert – die KI-Suche ist aus'));
  } catch (err) {
    res.redirect(back('fehler', err.message));
  }
}));

router.post('/reisedaten/:id', wrap(async (req, res, next) => {
  const p = UUID_RE.test(req.params.id) && await db.one('SELECT * FROM partner_programs WHERE id = $1', [req.params.id]);
  if (!p) return next();
  const rule = checkDateParams(req.body.date_params);
  const note = String(req.body.date_note || '').trim().slice(0, 300) || null;
  const enabled = req.body.date_enabled === '1';
  if (rule.error) return res.redirect(back('fehler', `${p.name}: ${rule.error}`));
  if (enabled && !rule.value) return res.redirect(back('fehler', `${p.name}: Ohne Regel lassen sich keine Reisedaten übergeben.`));
  if (enabled && !note) return res.redirect(back('fehler', `${p.name}: Bitte eintragen, wer die Reisedaten im Link wann erlaubt hat.`));
  if (enabled && !p.direct_link) return res.redirect(back('fehler', `${p.name}: Reisedaten gehen nur bei Programmen mit Direktlink.`));
  await db.query('UPDATE partner_programs SET date_params = $2, date_note = $3, date_enabled = $4, updated_at = now() WHERE id = $1', [p.id, rule.value, note, enabled]);
  await logAction(req.session.admin.id, 'partner_program', p.id, 'edit_partner_dates', {
    old: { params: p.date_params, enabled: p.date_enabled, note: p.date_note }, new: { params: rule.value, enabled, note },
  });
  res.redirect(back('ok', `${p.name}: ${enabled ? 'Reisedaten eingeschaltet' : 'gespeichert, Reisedaten aus'}`));
}));

module.exports = router;
module.exports.checkDateParams = checkDateParams;
