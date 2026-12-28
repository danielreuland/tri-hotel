// Trainingscamps: Ratgeber-Seite (inhaltlich je Site unter views/sites/<code>/trainingscamp.ejs),
// neutrale Anbieterliste mit Filtern, Anbieterprofile, gezählte Weiterleitung.
const express = require('express');
const fs = require('fs');
const path = require('path');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const camps = require('../services/camps');
const leads = require('../services/leads');
const seo = require('../lib/seo');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const SITES_DIR = path.join(__dirname, '..', 'views', 'sites');
// Ranking der Seite: öffentlich nur dessen Camp-Anbieter (Triathlon und Fitness-Racing getrennt, Migration 143)
const rid = (req) => (req.hostRanking ? req.hostRanking.id : null);

// Ratgeber-Inhalt der Site (Vorlage + Metadaten); ohne Vorlage gibt es die Seite für diese Site nicht
function guideFor(site) {
  if (!site || !/^[a-z0-9-]+$/.test(site.code)) return null;
  const tpl = path.join(SITES_DIR, site.code, 'trainingscamp.ejs');
  if (!fs.existsSync(tpl)) return null;
  const metaFile = path.join(SITES_DIR, site.code, 'trainingscamp.json');
  const meta = fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : {};
  return { view: `sites/${site.code}/trainingscamp`, meta };
}

function faqLd(faq) {
  return {
    '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
}

router.get('/trainingscamp', wrap(async (req, res, next) => {
  const guide = guideFor(req.site);
  if (!guide) return next();
  const filters = camps.parseFilters(req.query);
  const [providers, all] = await Promise.all([camps.list(req.site.id, filters, { rankingId: rid(req) }), filters.active ? camps.list(req.site.id, {}, { rankingId: rid(req) }) : null]);
  const regions = await camps.regions(req.site.id, all || providers); // Auswahl aus allen Anbietern, nicht nur den gefilterten
  const siteUrl = res.locals.siteUrl;
  const m = guide.meta;
  // {anbieter} = Zahl der Anbieter, {saison} = Saisonjahr (ab season_from_month, Standard Oktober, das nächste Jahr)
  const saison = String(seo.seasonYear(new Date(), Number(m.season_from_month) || 10));
  const fill = (t) => String(t || '').replace(/\{anbieter\}/g, String((all || providers).length)).replace(/\{saison\}/g, saison);
  res.render(guide.view, {
    title: fill(m.title) || 'Trainingscamp', heading: fill(m.h1) || fill(m.title) || 'Trainingscamp', description: fill(m.description), canonical: `${siteUrl}/trainingscamp`,
    ogImage: m.og ? `${siteUrl}/og/trainingscamp.png` : undefined,
    noindex: filters.active, // gefilterte Ansichten nicht indexieren
    jsonLd: [
      seo.breadcrumbLd([{ name: req.site.name, url: `${siteUrl}/` }, { name: m.breadcrumb || 'Trainingscamp', url: `${siteUrl}/trainingscamp` }]),
      ...(m.faq && m.faq.length ? [faqLd(m.faq)] : []),
    ],
    faq: m.faq || [], providers, regions, filters, MODELS: camps.MODELS, FLAGS: camps.FLAGS, flag: camps.flag,
  });
}));

// Vorschaubild beim Teilen (Texte aus der Site-Vorlage trainingscamp.json → og)
router.get('/og/trainingscamp.png', wrap(async (req, res, next) => {
  const guide = guideFor(req.site);
  if (!guide || !guide.meta.og) return next();
  const n = String((await camps.list(req.site.id, {}, { rankingId: rid(req) })).length);
  const t = (x) => String(x || '').replace(/\{anbieter\}/g, n);
  const buf = await require('../services/og').png({ eyebrow: t(guide.meta.og.eyebrow), title: t(guide.meta.og.title), subtitle: t(guide.meta.og.subtitle), site: req.site });
  res.set('Cache-Control', 'public, max-age=86400').type('png').send(buf);
}));

async function renderProvider(req, res, p, extra = {}) {
  const hotels = await camps.hotelsOf(p.id, req.hostRanking ? req.hostRanking.id : null);
  const siteUrl = res.locals.siteUrl;
  const canonical = `${siteUrl}/trainingscamp/anbieter/${p.slug}`;
  // Anfrageformular nur bei Anbietern mit Vereinbarung; Hotel aus ?hotel=<entity-id> vorauswählen
  const pre = /^[0-9a-f-]{36}$/.test(req.query.hotel || '') ? req.query.hotel : '';
  res.status(extra.leadErrors && extra.leadErrors.length ? 422 : 200).render('public/camp-provider', {
    leadForm: p.lead_active ? { months: leads.months(), LEVELS: leads.LEVELS, consent: leads.consentText(p), form: { entity_id: pre }, errors: [], ...(extra.lead || {}) } : null,
    leadErrors: extra.leadErrors || [],
    title: `${p.name}: Camps, Preise und Hotels`,
    description: `${p.name}${p.destinations.length ? ` – Camps in ${p.destinations.slice(0, 4).join(', ')}` : ''}: Leistungen, Preisbeispiele und Hotels im Überblick. Neutral, ohne bezahlte Platzierung.`,
    canonical,
    noindex: !camps.indexable(p),
    jsonLd: [seo.breadcrumbLd([
      { name: req.site.name, url: `${siteUrl}/` }, { name: 'Trainingslager', url: `${siteUrl}/trainingscamp` }, { name: p.name, url: canonical },
    ])],
    p, hotels, MODELS: camps.MODELS, FLAGS: camps.FLAGS, HOTEL_VALUES: camps.HOTEL_VALUES, FLIGHT_VALUES: camps.FLIGHT_VALUES, flag: camps.flag,
  });
}

router.get('/trainingscamp/anbieter/:slug', wrap(async (req, res, next) => {
  if (!guideFor(req.site)) return next();
  const p = await camps.bySlug(req.site.id, req.params.slug, rid(req));
  if (!p) return next();
  await renderProvider(req, res, p);
}));

// ---------- Anfrage an einen Camp-Anbieter (Baustein B) ----------

const leadLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });

router.post('/trainingscamp/anbieter/:slug/anfrage', leadLimiter, wrap(async (req, res, next) => {
  if (!guideFor(req.site)) return next();
  const p = await camps.bySlug(req.site.id, req.params.slug, rid(req));
  if (!p || !p.lead_active) return next();
  const done = `/trainingscamp/anbieter/${p.slug}/anfrage/danke`;
  if (req.body.company_url) return res.redirect(303, done); // Honeypot
  const hotels = await camps.hotelsOf(p.id, req.hostRanking ? req.hostRanking.id : null);
  const { errors, data } = leads.validate(req.body, p, hotels);
  if (!errors.length && (await leads.recentCountByIp(req.ip)) >= 5) errors.push('Zu viele Anfragen in kurzer Zeit. Bitte versuch es morgen noch einmal.');
  if (errors.length) return renderProvider(req, res, p, { leadErrors: errors, lead: { form: req.body } });
  if (!(await leads.isDuplicate(p.id, data.email))) await leads.create({ provider: p, site: req.site, data, ip: req.ip });
  res.redirect(303, done);
}));

router.get('/trainingscamp/anbieter/:slug/anfrage/danke', wrap(async (req, res, next) => {
  const p = req.site && (await camps.bySlug(req.site.id, req.params.slug, rid(req)));
  if (!p) return next();
  res.render('public/lead-done', { title: 'Anfrage gesendet', noindex: true, provider: p, status: 'sent' });
}));

router.get('/anfrage-bestaetigen/:token', wrap(async (req, res) => {
  const r = await leads.verify(req.params.token);
  const provider = r.lead ? await db.one('SELECT name, slug FROM camp_providers WHERE id = $1', [r.lead.provider_id]) : null;
  res.render('public/lead-done', { title: 'Anfrage bestätigt', noindex: true, provider, status: r.status });
}));

// Klick auf einen Anbieter-Link unserer Seiten (Beacon aus public/js/site.js), nur Anzahl je Tag
router.post('/go/camp/:slug/klick', wrap(async (req, res) => {
  const p = req.site && /^[a-z0-9-]+$/.test(req.params.slug) && (await camps.bySlug(req.site.id, req.params.slug, rid(req)));
  const partners = require('../services/partners');
  if (p && partners.countable(req, `camp/${req.params.slug}`)) await camps.countClick(p.id, partners.clickSource({ referer: req.get('referer') }));
  res.set('Cache-Control', 'no-store');
  res.status(204).end();
}));

// Gezählte Weiterleitung zum Anbieter (nur Anzahl je Tag, keine personenbezogenen Daten)
router.get('/go/camp/:slug', wrap(async (req, res, next) => {
  const p = req.site && (await camps.bySlug(req.site.id, req.params.slug, rid(req)));
  if (!p) return next();
  // Bots und Vorschau-Abrufe nicht zählen
  // Gezählt wird per Beacon (POST …/klick); hier nur Links von außen mit ?von=, siehe routes/partners.js
  if (req.query.von && require('../services/partners').countable(req, `camp/${req.params.slug}`)) await camps.countClick(p.id, require('../services/partners').clickSource({ von: req.query.von, referer: req.get('referer') }));
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.redirect(302, camps.outboundUrl(p, req.site.primary_domain));
}));

// ---------- Für Camp-Anbieter ----------

// Frühere Seite mit eigenem Formular: gehört jetzt zum Partnerbereich (B-96). Alte Links mit Anbieter-ID bleiben gültig.
router.get('/trainingscamp/fuer-anbieter', wrap(async (req, res, next) => {
  if (!res.locals.partnerArea) return next();
  const id = String(req.query.anbieter || '');
  const p = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? await db.one(`SELECT slug FROM camp_providers WHERE id = $1 AND site_id = $2 AND status = 'active'`, [id, req.site.id]) : null;
  res.redirect(301, `/partner/camps${p ? `?anbieter=${p.slug}` : ''}`);
}));

module.exports = router;
