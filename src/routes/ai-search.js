// KI-Suche /ki-suche: Eingabe (GET), Auswertung des Texts (POST) und Ergebnis (GET mit erkannten Filtern).
// Der Text steht nie in der Adresse: POST liefert nur eine Adresse mit den erkannten Filtern. Solange die Suche nicht
// eingeschaltet ist, sehen sie nur angemeldete Admins (sonst 404).
const express = require('express');
const rateLimit = require('express-rate-limit');
const lib = require('../lib/ai-search');
const service = require('../services/ai-search');
const partners = require('../services/partners');
const seo = require('../lib/seo');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const PATH = '/ki-suche';

const MESSAGES = {
  empty: 'Bitte beschreib kurz, was du suchst.',
  off: 'Die KI-Suche ist gerade nicht verfügbar. Du kannst die Liste selbst filtern.',
  budget: 'Die KI-Suche macht bis zum Monatsende Pause. Du kannst die Liste selbst filtern.',
  failed: 'Das hat gerade nicht geklappt. Bitte versuche es noch einmal oder filtere die Liste selbst.',
  rate: 'Du hast heute schon viele Suchen gestartet. Bitte versuche es morgen wieder oder filtere die Liste selbst.',
};
const STATUS = { empty: 400, rate: 429, off: 503, budget: 503, failed: 503 };

const open = wrap(async (req, res, next) => {
  if (!req.hostRanking) return next('router');
  req.aiSearch = await service.settings();
  const admin = Boolean(req.session && req.session.admin);
  if (!req.aiSearch.on && !admin) return next('router');
  res.set('Cache-Control', 'no-store');
  next();
});

function renderAsk(req, res, { error = null, text = '' } = {}) {
  const r = req.hostRanking;
  const c = (r.content || {}).ai_search || {};
  res.status(error ? STATUS[error] : 200).render('public/ai-search', {
    title: `${r.entity_label_pl} per KI-Suche finden`, noindex: true, fullWidth: true, scripts: ['/static/js/ai-search.js'],
    ranking: r, content: r.content || {}, listHref: seo.listPath(r), preview: !req.aiSearch.on, maxText: lib.MAX_TEXT,
    ask: {
      label: c.label || 'Was suchst du?',
      placeholder: c.placeholder || `Wohin, wann und was ist dir bei ${r.entity_label_pl} wichtig?`,
      examples: Array.isArray(c.examples) ? c.examples.map(String).slice(0, 4) : [],
    },
    error: error ? MESSAGES[error] : null, text,
  });
}

function fail(req, res, code) {
  if (req.is('json')) return res.status(STATUS[code]).json({ error: MESSAGES[code] });
  renderAsk(req, res, { error: code, text: lib.cleanText(req.body.text) });
}

// Kostenpflichtig ist nur die Auswertung – die Grenze je Besucher (IP, nur im Arbeitsspeicher) gilt deshalb nur hier
const limiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000, limit: (req) => req.aiSearch.per_day, standardHeaders: 'draft-7', legacyHeaders: false,
  skip: (req) => Boolean(req.session && req.session.admin) || !lib.cleanText(req.body.text), handler: (req, res) => fail(req, res, 'rate'),
});

// Übernimmt in dieser Trefferliste mindestens ein Anbieter die Reisedaten?
const datesPossible = (best) => [...best.values()].some(partners.takesDates);

router.post(PATH, open, limiter, wrap(async (req, res) => {
  const text = lib.cleanText(req.body.text);
  if (!text) return fail(req, res, 'empty');
  const ctx = await service.load(req.site, req.hostRanking);
  let state;
  try {
    ({ state } = await service.understand(text, req.hostRanking, ctx, { limitUsd: req.aiSearch.monthly_usd }));
  } catch (err) {
    if (!(err instanceof service.SearchError)) throw err;
    if (err.code === 'failed') console.error('[ki-suche] Auswertung fehlgeschlagen:', err.message);
    return fail(req, res, err.code);
  }
  // Tage und Personen nur weitergeben, wenn ein Anbieter sie übernehmen kann; genaue Tage sonst als offen zeigen
  if (state.arrival || state.nights || state.adults) {
    const best = await partners.bestLinks(lib.search(ctx.ranked, state, ctx));
    if (!datesPossible(best)) state = { ...state, open: state.arrival ? [...state.open, lib.DAYS_TOPIC] : state.open, arrival: null, nights: null, adults: null };
  }
  const url = `${PATH}?${lib.toQuery(state)}`;
  if (req.is('json')) return res.json({ url });
  res.redirect(303, url);
}));

router.get(PATH, open, wrap(async (req, res) => {
  if (!req.query.suche) return renderAsk(req, res);
  const r = req.hostRanking;
  const ctx = await service.load(req.site, r);
  const state = lib.fromQuery(req.query, ctx);
  // Reihenfolge = Score (listLive); alles Weitere liest nur, ändert sie nicht
  const hits = lib.search(ctx.ranked, state, ctx);
  const best = await partners.bestLinks(hits);
  const withDates = datesPossible(best);
  const trip = withDates ? lib.tripOf(state) : null;
  const href = (s) => `${PATH}?${lib.toQuery(s)}`;
  const linked = (list) => list.map((c) => ({ label: c.label, remove: href(c.remove), toggle: c.toggle ? href(c.toggle) : null }));
  const chips = lib.chips(state, ctx);
  const buttons = new Map();
  hits.forEach((e, i) => {
    const b = best.get(e.id);
    if (b) buttons.set(e.id, partners.buttonLink(b, e.slug, { placement: 'ki-suche', position: i + 1 }, trip));
  });
  const today = lib.isoDay(new Date());
  res.render('public/ai-search-result', {
    title: `${r.entity_label_pl}: Ergebnis der KI-Suche`, noindex: true, fullWidth: true, scripts: ['/static/js/ai-search.js'],
    ranking: r, listHref: seo.listPath(r), preview: !req.aiSearch.on,
    hits: hits.map((e) => ({ e, why: lib.reasons(e, state, ctx) })), total: ctx.ranked.length,
    chips: { regions: linked(chips.regions), months: linked(chips.months), must: linked(chips.must), wish: linked(chips.wish), open: chips.open },
    relax: hits.length < 3 ? lib.relaxations(ctx.ranked, state, ctx).map((v) => ({ label: v.label, count: v.count, href: href(v.state) })) : [],
    dates: withDates ? {
      trip, hidden: lib.toPairs(state, ['an', 'naechte', 'personen']), state, min: today, max: lib.addDays(today, lib.MAX_DAYS_AHEAD),
      reset: href({ ...state, arrival: null }), maxNights: lib.MAX_NIGHTS, maxAdults: lib.MAX_ADULTS,
      count: [...best.values()].filter(partners.takesDates).length,
    } : null,
    pbt: { variant: '', slot: true, list: '', placement: 'ki-suche', rankingSlug: r.slug, buttons, siteName: req.site ? req.site.name : '', scoreName: r.score_name, methodHref: res.locals.scorePath },
    entityPath: (e) => (r.is_default ? `/${r.entity_type}/${e.slug}` : `/rankings/${r.slug}/${e.slug}`),
  });
}));

module.exports = router;
module.exports.MESSAGES = MESSAGES;
