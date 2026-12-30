const path = require('path');
const fs = require('fs');
const express = require('express');
const db = require('../db');
const config = require('../config');
const rankings = require('../services/rankings');
const scoring = require('../services/scoring');
const features = require('../services/features');
const featureLib = require('../lib/features');
const areas = require('../services/areas');
const seo = require('../lib/seo');
const media = require('../services/media');
const partners = require('../services/partners');
const compare = require('../services/compare');
const describer = require('../services/describer');
const camps = require('../services/camps');
const reviewsService = require('../services/reviews');
const home = require('../services/home');
const regionGuide = require('../services/region-guide');
const bikeArea = require('../services/bike-area');
const pageSeo = require('../services/page-seo');
const regionText = require('../services/region-text');
const areaTopics = require('../services/area-topics');
const { slugify } = require('../lib/util');
const finder = require('../lib/finder');
const tripadvisor = require('../services/tripadvisor');
const methodStatus = require('../services/method-status');
const partnerButton = require('../lib/partner-button');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function parseMonth(q) {
  const m = Number(q);
  return Number.isInteger(m) && m >= 1 && m <= 12 ? m : null;
}

function rankingBase(ranking) {
  return ranking.is_default ? '' : `/rankings/${ranking.slug}`;
}

function entityPath(ranking, entity) {
  return ranking.is_default ? `/${ranking.entity_type}/${entity.slug}` : `/rankings/${ranking.slug}/${entity.slug}`;
}

// Punkte je Kategorie (für Gewichte und die Score-Karte im Hero)
function categoryBars(categories, criteria, details) {
  return categories
    .map((cat) => {
      const crit = criteria.filter((c) => c.category_id === cat.id);
      const max = crit.reduce((s, c) => s + c.max_points, 0);
      if (!details) return { label: cat.label, max };
      const ids = new Set(crit.map((c) => c.id));
      const known = details.filter((d) => ids.has(d.criterionId) && d.known);
      return {
        label: cat.label,
        max,
        points: known.reduce((s, d) => s + d.points, 0),
        knownMax: known.reduce((s, d) => s + d.max, 0),
      };
    })
    .filter((b) => b.max > 0);
}

// Gemeinsame Filterkette für Liste, Trefferzähler des Hotel-Finders und Lockerungsvorschläge:
// Text (inkl. Region/Land), Land, Mindest-Score, Leistungen, Reisemonat mit Wunschwetter (lib/finder.js)
async function findList(req, ranking) {
  const [{ ranked: allRanked, incomplete: allIncomplete }, catalog] = await Promise.all([
    rankings.listLive(ranking),
    features.catalog(ranking.entity_type),
  ]);
  // Platz im Gesamtranking merken, bevor die Suche filtert
  allRanked.forEach((e, i) => { e.rank = i + 1; });
  const all = [...allRanked, ...allIncomplete];
  // Textsuche findet auch Regionen (Umkreis wie auf den Regionsseiten) und Ländernamen – der Ort ist oft nur die Gemeinde
  const regionList = req.site ? await areas.regions(req.site.id) : [];
  for (const e of all) {
    e.searchTerms = [...regionList.filter((r) => seo.inRegion(e, r)).map((r) => r.name), e.country ? seo.countryName(e.country) : null].filter(Boolean);
  }
  const countries = [...new Set(all.map((e) => e.country).filter(Boolean))].sort();
  const filterFeatures = catalog.filter((f) => f.filterable);
  const search = featureLib.parseSearch(req.query, { countries, featureCodes: filterFeatures.map((f) => f.code) });
  const featureMap = await features.forEntities(ranking.entity_type, all.map((e) => e.id));
  const featureSets = new Map([...featureMap].map(([id, list]) => [id, new Set(list.map((f) => f.code))]));
  for (const e of all) e.features = (featureMap.get(e.id) || []).filter((f) => f.filterable).slice(0, 4);
  const featureGroups = featureLib.alternativeGroups(filterFeatures);
  const trip = finder.parseTrip(req.query);
  const run = (s, t) => ({
    ranked: featureLib.applySearch(finder.filterTrip(allRanked, t), s, featureSets, featureGroups),
    incomplete: featureLib.applySearch(finder.filterTrip(allIncomplete, t), s, featureSets, featureGroups),
  });
  const { ranked, incomplete } = run(search, trip);
  return { allRanked, allIncomplete, countries, filterFeatures, search, trip, featureMap, run, ranked, incomplete };
}

// Lockerungen mit Trefferzahl, wenn kaum etwas passt: [{ label, count, href }]
function relaxHints(found, listHref) {
  const { search, trip, ranked, filterFeatures, run } = found;
  const label = (code) => (filterFeatures.find((f) => f.code === code) || {}).label || code;
  return finder.relaxations(search, trip, { featureLabel: label, monthName: (m) => MONTHS_DE[m - 1] })
    .map((v) => ({ label: v.label, count: run(v.search, v.trip).ranked.length, href: `${listHref}?${finder.toQuery(v.search, v.trip)}#ranking` }))
    .filter((v) => v.count > ranked.length)
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);
}

// Partner-Button-Test für eine Rangliste: Variante des Tages (serverseitig, ohne Cookie) und je Objekt der Button.
// list: 'gesamt' | <regions-slug> | land-<slug>; placement: 'ranking' | 'region'.
// Die Liste ist zu diesem Zeitpunkt schon fertig sortiert – Partnerlinks werden erst danach und nur für den Button gelesen.
async function partnerButtonTest(req, res, ranking, { list, placement, entities }) {
  const variant = partnerButton.variantFor(await partnerButton.mode());
  const slot = partnerButton.showsButton(variant);
  const isHost = req.hostRanking && req.hostRanking.id === ranking.id;
  const pbt = {
    variant, slot, list, placement, rankingSlug: ranking.slug, buttons: new Map(),
    siteName: req.site ? req.site.name : '', scoreName: ranking.score_name,
    methodHref: isHost ? res.locals.scorePath : `/rankings/${ranking.slug}/methodik`,
  };
  if (slot) {
    const best = await partners.bestLinks(entities);
    entities.forEach((e, i) => {
      const b = best.get(e.id);
      if (b) pbt.buttons.set(e.id, partners.buttonLink(b, e.slug, { placement, position: i + 1, variant, list }));
    });
  }
  // Die Variante wechselt um Mitternacht (Berlin): Seite darf zwischengespeichert, muss aber immer neu geprüft werden
  res.set('Cache-Control', 'no-cache');
  return pbt;
}

async function renderList(req, res, ranking) {
  const [found, categories, criteria] = await Promise.all([findList(req, ranking), rankings.getCategories(ranking.id), rankings.getCriteria(ranking.id)]);
  const { allRanked, countries, filterFeatures, search, trip, ranked, incomplete } = found;
  const month = trip.month;

  // Score-Karte im Hero: bestplatziertes Objekt mit Punkten je Kategorie (unabhängig von der Suche)
  let topCard = null;
  if (allRanked.length) {
    const top = allRanked[0];
    const [facts, climate] = await Promise.all([rankings.getFacts(top.id, ranking.id), rankings.getClimate(top.id)]);
    const r = scoring.computeScore(criteria, rankings.factMap(facts), climate, await rankings.scoreOptions(ranking));
    topCard = { entity: top, score: r.score, label: r.label, provisional: r.provisional, bars: categoryBars(categories, criteria, r.details) };
  }

  const content = ranking.content || {};
  const siteUrl = res.locals.siteUrl;
  const base = rankingBase(ranking);
  const searchActive = featureLib.isActive(search) || Boolean(month);
  const relax = searchActive && ranked.length < 3 ? relaxHints(found, seo.listPath(ranking)) : [];
  const overview = await areas.overview(ranking, req.site.id);
  const listHref = seo.listPath(ranking);
  const isHost = req.hostRanking && req.hostRanking.id === ranking.id;
  // Startseite des Host-Rankings ist die Bereichsübersicht; die Liste hat eigene Texte (content.list_title, list_h1,
  // list_description, Platzhalter {anzahl}, {objekte}, {objekt}, {score}), damit sie nicht mit der Startseite konkurriert
  const listVars = { anzahl: allRanked.length, objekte: ranking.entity_label_pl, objekt: ranking.entity_label_sg, score: ranking.score_name };
  const defaultDesc = `${allRanked.length} ${ranking.entity_label_pl} im neutralen Vergleich: ${ranking.score_name} 0–100 aus geprüften Fakten. Herkunft jedes Werts und Formel öffentlich.`;
  const listTitle = isHost
    ? (content.list_title ? fillMethod(content.list_title, listVars) : `${ranking.entity_label_pl} im Ranking nach ${ranking.score_name}`)
    : (content.meta_title || ranking.name);
  const listDesc = isHost
    ? (content.list_description ? fillMethod(content.list_description, listVars) : defaultDesc)
    : (content.meta_description || defaultDesc);
  // Hinweiskasten „Oder doch lieber in eine Ferienwohnung?“ (Anzeige, fester Platz, nur Host-Ranking der Site)
  const rentalBox = isHost ? await require('../services/guides').box(req.site) : null;
  const pbt = await partnerButtonTest(req, res, ranking, { list: 'gesamt', placement: 'ranking', entities: ranked });
  res.render('public/ranking', {
    pbt,
    rentalBox,
    title: listTitle,
    description: listDesc,
    listH1: content.list_h1 ? fillMethod(content.list_h1, listVars) : `${ranking.entity_label_pl} im Ranking`,
    canonical: `${siteUrl}${listHref}`,
    // Suchergebnis- und Filterseiten nicht indexieren (doppelte Inhalte)
    noindex: searchActive,
    ogImage: isHost ? `${siteUrl}/og/liste.png` : undefined,
    jsonLd: [
      seo.itemListLd(ranking.name, allRanked.slice(0, 20).map((e) => ({ name: e.name, url: `${siteUrl}${entityPath(ranking, e)}` }))),
    ],
    areaOverview: overview,
    bestTimeRule: regionGuide.bestTimeRule(ranking.formula),
    fullWidth: true,
    ranking,
    content,
    ranked,
    incomplete,
    month,
    trip,
    relax,
    WEATHER: finder.WEATHER,
    topCard,
    search,
    searchActive,
    countries,
    filterFeatures,
    totalCount: allRanked.length,
    weights: categoryBars(categories, criteria),
    totalPoints: criteria.reduce((s, c) => s + c.max_points, 0),
    criteriaCount: criteria.length,
    base: rankingBase(ranking),
    listHref,
    entityPath: (e) => entityPath(ranking, e),
    isHostRanking: isHost,
  });
}

// Startseite: Bereiche (Über die Seite, Objekte, Camps, Regionen) in der Reihenfolge aus dem Admin
async function renderHome(req, res, ranking) {
  const [blocks, stats, found, guideList] = await Promise.all([
    home.load(req.site, ranking, { campGuide: res.locals.campGuide, regionGuide: res.locals.regionGuide }),
    home.stats(req.site, ranking),
    findList({ site: req.site, query: {} }, ranking),
    require('../services/guides').activeForSite(req.site && req.site.id),
  ]);
  // Ratgeber der Site als Link auf der Startseite (Beschriftung aus dem Admin: Hinweiskasten → Linktext, sonst H1)
  const homeGuides = guideList.map((g) => ({ href: `/ratgeber/${g.slug}`, label: ((g.settings || {}).box || {}).guide_label || g.h1 }));
  // Hotel-Finder: Leistungen nach Gruppe (filterbare Katalog-Einträge), Länder der Objekte im Ranking
  const groups = [];
  for (const f of found.filterFeatures) {
    let g = groups.find((x) => x.label === f.group_label);
    if (!g) groups.push((g = { label: f.group_label, items: [] }));
    g.items.push(f);
  }
  const finderData = { groups, countries: found.countries, total: found.allRanked.length, WEATHER: finder.WEATHER, MONTHS: MONTHS_DE };
  const content = ranking.content || {};
  const siteUrl = res.locals.siteUrl;
  const listHref = seo.listPath(ranking);
  const ent = blocks.find((b) => b.key === 'entities');
  // Kopfbereich: Slider mit allen Top-Objekten (Score ab 75), täglich anderer Start
  const heroTop = home.heroSlides(found.allRanked);
  const top = ent ? [ent.featured && ent.featured.entity, ...ent.others].filter(Boolean) : [];
  res.render('public/home', {
    homeGuides,
    title: content.meta_title || (content.hero_title ? `${ranking.name}: ${content.hero_title}` : ranking.name),
    description: content.meta_description
      || `${stats.entities} ${ranking.entity_label_pl} im neutralen Vergleich: ${ranking.score_name} 0–100 aus geprüften Fakten. Herkunft jedes Werts und Formel öffentlich.`,
    canonical: `${siteUrl}/`,
    jsonLd: [
      seo.websiteLd(req.site, siteUrl, listHref),
      ...(top.length ? [seo.itemListLd(ranking.name, top.map((e) => ({ name: e.name, url: `${siteUrl}${entityPath(ranking, e)}` })))] : []),
    ],
    fullWidth: true,
    ranking, content, blocks, stats, listHref, finder: finderData, heroTop, heroMinScore: home.HERO_MIN_SCORE, scripts: ['/static/js/finder.js', '/static/js/hero-slider.js'],
    formula: Object.assign({ min_completeness: 70, recheck_months: 18 }, ranking.formula || {}),
    entityPath: (e) => entityPath(ranking, e),
  });
}

// Suchparameter der alten Startseite (Ranking auf „/“) gehören zur Liste
const LIST_PARAMS = ['q', 'land', 'monat', 'min', 'l', 'wetter', 'regen'];

// Herkunft eines Werts für die Hotelseite (Fundstelle als Link folgt dahinter, siehe entity.ejs) – auch im Ratgeber
const { trustText, featureSourceText } = require('../lib/provenance');

async function renderEntity(req, res, ranking, slug) {
  const entity = await db.one(`SELECT * FROM entities WHERE entity_type = $1 AND slug = $2`, [ranking.entity_type, slug]);
  if (!entity) {
    // Alte Adresse eines zusammengeführten oder umbenannten Objekts: dauerhaft auf die neue umleiten
    const moved = await db.one(
      `SELECT e.slug FROM entity_slug_redirects r JOIN entities e ON e.id = r.entity_id WHERE r.entity_type = $1 AND r.old_slug = $2`,
      [ranking.entity_type, slug]);
    if (!moved) return null;
    res.redirect(301, entityPath(ranking, moved));
    return true;
  }
  const er = await db.one(`SELECT * FROM entity_rankings WHERE entity_id = $1 AND ranking_id = $2 AND status = 'live'`, [entity.id, ranking.id]);
  if (!er) return null;

  const month = null; // Klima zählt nicht im Score – kein Reisemonat mehr
  const [categories, criteria, facts, climate] = await Promise.all([
    rankings.getCategories(ranking.id),
    rankings.getCriteria(ranking.id),
    rankings.getFacts(entity.id, ranking.id),
    rankings.getClimate(entity.id),
  ]);
  // gleiche Rechnung wie beim Speichern: Athleten-Score aus freigegebenen Bewertungen (nur wirksam, wenn eingeschaltet)
  const athlete = scoring.athleteScore(
    await db.many(`SELECT ratings, stay_month FROM reviews WHERE entity_id = $1 AND ranking_id = $2 AND status = 'published'`, [entity.id, ranking.id]),
    ranking.formula);
  const result = scoring.computeScore(criteria, rankings.factMap(facts), climate,
    await rankings.scoreOptions(ranking, { athleteScore: athlete.score, reviewCount: athlete.count }));
  const climateRow = climate.find((c) => c.month === result.month) || null;
  const factByCrit = new Map(facts.map((f) => [f.criterion_id, f]));
  const detailByCrit = new Map(result.details.map((d) => [d.criterionId, d]));

  const groups = categories.map((cat) => {
    const items = criteria.filter((c) => c.category_id === cat.id).map((c) => {
      const fact = factByCrit.get(c.id);
      const d = detailByCrit.get(c.id);
      const isClimate = c.scoring.type === 'climate';
      const isBonus = c.scoring.type === 'bonus';
      return {
        criterionId: c.id,
        label: c.label,
        // Bonus: kein eigener Wert, Ergebnis aus den genannten Kriterien
        value: isBonus ? (d.known ? (d.points > 0 ? 'alle vorhanden' : 'nicht vollständig') : null)
          : scoring.describeValue(c, fact && fact.value, climateRow),
        points: d.known ? d.points : null,
        imputed: d.known ? null : d.imputed,
        max: d.max,
        source: isClimate ? (climateRow ? 'Open-Meteo, Mittel der letzten 3 Jahre' : null)
          : isBonus ? (d.known ? `berechnet aus: ${requiresLabels(c, criteria)}` : null)
          : fact ? trustText(fact, ranking) : null,
        evidenceUrl: fact && fact.evidence_url,
        disputed: fact && fact.disputed,
        linkSource: c.link_source || null,
        // Gebietswertung (Radrevier): Teilwertungen aus dem letzten Abgleich, Beschriftungen aus der Regel
        areaInfo: [].concat((c.scoring || {}).auto || []).some((r) => r.source === 'bike_area')
          ? ((entity.attributes || {}).geo_info || {})[c.code] || null : null,
      };
    });
    // Radrevier: Umrechnung der Gebietswertung (Teilwerte) auf die Skala des Kriteriums sichtbar machen
    for (const it of items) {
      const ai = it.areaInfo;
      const c = criteria.find((x) => x.id === it.criterionId);
      if (!ai || !ai.subscores || ai.areaScore === undefined || !c) continue;
      const full = Object.values(ai.max || { network: 2, traffic: 1, terrain: 2, routes: 1 }).reduce((s, v) => s + Number(v), 0);
      const total = Math.round((Number(ai.areaScore) + (Number(ai.adjust) || 0)) * 10) / 10;
      const fact = factByCrit.get(c.id);
      const actual = fact && fact.value ? Number(fact.value.number) : null;
      const scaled = bikeArea.toCriterionScale(total, { max: ai.max }, c.scoring);
      it.areaCalc = { total, full, scaled, scaleMax: Number((c.scoring || {}).max ?? full), actual, edited: actual !== null && actual !== scaled };
    }
    const known = items.filter((i) => i.points !== null);
    const imputed = items.reduce((s, i) => s + (i.points === null && i.imputed ? Number(i.imputed) : 0), 0);
    return { label: cat.label, items, points: known.reduce((s, i) => s + i.points, 0), imputed: Math.round(imputed * 100) / 100,
      max: items.reduce((s, i) => s + i.max, 0) };
  });
  const scoreCalc = scoring.explainFactScore(result);
  // Steckbrief (Hotelseite Variante A): Kernfakten aus Kriterien mit highlight_order – Auswahl und Kurznamen je Ranking im Admin
  const highlightRows = criteria.filter((c) => c.highlight_order)
    .sort((a, b) => a.highlight_order - b.highlight_order)
    .map((c) => {
      const fact = factByCrit.get(c.id);
      const isClimate = c.scoring.type === 'climate';
      if (!fact && !(isClimate && climateRow)) return null;
      const v = scoring.describeValue(c, fact && fact.value, climateRow);
      return v ? { text: c.highlight_label ? `${c.highlight_label}: ${v}` : v, detail: detailByCrit.get(c.id) } : null;
    })
    .filter(Boolean);
  const highlights = highlightRows.map((h) => h.text);
  // Meta-Beschreibung: erster Kernfakt (Leitfakt), wenn er Punkte bringt, dann starke Kernfakten (≥ 75 % der Punkte); nichts mit 0 Punkten
  const descFacts = highlightRows.filter((h, i) => h.detail && h.detail.known && h.detail.points > 0
    && (i === 0 || h.detail.points >= 0.75 * h.detail.max)).map((h) => h.text);
  // Geprüfte Werte: vom Objekt bestätigt, von uns mit Beleg geprüft oder von Nutzern bestätigt (ohne automatisch ermittelte und reine Einschätzungen)
  const checkedCount = facts.filter((f) => f.value !== null && f.value !== undefined && f.trust_level >= 1 && f.trust_level <= 3
    && !(f.trust_level === 2 && f.editorial_assessment && !f.evidence_url && !f.evidence_text)).length;

  const entityFeatureList = await features.forEntity(ranking.entity_type, entity.id);
  const featureGroups = featureLib.groupFeatures(entityFeatureList.map((f) => ({ ...f, sourceText: featureSourceText(f, ranking) })));
  // Brotkrumen und „Weitere … in der Region“
  const siteUrl = res.locals.siteUrl;
  const base = rankingBase(ranking);
  const inRegions = await areas.regionsOf(req.site.id, entity);
  const region = inRegions[0] || null;
  const crumbs = [{ name: ranking.name, url: `${siteUrl}${seo.listPath(ranking)}` }];
  if (entity.country) crumbs.push({ name: seo.countryName(entity.country), url: `${siteUrl}${base}/land/${seo.countrySlug(entity.country)}` });
  if (region && region.parent && region.parent.status === 'active' && inRegions.includes(region.parent)) {
    crumbs.push({ name: region.parent.name, url: `${siteUrl}${base}/region/${region.parent.slug}` });
  }
  if (region) crumbs.push({ name: region.name, url: `${siteUrl}${base}/region/${region.slug}` });
  crumbs.push({ name: entity.name, url: `${siteUrl}${entityPath(ranking, entity)}` });
  // Region nach Score, aufgefüllt mit den nächstgelegenen im selben Land (auch für Objekte außerhalb jeder Region)
  const near = areas.nearbyEntities(entity, (await areas.liveWithRank(ranking, null)).ranked, region);
  const nearby = near.items;
  const nearbyScope = near.scope;

  const images = await db.many(
    `SELECT * FROM entity_images WHERE entity_id = $1 AND approved_at IS NOT NULL
       AND (valid_until IS NULL OR valid_until >= current_date) ORDER BY is_primary DESC, sort_order`,
    [entity.id]
  );
  const formula = scoring.withDefaults(ranking.formula);
  // Redaktioneller Text (nur freigegeben); Kurzbeschreibung = Meta-Beschreibung
  const campProviders = res.locals.campGuide ? await camps.forEntity(entity.id, ranking.id) : [];
  // Partnerlinks je Anbieter gruppiert (alphabetisch, ohne Einfluss auf Score/Reihenfolge)
  const partnerGroups = partners.groupLinks(await partners.linksFor(entity), entity.slug, { placement: 'hotelseite' });
  const reviewCfg = reviewsService.config(ranking);
  const reviewList = reviewCfg.enabled ? await reviewsService.published(entity.id, ranking.id) : [];
  // Galerie: eigene/freigegebene Objektbilder, dann Gästefotos aus Bewertungen; ohne beides Beispielbilder der Region (mit Hinweis)
  const guestPhotos = [];
  for (const r of reviewList) for (const i of r.images) guestPhotos.push({ ...i, author: r.author_name, stay_month: r.stay_month });
  const regionExamples = !images.length && !guestPhotos.length && region ? media.regionExamples(res.locals.siteMedia, region.id) : [];
  // Wind: Messstation der Region (Hotels selbst haben keine eigene Windstation)
  const regionWind = await require('../services/stations').regionWind(region);
  // Beste Reisezeit: Klima des Hotels plus Starkwind der Region (für Zusatzgrenzen aus formula.best_time.limits)
  const climateForBest = require('../services/stations').withWind(climate, regionWind && regionWind.months);
  const bestList = seo.bestMonths(ranking.formula, climateForBest);
  const text = await db.one(`SELECT summary, body, published_at, model IS NOT NULL AS ai FROM entity_texts WHERE entity_id = $1 AND ranking_id = $2 AND status = 'published'`, [entity.id, ranking.id]);

  const canonical = `${siteUrl}${entityPath(ranking, entity)}`;
  const topFeatures = entityFeatureList.filter((f) => f.filterable).slice(0, 3).map((f) => f.label);
  const ogImage = `${siteUrl}/og/${ranking.entity_type}/${entity.slug}.png`;
  res.render('public/entity', {
    // Titel, H1 und Beschreibung: eigener Text je Objekt und Ranking (entity_rankings.seo_*, Admin) vor dem Muster des Rankings
    // (rankings.content.entity_title / entity_h1); Beschreibung aus den vorhandenen Daten (seo.entityDescription)
    title: er.seo_title || seo.entityTitleFromTemplates((ranking.content || {}).entity_title, {
      name: entity.name, ort: region ? region.name : (entity.city || seo.countryName(entity.country)),
      score: result.eligible ? result.score : null, scorename: ranking.score_name,
    }) || seo.entityTitle(entity.name, entity.city || seo.countryName(entity.country), `${ranking.score_name}${result.eligible ? ` ${result.score}` : ''}`),
    description: er.seo_description || seo.entityDescription({
      name: entity.name, place: entity.city, scoreName: ranking.score_name,
      score: result.eligible ? result.score : null, label: result.eligible ? result.label : null,
      facts: descFacts.length ? descFacts : topFeatures, checked: checkedCount,
    }),
    canonical,
    seoH1: er.seo_h1 || ((ranking.content || {}).entity_h1 ? seo.fillTemplate(ranking.content.entity_h1, {
      name: entity.name, scorename: ranking.score_name, ort: region ? region.name : (entity.city || null) }) : null),
    ogImage,
    ogType: 'article',
    jsonLd: [seo.entityLd({ entity, ranking, site: req.site, url: canonical, result, image: ogImage, description: text && text.summary, features: entityFeatureList,
      reviewCount: Number(er.review_count || 0), reviewAvg: er.review_avg }), seo.breadcrumbLd(crumbs)],
    crumbs,
    region,
    nearby,
    // Direktvergleich nur für Objekte im Ranking (Vergleichsseiten sind noindex)
    compareLinks: result.eligible && er.status === 'live' ? compare.entryLinks(base, entity, nearby) : [],
    nearbyScope,
    countryIn: seo.countryIn,
    countrySlug: seo.countrySlug,
    entityPath: (e) => entityPath(ranking, e),
    // Monatsansicht nicht indexieren (gleicher Inhalt mit anderem Score)
    noindex: Boolean(month),
    ranking,
    entity,
    result,
    eligible: result.eligible,
    minCompleteness: formula.min_completeness,
    groups,
    scoreCalc,
    highlights,
    countryName: seo.countryName,
    featureGroups,
    climate,
    month,
    images,
    textBlocks: text ? describer.parseBody(text.body) : [],
    bestMonths: bestList, bestTime: bestList.length ? seo.bestTimeText(bestList, MONTHS_DE) : null,
    bestTimeRule: regionGuide.bestTimeRule(ranking.formula),
    bestTimeOutside: regionGuide.bestTimeReasons(climateForBest, ranking.formula, MONTHS_DE).outside,
    campProviders, CAMP_MODELS: camps.MODELS,
    guestPhotos, regionExamples, galleryRegion: region, partnerGroups,
    // Tripadvisor-Fotos nur als Platzhalter ohne eigene Bilder: hier steht bloß der Knopf zur Fotoseite, kein Abruf
    taPhotos: tripadvisor.photoStatus(entity, { ownImages: images.length }) === 'active' ? { path: `${entityPath(ranking, entity)}/fotos` } : null,
    // „Trainingslager anfragen“: Anfrage direkt ans Hotel (über die Camp-Anfrage), nur mit Kontaktadresse
    hotelInquiryUrl: res.locals.campGuide && entity.contact_email ? `/trainingscamp/angebote?hotel=${encodeURIComponent(entity.slug)}` : null,
    reviewCfg, reviewList, reviewDims: reviewsService.dimensionAverages(reviewList, reviewCfg.dimensions),
    reviewAvg: er.review_avg === null || er.review_avg === undefined ? null : Number(er.review_avg),
    athleteUsed: result.athleteUsed, minReviews: formula.min_reviews, athleteEnabled: Boolean(formula.athlete_enabled), athleteWeight: formula.athlete_weight,
    textDate: text && text.published_at,
    textAi: Boolean(text && text.ai),
    regionWind, stationText: require('../services/stations').stationText,
    base: rankingBase(ranking),
  });
  return true;
}

// Platzhalter in Texten der Methodik-Seite (ranking.content.method_*): {score}, {objekte}, {objekt}, {kriterien}, {bereiche},
// {min_completeness}, {recheck_months} – Zahlen kommen so immer aus den aktuellen Daten
function fillMethod(text, vars) {
  return String(text || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));
}

// Rechenbeispiel: ein echtes Live-Objekt aus der Mitte des Rankings (möglichst vollständig geprüft), damit die Zahlen stimmen
async function methodExample(ranking, categories, criteria) {
  const { ranked } = await rankings.listLive(ranking, {});
  if (!ranked.length) return null;
  ranked.forEach((e, i) => { e.rank = i + 1; });
  const mid = Math.floor(ranked.length / 2);
  const byNear = ranked.map((e, i) => ({ e, d: Math.abs(i - mid) })).sort((a, b) => a.d - b.d);
  const pick = (byNear.find((x) => Number(x.e.completeness) >= 100) || byNear[0]).e;
  const [facts, climate, opts] = await Promise.all([rankings.getFacts(pick.id, ranking.id), rankings.getClimate(pick.id), rankings.scoreOptions(ranking)]);
  const fm = rankings.factMap(facts);
  const r = scoring.computeScore(criteria, fm, climate, opts);
  const detail = new Map(r.details.map((d) => [d.criterionId, d]));
  const cats = categories.map((cat) => {
    const crit = criteria.filter((c) => c.category_id === cat.id && c.active !== false);
    const items = crit.map((c) => {
      const d = detail.get(c.id);
      const v = fm[c.id];
      return { label: c.label, max: c.max_points, known: Boolean(d && d.known), points: d && d.known ? d.points : null,
        value: d && d.known && v !== undefined ? scoring.describeValue(c, v) : null };
    });
    return { label: cat.label, max: crit.reduce((sum, c) => sum + c.max_points, 0), points: items.reduce((sum, i) => sum + (i.points || 0), 0), items };
  }).filter((c) => c.max > 0);
  const F = Math.round(r.factScore);
  return { entity: pick, total: ranked.length, cats, F, score: r.score, label: r.label, imputed: r.maxImputed > 0,
    reviews: scoring.exampleWithReviews(F, 6, 4.5, ranking.formula), top: ranked.slice(0, 3) };
}

async function renderMethod(req, res, ranking) {
  const [categories, criteria] = await Promise.all([rankings.getCategories(ranking.id), rankings.getCriteria(ranking.id)]);
  const formula = scoring.withDefaults(ranking.formula);
  const content = ranking.content || {};
  const vars = {
    score: ranking.score_name, objekte: ranking.entity_label_pl, objekt: ranking.entity_label_sg, kriterien: criteria.length,
    bereiche: (() => { const l = categories.map((c) => c.label); return l.length > 1 ? `${l.slice(0, -1).join(', ')} und ${l[l.length - 1]}` : l.join(''); })(),
    min_completeness: formula.min_completeness, recheck_months: formula.recheck_months,
  };
  const intro = fillMethod(content.method_intro, vars).split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const faq = (Array.isArray(content.method_faq) ? content.method_faq : [])
    .map((f) => ({ q: fillMethod(f.q, vars), a: fillMethod(f.a, vars) })).filter((f) => f.q && f.a);
  const canonical = `${res.locals.siteUrl}${ranking.is_default && req.hostRanking && req.hostRanking.id === ranking.id ? res.locals.scorePath : `/rankings/${ranking.slug}/methodik`}`;
  const isHost = req.hostRanking && req.hostRanking.id === ranking.id;
  const status = methodStatus.statusOf(ranking);
  const title = content.method_title ? fillMethod(content.method_title, vars) : `So funktioniert der ${ranking.score_name}`;
  res.render('public/method', {
    title,
    description: content.method_description ? fillMethod(content.method_description, vars)
      : `Formel, Gewichte und alle ${criteria.length} Kriterien des ${ranking.score_name}: offen und für alle ${ranking.entity_label_pl} gleich. Partner und Werbung ändern den Score nicht.`,
    canonical,
    ogImage: isHost ? `${res.locals.siteUrl}/og/methodik.png` : undefined,
    // dateModified = Stand der Methode (letzte Katalogänderung)
    jsonLd: [methodStatus.pageLd({ name: title, url: canonical, site: res.locals.siteUrl, status }), ...(faq.length ? [seo.faqLd(faq)] : [])],
    methodStatus: status,
    catalogChanges: await methodStatus.recentChanges(ranking.id, 5),
    heading: content.method_h1 ? fillMethod(content.method_h1, vars) : `So funktioniert der ${ranking.score_name}`,
    intro, faq,
    example: await methodExample(ranking, categories, criteria.filter((c) => c.active !== false)),
    // Gebietswertungen (Regel „bike_area“): Teilwerte, Umrechnung auf die Skala des Kriteriums, Punkte
    areaRatings: criteria.filter((c) => c.active !== false).map((c) => {
      const rule = [].concat((c.scoring || {}).auto || []).find((r) => r.source === 'bike_area');
      if (!rule) return null;
      const parts = rule.max || { network: 2, traffic: 1, terrain: 2, routes: 1 };
      const labels = rule.labels || { network: 'Netz', traffic: 'Verkehr', terrain: 'Flach & Berg', routes: 'Routen' };
      const full = Object.values(parts).reduce((sum, v) => sum + Number(v), 0);
      const cat = categories.find((k) => k.id === c.category_id);
      const scaleMax = Number((c.scoring || {}).max ?? full);
      // Beispiel: zwei Drittel der Teilwerte
      const exTotal = Math.round((full * 2) / 3 * 10) / 10;
      // Reihenfolge wie auf der Objektseite (Netz, Verkehr, Gelände, Routen), weitere Teilwerte dahinter
      const order = ['network', 'traffic', 'terrain', 'routes'];
      const keys = [...order.filter((k) => k in parts), ...Object.keys(parts).filter((k) => !order.includes(k))];
      return { label: c.label, parts: keys.map((k) => ({ label: labels[k] || k, max: parts[k] })), full, scaleMax,
        maxPoints: Number(c.max_points), category: cat ? cat.label : null,
        categoryMax: criteria.filter((x) => x.active !== false && x.category_id === c.category_id).reduce((sum, x) => sum + Number(x.max_points), 0),
        example: { total: exTotal, scaled: bikeArea.toCriterionScale(exTotal, { max: parts }, c.scoring) } };
    }).filter(Boolean),
    bestTimeRule: regionGuide.bestTimeRule(ranking.formula),
    listHref: seo.listPath(ranking),
    entityPath: (e) => entityPath(ranking, e),
    ranking,
    formula,
    categories: categories.map((cat) => ({ ...cat, criteria: criteria.filter((c) => c.category_id === cat.id) })),
    totalPoints: criteria.reduce((s, c) => s + c.max_points, 0),
    explainScoring: (c) => explainScoring(c, criteria),
  });
}

// Bezeichnungen der Kriterien, die ein Bonus voraussetzt
function requiresLabels(c, criteria) {
  return [].concat(c.scoring.requires || []).map((code) => (criteria.find((x) => x.code === code) || {}).label || code).join(', ');
}

// Punkteschema in Worten für die öffentliche Methodik-Seite
function explainScoring(c, criteria = []) {
  const s = c.scoring;
  switch (s.type) {
    case 'bonus':
      return `+${s.points}, wenn alles vorhanden ist: ${requiresLabels(c, criteria)}`;
    case 'option':
      return Object.entries(s.points)
        .filter(([k, p]) => p > 0 || (s.ko || []).includes(k))
        .sort((a, b) => a[1] - b[1])
        .map(([k, p]) => `${(s.labels && s.labels[k]) || k} = ${(s.ko || []).includes(k) && c.is_ko ? 'K.O.' : p}`)
        .join(' · ') + (s.multi ? ' (mehrere möglich, es zählt die beste Angabe)' : '');
    case 'bool':
      return `ja = ${s.points_true}`;
    case 'rating': {
      // Vorschlag aus dem Radrevier (OpenStreetMap): Gebietswertung 0–(Summe der Teilwertungen), umgerechnet auf die Skala
      const bike = [].concat(s.auto || []).find((r) => r.source === 'bike_area');
      if (bike) {
        const parts = Object.keys(bike.max || {}).map((k) => `${(bike.labels || {})[k] || k} ${bike.max[k]}`).join(', ');
        const total = Object.values(bike.max || {}).reduce((sum, v) => sum + Number(v), 0);
        return `Einstufung ${s.min}–${s.max}; Vorschlag aus OpenStreetMap: Radrevier der Region 0–${total} (${parts}), umgerechnet auf ${s.min}–${s.max} und von uns geprüft`;
      }
      return `Einstufung ${s.min}–${s.max}`;
    }
    case 'bands':
    case 'climate':
      return s.bands.map((b) => `${b.min ?? '…'}–${b.max ?? '…'} = ${b.points}`).join(' · ');
    default:
      return '';
  }
}

// ---------- Routen ----------

router.get('/', wrap(async (req, res, next) => {
  if (!req.hostRanking) return res.render('public/error', { title: 'Bald verfügbar', message: 'Hier entsteht gerade etwas.' });
  if (LIST_PARAMS.some((k) => req.query[k] !== undefined)) {
    const qs = req.originalUrl.slice(req.originalUrl.indexOf('?'));
    return res.redirect(301, `${seo.listPath(req.hostRanking)}${qs}`);
  }
  await renderHome(req, res, req.hostRanking);
}));

// Hotel-Finder: Trefferzahl für die aktuelle Auswahl (gleiche Filterkette wie die Liste), nicht indexiert
router.get('/finder/treffer', wrap(async (req, res, next) => {
  if (!req.hostRanking) return next();
  const found = await findList(req, req.hostRanking);
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex');
  res.json({ count: found.ranked.length, incomplete: found.incomplete.length, total: found.allRanked.length });
}));

// Liste des Host-Rankings unter /<Objekte>, z. B. /hotels
router.get('/:list', wrap(async (req, res, next) => {
  const r = req.hostRanking;
  if (!r || req.params.list !== slugify(r.entity_label_pl)) return next();
  await renderList(req, res, r);
}));

// ---------- Direktvergleich (2–3 Objekte desselben Rankings) ----------

async function renderCompare(req, res, ranking, combo) {
  const slugs = compare.parseCombo(combo);
  if (!slugs) return false;
  const data = await compare.load(ranking, slugs);
  if (!data) return false;
  const base = rankingBase(ranking);
  const siteUrl = res.locals.siteUrl;
  const names = data.entities.map((e) => e.name);
  res.render('public/compare', {
    title: `${names.join(' vs. ')} im Vergleich`,
    description: `${names.join(', ')}: ${ranking.score_name}, Leistungen und Unterschiede im direkten Vergleich.`,
    canonical: `${siteUrl}${base}/vergleich/${compare.canonicalCombo(slugs)}`,
    // jede Kombination wäre eine eigene Seite – vorerst nicht indexieren
    noindex: true,
    ranking, base, ...data,
    listHref: seo.listPath(ranking),
    onlyDiff: req.query.nur === 'unterschiede',
    comboPath: compare.comboPath,
    entityPath: (e) => entityPath(ranking, e),
    jsonLd: [seo.breadcrumbLd([{ name: ranking.name, url: `${siteUrl}${seo.listPath(ranking)}` }, { name: 'Vergleich', url: `${siteUrl}${base}/vergleich/${compare.canonicalCombo(slugs)}` }])],
  });
  return true;
}

router.get('/vergleich/:combo', wrap(async (req, res, next) => {
  if (!req.hostRanking || !(await renderCompare(req, res, req.hostRanking, req.params.combo))) return next();
}));

router.get('/rankings/:rslug/vergleich/:combo', wrap(async (req, res, next) => {
  const ranking = req.site && (await rankings.getRankingBySlug(req.params.rslug, req.site.id));
  if (!ranking || !(await renderCompare(req, res, ranking, req.params.combo))) return next();
}));

router.get('/impressum', (req, res) => res.render('public/impressum', { title: 'Impressum' }));
// Abschnitt zur KI-Suche nur, solange sie eingeschaltet ist
const aiSearchOn = async () => (await require('../services/ai-search').settings()).on;
router.get('/datenschutz', wrap(async (req, res) => res.render('public/datenschutz', { aiSearchOn: await aiSearchOn(), title: 'Datenschutzerklärung', description: 'Welche Daten wir verarbeiten, wofür, wie lange – und deine Rechte.' })));
router.get('/privacy', wrap(async (req, res) => res.render('public/privacy', { aiSearchOn: await aiSearchOn(), title: 'Privacy policy', description: 'Privacy policy (English translation).' })));

// Öffentliche Objektbilder: nur freigegeben und mit gültigen Rechten, keine Hotlinks.
// /media/<uuid>-<breite>.webp (Varianten) oder /media/<uuid> (Altbestand im Original)
router.get('/media/:file', wrap(async (req, res, next) => {
  const parts = /^([0-9a-f-]{36})(?:-(\d{2,4})\.webp)?$/.exec(req.params.file);
  if (!parts) return next();
  const img = await db.one(
    `SELECT id, storage_path, variants FROM entity_images WHERE id = $1 AND approved_at IS NOT NULL AND (valid_until IS NULL OR valid_until >= current_date)`,
    [parts[1]]
  );
  if (!img) return next();
  let file;
  if (parts[2]) {
    if (!img.variants.includes(Number(parts[2]))) return next();
    file = media.entityFileFor(img.id, Number(parts[2]));
    // kurze Cache-Dauer: Freigaben können widerrufen werden oder ablaufen
    res.set('Cache-Control', 'public, max-age=86400');
  } else {
    file = path.join(config.uploadDir, path.basename(img.storage_path));
  }
  if (!fs.existsSync(file)) return next();
  res.sendFile(file);
}));

// Stimmungsbilder der Medienbibliothek (WebP-Varianten), z. B. /bild/<uuid>-1280.webp
router.get('/bild/:file', wrap(async (req, res, next) => {
  const parts = /^([0-9a-f-]{36})-(\d{2,4})\.webp$/.exec(req.params.file);
  if (!parts) return next();
  const m = await db.one('SELECT id, variants FROM site_media WHERE id = $1', [parts[1]]);
  const w = Number(parts[2]);
  if (!m || !m.variants.includes(w)) return next();
  const file = media.fileFor(m.id, w);
  if (!fs.existsSync(file)) return next();
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.type('webp').sendFile(file);
}));

router.get('/rankings/:rslug', wrap(async (req, res, next) => {
  const ranking = req.site && (await rankings.getRankingBySlug(req.params.rslug, req.site.id));
  if (!ranking) return next();
  await renderList(req, res, ranking);
}));

router.get('/rankings/:rslug/methodik', wrap(async (req, res, next) => {
  const ranking = req.site && (await rankings.getRankingBySlug(req.params.rslug, req.site.id));
  if (!ranking) return next();
  await renderMethod(req, res, ranking);
}));

router.get('/rankings/:rslug/:eslug', wrap(async (req, res, next) => {
  const ranking = req.site && (await rankings.getRankingBySlug(req.params.rslug, req.site.id));
  if (!ranking || !(await renderEntity(req, res, ranking, req.params.eslug))) return next();
}));

// ---------- Regionen und Länder (SEO-Landingpages) ----------

const MONTHS_DE = require('../lib/util').MONTHS;

// Fragen zu einzelnen Leistungen: ranking.content.area_faq_features = [{ feature: Code, q: Vorlage }]
async function featureQuestions(ranking, list, d, fill) {
  if (!Array.isArray(list) || !list.length || !d.count) return [];
  const cat = await features.catalog(ranking.entity_type);
  return list.map((f) => {
    const feat = cat.find((c) => c.code === f.feature);
    return feat && f.q ? { q: fill(f.q), label: feat.label, entities: d.withFeature(feat.code).map((e) => e.name) } : null;
  }).filter(Boolean);
}

async function renderArea(req, res, ranking, area) {
  const month = parseMonth(req.query.monat);
  const d = await areas.pageData(ranking, area, month);
  // Titel, H1 und Fragen aus den Landingpage-Texten des Rankings (Suchbegriffe wie „Trainingslager Fuerteventura“), Platzhalter
  // {in} „auf Fuerteventura“, {name}, {anzahl}, {objekte}, {objekt}, {score}, {andere}; ohne Vorlage wie bisher „<Ranking> <in>“
  const content = ranking.content || {};
  const fill = (tpl, extra = {}) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => ({ in: area.nameIn, name: area.name, anzahl: d.count,
    objekte: ranking.entity_label_pl, objekt: ranking.entity_label_sg, score: ranking.score_name, ...extra }[k] ?? m));
  // Regionen: Klima, Wasser und Radrevier aus den Regionsdaten (unabhängig von Hotels), Camps der Region
  let rd = null;
  let regionCamps = [];
  let text = null;
  let compares = [];
  let faq = [];
  let topics = [];
  if (area.type === 'region') {
    const [row] = await regionGuide.load(ranking, req.site.id, { slugs: [area.slug], groups: true });
    if (row && row.climate.length) {
      rd = { ...row, reasons: regionGuide.bestTimeReasons(row.climate, ranking.formula, MONTHS_DE), bikeText: regionGuide.bikeText(row.bike),
        climateNote: regionGuide.climatePointNote(area.region) };
      d.climate = row.climate.map((c) => ({ ...c, month: Number(c.month) }));
      d.bestMonths = row.bestMonths;
    }
    // Camps der Region: Name (auch Unterregionen einer Gruppe) oder verknüpftes Hotel in der Region (camps.inArea)
    if (res.locals.campGuide) regionCamps = (await camps.list(req.site.id, {}, { rankingId: ranking.id })).filter((p) => camps.inArea(p, area.region));
    const t = await regionText.published(area.region.id);
    if (t) text = { ...t, blocks: describer.parseBody(t.body) };
    compares = (await regionText.comparesFor(req.site.id, area.region))
      .map((c) => ({ ...c, href: `/trainingsregionen/vergleich/${regionGuide.pairSlug([area.slug, c.slug])}` }));
    faq = regionGuide.regionFaq({
      region: area, ranking, climate: rd ? rd.climate : [], bike: rd ? rd.bike : null,
      hotels: { count: d.count, top: d.ranked[0] ? { name: d.ranked[0].name, score: d.ranked[0].score } : null },
      camps: regionCamps.map((p) => p.name),
      features: await featureQuestions(ranking, content.area_faq_features, d, fill),
      compare: compares.map((c) => ({ q: fill(content.area_faq_compare || '{name} oder {andere}?', { andere: c.name }), a: c.text })),
    }, MONTHS_DE);
    // Zusatzfragen je Region (region_texts): Wetter in bestimmten Monaten, nächstgelegene Objekte zu einer Veranstaltung
    const extra = [
      t && t.faq_months && t.faq_months.length ? regionGuide.monthsFaq(area, rd ? rd.climate : [], t.faq_months, MONTHS_DE) : null,
      t && t.faq_event ? regionGuide.eventFaq(t.faq_event, d.ranked, seo.distanceKm) : null,
    ].filter(Boolean);
    faq = [...faq.slice(0, 1), ...extra, ...faq.slice(1)];
    topics = await areaTopics.forArea(ranking, area, d);
  }
  // Länder: Redaktionstext mit eigenen Fragen; Hotelzahl und Leistungen rechnet die Seite aus den aktuellen Daten
  if (area.type === 'country') {
    const t = await regionText.countryText(ranking.id, area.country || area.code);
    if (t) text = { ...t, blocks: describer.parseBody(t.body) };
    faq = regionGuide.regionFaq({
      region: area, ranking,
      hotels: { count: d.count, top: d.ranked[0] ? { name: d.ranked[0].name, score: d.ranked[0].score } : null },
      features: await featureQuestions(ranking, content.area_faq_features, d, fill),
      compare: (t && Array.isArray(t.faq) ? t.faq : []).filter((f) => f && f.q && f.a),
    }, MONTHS_DE);
  }
  const siteUrl = res.locals.siteUrl;
  const base = rankingBase(ranking);
  const path = `${base}/${area.type === 'region' ? 'region' : 'land'}/${area.slug}`;
  const ov = await areas.overview(ranking, req.site.id);
  const best = seo.bestTimeText(d.bestMonths, MONTHS_DE);
  // Eigene Texte je Seite (page_seo, Admin) vor dem Muster des Rankings (area_* bzw. country_* in rankings.content)
  const override = await pageSeo.get(ranking.id, area.type === 'region' ? 'region' : 'land', area.slug);
  const seoTexts = pageSeo.areaTexts({ content, area, ranking, override, fill });
  const heading = seoTexts.h1;
  const subline = content.area_subline ? fill(content.area_subline) : null;
  const crumbs = [{ name: ranking.name, url: `${siteUrl}${seo.listPath(ranking)}` }];
  if (area.type === 'region') crumbs.push({ name: seo.countryName(area.country), url: `${siteUrl}${base}/land/${seo.countrySlug(area.country)}` });
  const parent = area.type === 'region' && area.region.parent && area.region.parent.status === 'active' ? area.region.parent : null;
  if (parent) crumbs.push({ name: parent.name, url: `${siteUrl}${base}/region/${parent.slug}` });
  crumbs.push({ name: area.name, url: `${siteUrl}${path}` });
  // Unterregionen: bei einer Gruppe ihre Mitglieds-Regionen, auf der Länderseite die obersten Regionen des Landes
  // (ohne gleichnamige Region wie Zypern); nur Regionen mit Einträgen
  const subRegions = ov.regions.filter((r) => r.count && (area.type === 'region'
    ? r.region.parent_id === area.region.id
    : r.country === area.country && !r.region.parent_id && r.name !== area.name));
  const rentalBox = req.hostRanking && ranking.id === req.hostRanking.id
    ? await require('../services/guides').box(req.site, { regionSlug: area.type === 'region' ? area.slug : null }) : null;
  const pbt = await partnerButtonTest(req, res, ranking, {
    list: area.type === 'region' ? area.slug : `land-${area.slug}`, placement: 'region', entities: d.ranked });
  res.render('public/area', {
    pbt,
    rentalBox,
    title: seoTexts.title,
    description: seoTexts.description || (text && text.summary ? text.summary : (d.count
      ? `${d.count === 1 ? `1 ${ranking.entity_label_sg}` : `${d.count} geprüfte ${ranking.entity_label_pl}`} ${area.nameIn}, sortiert nach ${ranking.score_name}.`
      : `${ranking.entity_label_pl} ${area.nameIn}: Ranking nach ${ranking.score_name}.`)
      + (best ? ` Beste Reisezeit: ${best}.` : '') + ' Herkunft jedes Werts öffentlich.'),
    canonical: `${siteUrl}${path}`,
    ogImage: `${siteUrl}/og/${area.type === 'region' ? 'region' : 'land'}/${area.slug}.png`,
    // Seiten mit zu wenigen Einträgen und Monatsansichten nicht indexieren
    noindex: !d.indexable || Boolean(month),
    jsonLd: [
      seo.breadcrumbLd(crumbs),
      ...(d.ranked.length ? [seo.itemListLd(heading, d.ranked.map((e) => ({ name: e.name, url: `${siteUrl}${entityPath(ranking, e)}` })))] : []),
      ...(faq.length ? [seo.faqLd(faq)] : []),
    ],
    heading, subline, ranking, area, d, month, best, crumbs, base, rd, regionCamps, text, compares, faq, topics, campModels: camps.MODELS, METRICS: regionGuide.METRICS,
    subRegions,
    otherRegions: ov.regions.filter((r) => !(area.type === 'region' && r.slug === area.slug) && !subRegions.includes(r)),
    // Land mit gleichnamiger Region (z. B. Zypern) nur einmal zeigen
    countries: ov.countries.filter((c) => !(area.type === 'country' && c.slug === area.slug) && !ov.regions.some((r) => r.name === c.name)),
    entityPath: (e) => entityPath(ranking, e),
    isHostRanking: req.hostRanking && req.hostRanking.id === ranking.id,
  });
}

async function findArea(siteId, kind, slug) {
  if (kind === 'region') {
    const r = await areas.region(siteId, slug);
    return r ? areas.regionArea(r) : null;
  }
  const code = seo.countryFromSlug(slug);
  return code ? areas.countryArea(code) : null;
}

router.get('/:kind(region|land)/:slug', wrap(async (req, res, next) => {
  const r = req.hostRanking;
  const area = r && (await findArea(req.site.id, req.params.kind, req.params.slug));
  if (!area) return next();
  await renderArea(req, res, r, area);
}));

// Themenseite einer Region (area_topics), z. B. /region/mallorca/hotels-mit-25-m-becken
async function renderAreaTopic(req, res, ranking, area, topicSlug) {
  const topic = await areaTopics.get(ranking, area, topicSlug);
  if (!topic) return false;
  const d = await areas.pageData(ranking, area, null);
  const list = await areaTopics.matching(ranking, topic, d.ranked);
  const siteUrl = res.locals.siteUrl;
  const base = rankingBase(ranking);
  const areaPath = `${base}/region/${area.slug}`;
  const path = `${areaPath}/${topic.slug}`;
  const fill = (tpl) => String(tpl || '').replace(/\{anzahl\}/g, String(list.length)).replace(/\{score\}/g, ranking.score_name);
  const crumbs = [{ name: ranking.name, url: `${siteUrl}${seo.listPath(ranking)}` }, { name: area.name, url: `${siteUrl}${areaPath}` }, { name: fill(topic.h1), url: `${siteUrl}${path}` }];
  res.render('public/area-topic', {
    title: fill(topic.title), description: fill(topic.description), canonical: `${siteUrl}${path}`,
    noindex: !areaTopics.indexable(topic, list.length),
    jsonLd: [seo.breadcrumbLd(crumbs), ...(list.length ? [seo.itemListLd(fill(topic.h1), list.map((e) => ({ name: e.name, url: `${siteUrl}${entityPath(ranking, e)}` })))] : [])],
    heading: fill(topic.h1), intro: fill(topic.intro), list, ranking, area, areaPath, entityPath: (e) => entityPath(ranking, e),
  });
  return true;
}

router.get('/region/:slug/:topic', wrap(async (req, res, next) => {
  const r = req.hostRanking;
  const area = r && (await findArea(req.site.id, 'region', req.params.slug));
  if (!area || !(await renderAreaTopic(req, res, r, area, req.params.topic))) return next();
}));

router.get('/rankings/:rslug/:kind(region|land)/:slug', wrap(async (req, res, next) => {
  const ranking = req.site && (await rankings.getRankingBySlug(req.params.rslug, req.site.id));
  const area = ranking && (await findArea(req.site.id, req.params.kind, req.params.slug));
  if (!area) return next();
  await renderArea(req, res, ranking, area);
}));

// Methodik des Host-Rankings unter /<scorename>, z. B. /triscore
router.get('/:page', wrap(async (req, res, next) => {
  const r = req.hostRanking;
  if (!r || req.params.page !== slugify(r.score_name)) return next();
  await renderMethod(req, res, r);
}));

// Objektseite des Host-Rankings unter /<objekttyp>/<slug>, z. B. /hotel/seehotel-xy
router.get('/:type/:slug', wrap(async (req, res, next) => {
  const r = req.hostRanking;
  if (!r || req.params.type !== r.entity_type || !(await renderEntity(req, res, r, req.params.slug))) return next();
}));

module.exports = router;
