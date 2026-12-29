// „Für Partner“: Angebote mit Preisen und unverbindliche Anfrage (/partner, /partner/<gruppe>). Inhalte: services/partner-area.js.
// (Buchungslinks zu Partnerprogrammen liegen in routes/partners.js.)
const express = require('express');
const rateLimit = require('express-rate-limit');
const area = require('../services/partner-area');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Gruppe aus der Adresse; /partner startet mit der ersten
function load(req, res, next) {
  const content = area.contentFor(req.site);
  if (!content) return next('route');
  const group = req.params.group === undefined ? content.groups[0] : area.groupBySlug(content, req.params.group);
  if (!group) return next('route');
  req.partner = { content, group };
  next();
}

// Adresse einer Gruppe mit Herkunft und Angebot (nur geprüfte Werte)
function hrefFor(group, { origin = null, source = 'direkt', offer = null, hash = '' } = {}) {
  const q = new URLSearchParams();
  if (origin && origin.kind === 'entity' && group.key === 'hotel') q.set('hotel', origin.slug);
  if (origin && origin.kind === 'camp_provider' && group.key === 'camp') q.set('anbieter', origin.slug);
  if (source !== 'direkt') q.set('von', source);
  if (offer) q.set('angebot', offer);
  const s = q.toString();
  return `/partner/${group.slug}${s ? `?${s}` : ''}${hash}`;
}

function render(req, res, { form, errors = {}, origin, source, sent = false, status = 200 }) {
  const { content, group } = req.partner;
  res.status(status).render('public/partner', {
    title: group.title, description: group.description, canonical: `${res.locals.siteUrl}/partner/${group.slug}`,
    noindex: !content.released || sent, fullWidth: true, ownHeader: 'partner-header', ownFooter: 'partner-footer',
    c: content, group, form, errors, origin, source, sent, LIMITS: area.LIMITS,
    offer: area.offerOf(content, form.offer),
    href: (g, opts = {}) => hrefFor(g, { origin, source, ...opts }),
    scripts: ['/static/js/site.js', '/static/js/partner.js'],
  });
}

const show = wrap(async (req, res) => {
  const { content, group } = req.partner;
  const origin = await area.originOf({ site: req.site, ranking: req.hostRanking, group, hotel: req.query.hotel, anbieter: req.query.anbieter });
  const offer = area.offerOf(content, req.query.angebot);
  render(req, res, {
    origin, source: area.sourceOf(req.query.von), sent: req.query.gesendet === '1',
    form: { company: origin ? origin.company : '', city: origin ? origin.city : '', group: group.key, offer: offer ? offer.key : null },
  });
});

const readPost = wrap(async (req, res, next) => {
  const { content, group } = req.partner;
  const b = req.body || {};
  const origin = await area.originOf({ site: req.site, ranking: req.hostRanking, group, hotel: b.hotel, anbieter: b.anbieter });
  req.partner = { ...req.partner, origin, source: area.sourceOf(b.von), ...area.validate(b, content) };
  next();
});

const limiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (req, res) => render(req, res, { ...req.partner, errors: { form: 'Von Ihrem Anschluss kamen gerade viele Anfragen. Bitte versuchen Sie es in einer Stunde noch einmal.' }, status: 429 }),
});

const submit = wrap(async (req, res) => {
  const { content, group, origin, source, form, errors } = req.partner;
  const target = area.groupByKey(content, form.group) || group;
  const q = new URLSearchParams({ gesendet: '1', ...(source !== 'direkt' ? { von: source } : {}) });
  const done = `/partner/${target.slug}?${q}#anfrage`;
  if (req.body.company_url) return res.redirect(303, done); // Honeypot
  if (Object.keys(errors).length) return render(req, res, { form, errors, origin, source, status: 422 });
  const row = await area.create({ site: req.site, content, form, origin, source, ip: req.ip });
  // Die Anfrage ist gespeichert; der Versand läuft weiter, ohne den Besucher warten zu lassen
  area.notify(row, req.site).catch((err) => console.error('[partneranfrage]', err.message));
  res.redirect(303, done);
});

router.get(['/partner', '/partner/:group'], load, show);
router.post(['/partner', '/partner/:group'], load, readPost, limiter, submit);

module.exports = router;
module.exports.hrefFor = hrefFor;
