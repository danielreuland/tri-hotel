// Ratgeber und Themenseiten einer Site als gemeinsame Liste (B-32): Übersicht /ratgeber, Link in Menü und Fußzeile,
// Startseiten-Bereich „Beliebte Themen“. Gezählt werden aktive Ratgeber (guides) und Themenseiten mit genug
// Treffern (area_topics), auch wenn sie auf noindex stehen. Sichtbar erst ab MIN_FOR_OVERVIEW Einträgen (Entscheidung Daniel 09.12.2026).
// Neutral: Reihenfolge fest (Ratgeber, dann Themen in Regions-/Themenreihenfolge), Partnerstatus fließt nicht ein.
const fs = require('fs');
const path = require('path');
const guides = require('./guides');
const areaTopics = require('./area-topics');

const MIN_FOR_OVERVIEW = 2;
const CACHE_MS = 10 * 60 * 1000;
const GUIDE_VIEWS = path.join(__dirname, '..', 'views', 'public', 'guides');

const guideLabel = (g) => ((g.settings || {}).box || {}).guide_label || g.h1;

// Rein und testbar: Ratgeber-Zeilen und Themen ([{ region, topic, count }]) → Einträge der Liste
function build(guideRows, topicRows, ranking) {
  const out = (guideRows || []).map((g) => ({
    kind: 'guide', href: `/ratgeber/${g.slug}`, label: guideLabel(g), title: g.h1, description: g.description || '',
    lastmod: g.content_changed_at || g.updated_on || null,
  }));
  for (const { region, topic, count } of topicRows || []) {
    out.push({
      kind: 'topic', href: `/region/${region.slug}/${topic.slug}`, label: areaTopics.fill(topic.h1, count, ranking),
      title: areaTopics.fill(topic.h1, count, ranking), description: areaTopics.fill(topic.description, count, ranking),
      region: region.name, count, lastmod: region.lastmod || null,
    });
  }
  return out;
}

const visible = (list) => Array.isArray(list) && list.length >= MIN_FOR_OVERVIEW;

async function load(site, ranking) {
  if (!site || !ranking) return [];
  const rows = (await guides.activeForSite(site.id)).filter((g) => fs.existsSync(path.join(GUIDE_VIEWS, `${g.view}.ejs`)));
  return build(rows, await areaTopics.listedForSite(ranking, site.id), ranking);
}

// Kurz zwischengespeichert je Site und Ranking (Menü und Fußzeile fragen auf jeder Seite); nach Admin-Änderungen leeren
const cache = new Map();
async function forSite(site, ranking) {
  if (!site || !ranking) return [];
  const key = `${site.id}:${ranking.id}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.list;
  let list = [];
  try {
    list = await load(site, ranking);
  } catch (err) {
    console.error('[topics] Liste nicht ladbar:', err.message);
    return hit ? hit.list : [];
  }
  cache.set(key, { list, at: Date.now() });
  return list;
}

function clearCache() {
  cache.clear();
}

module.exports = { MIN_FOR_OVERVIEW, build, visible, load, forSite, clearCache };
