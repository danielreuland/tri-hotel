// robots.txt, sitemap.xml und Vorschaubilder (Open Graph) – je Site über den Host.
const express = require('express');
const fs = require('fs');
const path = require('path');
const db = require('../db');
const config = require('../config');
const rankings = require('../services/rankings');
const areas = require('../services/areas');
const areaTopics = require('../services/area-topics');
const topics = require('../services/topics');
const camps = require('../services/camps');
const regionText = require('../services/region-text');
const regionGuide = require('../services/region-guide');
const og = require('../services/og');
const scoring = require('../services/scoring');
const seo = require('../lib/seo');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

router.get('/robots.txt', (req, res) => {
  const lines = config.noindex
    ? ['User-agent: *', 'Disallow: /']
    : ['User-agent: *', 'Disallow: /admin', 'Disallow: /anfrage/', 'Disallow: /bestaetigen/', 'Disallow: /go/', '', `Sitemap: ${res.locals.siteUrl}/sitemap.xml`];
  res.type('text/plain').send(`${lines.join('\n')}\n`);
});

function xmlEsc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// Pfade eines Rankings: Standard-Ranking der Site liegt auf "/", weitere unter /rankings/<slug>
function basePath(ranking) {
  return ranking.is_default ? '' : `/rankings/${ranking.slug}`;
}

function entityPath(ranking, slug) {
  return ranking.is_default ? `/${ranking.entity_type}/${slug}` : `/rankings/${ranking.slug}/${slug}`;
}

// Jüngste Text-Änderung je Regions-/Länderseite: Map('region:<slug>' | 'land:<slug>' -> Datum)
async function areaTextDates(ranking, siteId) {
  const rows = await db.many(
    `SELECT 'region' AS type, g.slug, GREATEST(g.updated_at, t.updated_at) AS d FROM regions g LEFT JOIN region_texts t ON t.region_id = g.id WHERE g.site_id = $2
     UNION ALL SELECT page_type, slug, updated_at FROM page_seo WHERE ranking_id = $1
     UNION ALL SELECT 'land', country, updated_at FROM country_texts WHERE ranking_id = $1`, [ranking.id, siteId]);
  const map = new Map();
  for (const r of rows) {
    const slug = r.type === 'land' && /^[A-Z]{2}$/.test(r.slug) ? seo.countrySlug(r.slug) : r.slug;
    const key = `${r.type}:${slug}`;
    map.set(key, seo.latest([map.get(key), r.d]));
  }
  return map;
}

// Stand der Trainingscamp-Vorlage einer Site (Änderungszeit der Dateien, z. B. nach einem Deploy mit neuem Title)
function campGuideDates(site) {
  const dir = path.join(__dirname, '..', 'views', 'sites', site.code);
  return ['trainingscamp.json', 'trainingscamp.ejs'].map((f) => {
    try { return fs.statSync(path.join(dir, f)).mtime; } catch { return null; }
  });
}

router.get('/sitemap.xml', wrap(async (req, res) => {
  const site = req.site;
  const base = res.locals.siteUrl;
  const urls = [];
  const all = await db.many(`SELECT * FROM rankings WHERE site_id = $1 AND status = 'active' ORDER BY is_default DESC, name`, [site.id]);
  for (const ranking of all) {
    const bp = basePath(ranking);
    const live = await db.many(
      // Faktenwerte zählen über ihr Prüfdatum (checked_at wird bei jeder Wert-Änderung gesetzt und steht auf der Seite)
      `SELECT e.slug, GREATEST(e.updated_at, er.updated_at, (SELECT max(f.checked_at) FROM entity_facts f WHERE f.entity_id = e.id)) AS lastmod
         FROM entity_rankings er JOIN entities e ON e.id = er.entity_id
        WHERE er.ranking_id = $1 AND er.status = 'live' ORDER BY e.slug`,
      [ranking.id]
    );
    // Start und Liste ändern sich mit ihren Objekten, die Methodik mit dem Ranking
    const listMod = seo.latest([ranking.updated_at, ...live.map((e) => e.lastmod)]);
    urls.push({ loc: `${base}${bp || '/'}`, lastmod: listMod, priority: '1.0' });
    if (ranking.is_default) urls.push({ loc: `${base}${seo.listPath(ranking)}`, lastmod: listMod, priority: '0.9' });
    urls.push({ loc: `${base}${ranking.is_default ? res.locals.scorePath : `${bp}/methodik`}`, lastmod: seo.latest([ranking.updated_at]), priority: '0.5' });
    // Objektseiten: Daten, eigene Texte (entity_rankings) und Muster des Rankings (rankings.content → ranking.updated_at)
    for (const e of live) urls.push({ loc: `${base}${entityPath(ranking, e.slug)}`, lastmod: seo.latest([e.lastmod, ranking.updated_at]), priority: '0.8' });
    // Regionen und Länder nur, wenn genug Einträge (keine dünnen Seiten). Änderungsdatum auch bei Text-Änderungen:
    // Muster des Rankings, eigene Title/H1 (page_seo), Region selbst („auf/in …“, Einleitung), Redaktionstext
    const ov = await areas.overview(ranking, site.id);
    const textMods = await areaTextDates(ranking, site.id);
    const areaMod = (type, a) => seo.latest([a.lastmod, ranking.updated_at, textMods.get(`${type}:${a.slug}`)]);
    for (const r of ov.regions.filter((x) => x.indexable)) urls.push({ loc: `${base}${bp}/region/${r.slug}`, lastmod: areaMod('region', r), priority: '0.9' });
    // Themenseiten der Regionen (nur mit genug Treffern, sonst noindex)
    for (const { region: r, topic: t, count } of await areaTopics.listedForSite(ranking, site.id)) {
      if (!areaTopics.indexable(t, count)) continue;
      urls.push({ loc: `${base}/region/${r.slug}/${t.slug}`, lastmod: r.lastmod, priority: '0.7' });
    }
    for (const c of ov.countries.filter((x) => x.indexable)) urls.push({ loc: `${base}${bp}/land/${c.slug}`, lastmod: areaMod('land', c), priority: '0.7' });
  }
  // Übersicht der Trainingsregionen; Vergleiche nur mit Redaktionstext (alle anderen sind noindex)
  if (res.locals.regionGuide) {
    urls.push({ loc: `${base}/trainingsregionen`, priority: '0.9' });
    for (const p of await regionText.comparePairs(site.id)) {
      urls.push({ loc: `${base}/trainingsregionen/vergleich/${regionGuide.pairSlug(p.slugs)}`, lastmod: p.lastmod, priority: '0.6' });
    }
  }
  // Übersicht Ratgeber und Themen (nur ab 2 Einträgen sichtbar, sonst 404)
  if (req.hostRanking) {
    const topicList = await topics.forSite(site, req.hostRanking);
    if (topics.visible(topicList)) urls.push({ loc: `${base}/ratgeber`, lastmod: seo.latest(topicList.map((t) => t.lastmod)), priority: '0.6' });
    // „Für Partner“ erst nach Freigabe (released in partner.json)
    const partner = res.locals.partnerArea;
    if (partner && partner.released) for (const g of partner.groups) urls.push({ loc: `${base}/partner/${g.slug}`, priority: '0.5' });
  }
  // Ratgeber der Site (lastmod nur bei Inhaltsänderung)
  for (const g of await require('../services/guides').activeForSite(site.id)) {
    urls.push({ loc: `${base}/ratgeber/${g.slug}`, lastmod: g.content_changed_at, priority: '0.7' });
  }
  // „Über uns“-Seite der Site
  if (res.locals.aboutPath) urls.push({ loc: `${base}${res.locals.aboutPath}`, priority: '0.5' });
  // Trainingscamps (falls die Site die Seite hat)
  if (res.locals.campGuide) {
    // nur Profile mit ausreichend eigenem Text (die übrigen sind noindex)
    // nur Anbieter des Rankings der Seite (Migration 143)
    const cpAll = (await camps.list(site.id, {}, { rankingId: req.hostRanking ? req.hostRanking.id : null }))
      .map((p) => ({ slug: p.slug, summary: p.summary, updated_at: p.updated_at })).sort((a, b) => a.slug.localeCompare(b.slug));
    const cps = cpAll.filter(camps.indexable);
    // Übersicht: Vorlage der Site (Title/H1/Texte, Stand der Dateien) und die gelisteten Anbieter
    urls.push({ loc: `${base}/trainingscamp`, lastmod: seo.latest([...campGuideDates(site), ...cpAll.map((c) => c.updated_at)]), priority: '0.9' });
    for (const c of cps) urls.push({ loc: `${base}/trainingscamp/anbieter/${c.slug}`, lastmod: c.updated_at, priority: '0.6' });
  }
  const body = urls.map((u) => `  <url><loc>${xmlEsc(u.loc)}</loc>${u.lastmod ? `<lastmod>${new Date(u.lastmod).toISOString().slice(0, 10)}</lastmod>` : ''}<priority>${u.priority}</priority></url>`).join('\n');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`);
}));

async function sendPng(res, data) {
  const buf = await og.png(data);
  res.set('Cache-Control', 'public, max-age=86400').type('png').send(buf);
}

// Startseite
router.get('/og/start.png', wrap(async (req, res, next) => {
  const r = req.hostRanking;
  if (!r) return next();
  const content = r.content || {};
  await sendPng(res, { eyebrow: content.hero_eyebrow || r.score_name, title: content.hero_title || r.name, subtitle: `${r.name} · ${r.score_name} 0–100`, site: req.site });
}));

// Liste des Host-Rankings (z. B. /hotels)
router.get('/og/liste.png', wrap(async (req, res, next) => {
  const r = req.hostRanking;
  if (!r) return next();
  const { ranked } = await rankings.listLive(r);
  await sendPng(res, { eyebrow: `${r.score_name} · Ranking`, title: `${ranked.length} ${r.entity_label_pl} im Vergleich`, subtitle: `${r.name} · ${r.score_name} 0–100`, site: req.site });
}));

// Übersicht der Trainingsregionen
router.get('/og/trainingsregionen.png', wrap(async (req, res, next) => {
  const r = req.hostRanking;
  if (!r) return next();
  await sendPng(res, { eyebrow: 'Trainingsregionen', title: 'Trainingsregionen im Überblick', subtitle: `Klima, Wasser, Radrevier · ${r.entity_label_pl} nach ${r.score_name}`, site: req.site });
}));

// Methodik-Seite des Host-Rankings (/triscore)
router.get('/og/methodik.png', wrap(async (req, res, next) => {
  const r = req.hostRanking;
  if (!r) return next();
  const criteria = (await rankings.getCriteria(r.id)).filter((c) => c.active !== false);
  await sendPng(res, { eyebrow: `${r.score_name} · Methodik`, title: `So bewerten wir ${r.entity_label_pl}`,
    subtitle: `${criteria.length} Kriterien · offene Formel · 0–100`, site: req.site });
}));

// Region oder Land des Host-Rankings
router.get('/og/:kind(region|land)/:slug.png', wrap(async (req, res, next) => {
  const r = req.hostRanking;
  if (!r) return next();
  let area = null;
  if (req.params.kind === 'region') {
    const reg = await areas.region(req.site.id, req.params.slug);
    area = reg && areas.regionArea(reg);
  } else {
    const code = seo.countryFromSlug(req.params.slug);
    area = code && areas.countryArea(code);
  }
  if (!area) return next();
  const d = await areas.pageData(r, area, null);
  await sendPng(res, {
    eyebrow: `${r.score_name} · Ranking`, title: `${r.name} ${area.nameIn}`,
    subtitle: d.count ? `${d.count} geprüfte ${r.entity_label_pl}` : `Jetzt ${r.entity_label_pl} vorschlagen`, site: req.site,
  });
}));

// Objektseite des Host-Rankings, z. B. /og/hotel/hotel-mar-azul.png
router.get('/og/:type/:slug.png', wrap(async (req, res, next) => {
  const r = req.hostRanking;
  if (!r || req.params.type !== r.entity_type) return next();
  const entity = await db.one(`SELECT * FROM entities WHERE entity_type = $1 AND slug = $2`, [r.entity_type, req.params.slug]);
  const er = entity && (await db.one(`SELECT * FROM entity_rankings WHERE entity_id = $1 AND ranking_id = $2 AND status = 'live'`, [entity.id, r.id]));
  if (!er) return next();
  const showScore = er.score !== null && Number(er.completeness) >= scoring.withDefaults(r.formula).min_completeness;
  await sendPng(res, {
    eyebrow: r.score_name, title: entity.name,
    subtitle: [entity.city, entity.country && seo.countryName(entity.country)].filter(Boolean).join(', '),
    score: showScore ? er.score : null, label: showScore ? scoring.labelFor(er.score, r.labels) : null, site: req.site,
  });
}));

module.exports = router;
