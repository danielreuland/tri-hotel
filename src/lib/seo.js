// SEO-Hilfen: Länder- und Regionsseiten, beste Reisemonate, strukturierte Daten (JSON-LD). Reine Funktionen.
const COUNTRIES = require('./countries');
const scoring = require('../services/scoring');
const { slugify } = require('./util');

// Länder mit Artikel (für „Triathlon-Hotels in der Türkei“)
const COUNTRY_IN = {
  CH: 'in der Schweiz', TR: 'in der Türkei', US: 'in den USA', NL: 'in den Niederlanden', AE: 'in den Vereinigten Arabischen Emiraten',
  GB: 'im Vereinigten Königreich', CZ: 'in Tschechien', SK: 'in der Slowakei', DO: 'in der Dominikanischen Republik',
};

function countryName(code) {
  const hit = COUNTRIES.find((c) => c[0] === code);
  return hit ? hit[1] : code;
}

function countryIn(code) {
  return COUNTRY_IN[code] || `in ${countryName(code)}`;
}

function countrySlug(code) {
  return slugify(countryName(code));
}

function countryFromSlug(slug) {
  const hit = COUNTRIES.find((c) => slugify(c[1]) === slug);
  return hit ? hit[0] : null;
}

function distanceKm(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Regeln einer Region (Migration 141): 'radius' = Mittelpunkt + Radius, 'children' = Unterregionen zusammen,
// 'country' = Land ohne die Regionen in exclude_ids. Gruppen brauchen die übrigen Regionen → vorher resolveRegions().
const REGION_RULES = ['radius', 'children', 'country'];
const ruleOf = (region) => (REGION_RULES.includes(region.match_rule) ? region.match_rule : 'radius');
const isGroup = (region) => ruleOf(region) !== 'radius';

// Hängt an jede Region (nicht aufzählbar, damit JSON und Logs keine Kreise sehen) parent, members und excluded an.
// rows: alle Regionen, auf die sich Gruppen beziehen können (üblicherweise alle aktiven Regionen einer Site).
function resolveRegions(rows) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const r of rows) {
    Object.defineProperty(r, 'parent', { value: (r.parent_id && byId.get(r.parent_id)) || null, enumerable: false, configurable: true });
    Object.defineProperty(r, 'members', { value: rows.filter((c) => c.parent_id && c.parent_id === r.id), enumerable: false, configurable: true });
    Object.defineProperty(r, 'excluded', { value: (r.exclude_ids || []).map((id) => byId.get(id)).filter(Boolean), enumerable: false, configurable: true });
  }
  return rows;
}

// Liegt ein Objekt in einer Region?
function inRegion(entity, region, depth = 0) {
  if (entity.lat === null || entity.lat === undefined || entity.lng === null || entity.lng === undefined) return false;
  const rule = ruleOf(region);
  if (rule === 'radius') {
    const d = distanceKm({ lat: Number(entity.lat), lng: Number(entity.lng) }, { lat: Number(region.lat), lng: Number(region.lng) });
    return d <= Number(region.radius_km);
  }
  if (depth > 4) return false;   // Schutz gegen Kreise in parent_id/exclude_ids
  if (!Array.isArray(region.members)) throw new Error(`Region ${region.slug}: Gruppe ohne resolveRegions() geladen`);
  if (rule === 'children') return region.members.some((m) => inRegion(entity, m, depth + 1));
  const country = String(entity.country || '').toUpperCase();
  return country === String(region.country || '').toUpperCase() && !region.excluded.some((x) => inRegion(entity, x, depth + 1));
}

// Regionen eines Objekts, die genaueste zuerst: Kreis-Regionen vor Gruppen, sonst Reihenfolge der Liste
function regionsFor(entity, regions) {
  const hits = (regions || []).filter((r) => inRegion(entity, r));
  return [...hits.filter((r) => !isGroup(r)), ...hits.filter(isGroup)];
}

// Hauptregion eines Objekts (Brotkrumen, Beispielbild, Hub): die genaueste
function primaryRegion(entity, regions) {
  return regionsFor(entity, regions)[0] || null;
}

// Klima je Monat über mehrere Objekte mitteln
function averageClimate(rows) {
  const out = [];
  for (let m = 1; m <= 12; m++) {
    const r = rows.filter((x) => Number(x.month) === m);
    const avg = (k) => {
      const v = r.map((x) => x[k]).filter((x) => x !== null && x !== undefined).map(Number);
      return v.length ? Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 10) / 10 : null;
    };
    if (r.length) out.push({ month: m, avg_high_c: avg('avg_high_c'), avg_low_c: avg('avg_low_c'), rain_days: avg('rain_days') });
  }
  return out;
}

// Beste Reisezeit (nur Information, nicht im Score): Monate, deren Klimawert im Bereich formula.best_time liegt.
// formula.best_time = { metric: 'avg_high_c', min: 16, max: 28, limits: [{ metric: 'windy_days', max: 12 }] };
// ohne Angabe gibt es keine Empfehlung. limits sind Zusatzgrenzen: Sie gelten nur, wenn der Monat dafür einen Wert hat
// (z. B. Starkwindtage nur mit Messstation) – fehlende Werte schließen einen Monat nicht aus.
function inRange(v, rule) {
  const n = Number(v);
  return (rule.min === undefined || n >= Number(rule.min)) && (rule.max === undefined || n <= Number(rule.max));
}

function inBestTimeRow(row, bt) {
  if (!row || !bt || !bt.metric) return false;
  const v = row[bt.metric];
  if (v === null || v === undefined || !inRange(v, bt)) return false;
  return (Array.isArray(bt.limits) ? bt.limits : []).every((l) => {
    const x = row[l.metric];
    return x === null || x === undefined || inRange(x, l);
  });
}

// Grenze aus best_time.limits, an der ein Monat scheitert (für Begründungen), sonst null
function failedLimit(row, bt) {
  return (Array.isArray((bt || {}).limits) ? bt.limits : []).find((l) => {
    const x = row[l.metric];
    return x !== null && x !== undefined && !inRange(x, l);
  }) || null;
}

function bestMonths(formula, climate) {
  const bt = (formula || {}).best_time;
  if (!bt || !bt.metric) return [];
  return (climate || [])
    .filter((row) => inBestTimeRow(row, bt))
    .map((row) => Number(row.month))
    .sort((a, b) => a - b);
}

// Monate zu lesbaren Spannen zusammenfassen: [3,4,5,10] -> "März–Mai, Oktober"
function monthRanges(months, names) {
  const sorted = [...new Set(months)].sort((a, b) => a - b);
  if (sorted.length === 12) return 'ganzjährig';
  const ranges = [];
  for (const m of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && m === last[1] + 1) last[1] = m;
    else ranges.push([m, m]);
  }
  // Spanne über den Jahreswechsel zusammenführen (Dezember + Januar)
  if (ranges.length > 1 && ranges[0][0] === 1 && ranges[ranges.length - 1][1] === 12) {
    const first = ranges.shift();
    ranges[ranges.length - 1][1] = first[1];
  }
  return ranges.map(([a, b]) => (a === b ? names[a - 1] : `${names[a - 1]}–${names[b - 1]}`)).join(', ');
}

// Beste Reisezeit in Worten: bei 9–11 Monaten „ganzjährig außer …“ statt einer langen Spanne, die nichts unterscheidet
function bestTimeText(months, names) {
  const set = [...new Set(months.map(Number))];
  if (set.length >= 9 && set.length < 12) {
    const rest = Array.from({ length: 12 }, (_, i) => i + 1).filter((m) => !set.includes(m));
    return `ganzjährig außer ${monthRanges(rest, names)}`;
  }
  return monthRanges(set, names);
}

// Wie viele Objekte haben welche (filterbare) Leistung? Häufigste zuerst
function featureShares(entities, featureMap, limit = 6) {
  const counts = new Map();
  for (const e of entities) {
    for (const f of featureMap.get(e.id) || []) {
      if (!f.filterable) continue;
      const c = counts.get(f.code) || { label: f.label, n: 0 };
      c.n += 1;
      counts.set(f.code, c);
    }
  }
  return [...counts.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label, 'de')).slice(0, limit);
}

// Alle Leistungen mit Anzahl, gruppiert wie im Katalog (group_label, sort_order) – für die Bereichsseiten
function featureGroupShares(entities, featureMap) {
  const counts = new Map();
  for (const e of entities) {
    for (const f of featureMap.get(e.id) || []) {
      const c = counts.get(f.code) || { label: f.label, group: f.group_label || 'Weitere', sort: f.sort_order || 0, filterable: f.filterable, n: 0 };
      c.n += 1;
      counts.set(f.code, c);
    }
  }
  const groups = [];
  for (const c of [...counts.values()].sort((a, b) => a.sort - b.sort)) {
    let g = groups.find((x) => x.label === c.group);
    if (!g) groups.push((g = { label: c.group, items: [] }));
    g.items.push(c);
  }
  return groups;
}

// ---------- JSON-LD ----------

// Sicher in <script type="application/ld+json"> einbetten
function ldJson(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

// Liste eines Rankings: Standard-Ranking unter /<Objekte> (z. B. /hotels), weitere unter /rankings/<slug>
function listPath(ranking) {
  return ranking.is_default ? `/${slugify(ranking.entity_label_pl)}` : `/rankings/${ranking.slug}`;
}

function websiteLd(site, url, searchPath = '/') {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: site.name,
    url,
    potentialAction: { '@type': 'SearchAction', target: `${url}${searchPath}?q={search_term_string}`, 'query-input': 'required name=search_term_string' },
  };
}

function itemListLd(name, items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    itemListOrder: 'https://schema.org/ItemListOrderDescending',
    numberOfItems: items.length,
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, url: it.url, name: it.name })),
  };
}

function faqLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: items.map((it) => ({ '@type': 'Question', name: it.q, acceptedAnswer: { '@type': 'Answer', text: it.a } })),
  };
}

function breadcrumbLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.url })),
  };
}

// Objekt mit redaktioneller Bewertung (nur wenn ein aussagekräftiger Score vorliegt)
function entityLd({ entity, ranking, site, url, result, image, description, features, reviewCount = 0, reviewAvg = null }) {
  const type = ranking.entity_type === 'hotel' ? 'Hotel' : 'LocalBusiness';
  const ld = {
    '@context': 'https://schema.org',
    '@type': type,
    name: entity.name,
    url,
    address: { '@type': 'PostalAddress', addressLocality: entity.city || undefined, addressCountry: entity.country || undefined },
  };
  if (entity.lat && entity.lng) ld.geo = { '@type': 'GeoCoordinates', latitude: Number(entity.lat), longitude: Number(entity.lng) };
  if (image) ld.image = image;
  if (description) ld.description = description;
  // Ausstattung als schema.org-Merkmale (nur vorhandene Leistungen)
  if (features && features.length) {
    ld.amenityFeature = features.map((f) => ({ '@type': 'LocationFeatureSpecification', name: f.label, value: true }));
  }
  if (result && result.eligible && result.score !== null) {
    ld.review = {
      '@type': 'Review',
      name: `${ranking.score_name} ${result.score}`,
      reviewBody: result.label || undefined,
      author: { '@type': 'Organization', name: site.name },
      publisher: { '@type': 'Organization', name: site.name },
      reviewRating: { '@type': 'Rating', ratingValue: result.score, bestRating: 100, worstRating: 0 },
    };
  }
  // Bewertungen von Athleten (auf der Seite sichtbar, Skala 1–5) – wir sind Dritte, keine Eigenbewertung des Hotels
  if (reviewCount > 0 && reviewAvg !== null) {
    ld.aggregateRating = { '@type': 'AggregateRating', ratingValue: Math.round(Number(reviewAvg) * 10) / 10, ratingCount: reviewCount, bestRating: 5, worstRating: 1 };
  }
  return ld;
}

// Link zu den Google-Bewertungen eines Ortes über die offiziellen Maps-URLs (kein Schlüssel, keine Datenübertragung beim Seitenaufruf).
// Mit Place ID exakt, sonst Suche nach Name und Anschrift bzw. Ort.
function googleMapsUrl(entity) {
  const a = (entity.attributes || {}).address || {};
  const query = [entity.name, a.street, a.postal_code, a.city || entity.city, entity.country ? countryName(entity.country) : null].filter(Boolean).join(', ');
  const params = new URLSearchParams({ api: '1', query });
  const placeId = (entity.attributes || {}).google_place_id;
  if (placeId) params.set('query_place_id', placeId);
  return `https://www.google.com/maps/search/?${params}`;
}

// Einbettung (Maps Embed API, Modus „place“): Ort mit Infokarte inkl. Google-Bewertung
function googleMapsEmbedUrl(entity, key) {
  if (!key) return null;
  const placeId = (entity.attributes || {}).google_place_id;
  const a = (entity.attributes || {}).address || {};
  const q = placeId ? `place_id:${placeId}` : [entity.name, a.street, a.postal_code, a.city || entity.city, entity.country ? countryName(entity.country) : null].filter(Boolean).join(', ');
  return `https://www.google.com/maps/embed/v1/place?${new URLSearchParams({ key, q, language: 'de' })}`;
}

// Suchergebnis-Längen: Titel ~60 Zeichen (Marke nur anhängen, wenn sie noch passt), Beschreibung ~155 am Wortende gekürzt
const TITLE_MAX = 60;
const DESC_MAX = 155;
const MIN_SENTENCE_CUT = 70;

// Titel der Profilseite: „Name (Ort) – TriScore 78“; zu lang → ohne Ort; noch zu lang → Name gekürzt, Score bleibt
function entityTitle(name, place, scorePart) {
  const tail = scorePart ? ` – ${scorePart}` : '';
  const full = `${name}${place ? ` (${place})` : ''}${tail}`;
  if (full.length <= TITLE_MAX) return full;
  if (`${name}${tail}`.length <= TITLE_MAX) return `${name}${tail}`;
  const room = TITLE_MAX - tail.length - 1;
  return `${name.slice(0, room).replace(/[\s,;:&–-]+\S*$/, '').trim()}…${tail}`;
}

// Titel der Objektseite aus den Vorlagen des Rankings (rankings.content.entity_title: Text oder Liste, die erste, die
// in TITLE_MAX passt, gewinnt; sonst wird der Name in der letzten gekürzt). Platzhalter {name}, {ort}, {score}, {scorename};
// {ort} entfällt, wenn der Name ihn schon enthält. Ohne Vorlage null (dann entityTitle).
function entityTitleFromTemplates(templates, vars) {
  const list = [].concat(templates || []).map((t) => String(t || '').trim()).filter(Boolean);
  if (!list.length) return null;
  const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const ort = vars.ort && !norm(vars.name).includes(norm(vars.ort)) ? vars.ort : '';
  const fill = (t, name) => t
    .replace(/\{(\w+)\}/g, (m, k) => (k === 'name' ? name : k === 'ort' ? ort : vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ''))
    .replace(/\s{2,}/g, ' ').replace(/\s+([:,])/g, '$1').trim();
  for (const t of list) {
    const title = fill(t, vars.name);
    if (title.length <= TITLE_MAX) return title;
  }
  const last = list[list.length - 1];
  const room = TITLE_MAX - fill(last, '').length - 1;
  return fill(last, `${String(vars.name).slice(0, Math.max(room, 10)).replace(/[\s,;:&–-]+\S*$/, '').trim()}…`);
}

// Jüngstes Datum einer Liste (für lastmod in der Sitemap), null ohne gültige Werte
function latest(dates) {
  const t = (dates || []).map((d) => (d ? new Date(d).getTime() : NaN)).filter((n) => !Number.isNaN(n));
  return t.length ? new Date(Math.max(...t)) : null;
}

// Pfad ohne Schrägstrich am Ende (/hotels/ → /hotels); null, wenn nichts zu tun ist
function withoutTrailingSlash(url) {
  const i = url.indexOf('?');
  const p = i < 0 ? url : url.slice(0, i);
  if (p.length < 2 || !p.endsWith('/')) return null;
  const stripped = p.replace(/\/+$/, '');
  return stripped && !stripped.startsWith('//') ? stripped + (i < 0 ? '' : url.slice(i)) : null;
}

// Marke als Zusatz „| tri-hotel.de“, nur wenn der Titel dann noch in TITLE_MAX passt (sonst entfällt sie, statt abzuschneiden);
// steht die Marke schon im Titel (z. B. in einem Override), nicht doppelt anhängen
function fitTitle(title, brand) {
  const t = String(title || '').trim();
  if (!brand || t.toLowerCase().includes(String(brand).toLowerCase())) return t;
  const withBrand = `${t} | ${brand}`;
  return withBrand.length <= TITLE_MAX ? withBrand : t;
}

// Saisonjahr für Titel wie „Triathlon-Camps 2027“: ab dem Wechselmonat (Standard Oktober, Zeitzone Europe/Berlin) das nächste Jahr,
// weil dann schon für die kommende Saison gebucht wird; davor das laufende
function seasonYear(date = new Date(), fromMonth = 10) {
  const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit' })
    .format(date).split('-').map(Number);
  return m >= fromMonth ? y + 1 : y;
}

// Platzhalter {key} aus vars füllen; unbekannte oder leere Platzhalter entfallen samt doppelter Leerzeichen
function fillTemplate(tpl, vars) {
  return String(tpl || '')
    .replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : ''))
    .replace(/\s{2,}/g, ' ').replace(/\s+([:,.])/g, '$1').trim();
}

// Meta-Beschreibung der Objektseite nur aus vorhandenen Daten: Score mit Stufe (nur wenn im Ranking), Kernfakten
// (erster = Leitfakt, z. B. Becken, dann starke Fakten; Auswahl und Reihenfolge aus criteria.highlight_order), Anzahl geprüfter Werte.
// Fehlende Teile entfallen; Fakten werden von hinten weggelassen, bis alles in DESC_MAX passt.
function entityDescription({ name, place, scoreName, score, label, facts, checked }) {
  const who = `${name}${place && !String(name).includes(place) ? ` (${place})` : ''}`;
  const scorePart = score !== null && score !== undefined ? `${scoreName} ${score}${label ? ` – ${label}` : ''}` : null;
  const head = scorePart ? `${who}: ${scorePart}.` : `${who}:`;
  const tail = checked > 0 ? `${checked} geprüfte ${checked === 1 ? 'Wert' : 'Werte'}, Herkunft je Wert.` : 'Herkunft je Wert öffentlich.';
  const list = (facts || []).filter(Boolean).slice(0, 3);
  const out = descriptionWithList(head, list, tail);
  // Ohne Score und ohne Fakten bliebe nur „Name: …“ – dann Kurzform ohne Doppelpunkt
  return list.length || scorePart ? out : `${who}. ${tail}`;
}

function fitDescription(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= DESC_MAX) return t;
  const cut = t.slice(0, DESC_MAX);
  // Am Satzende kürzen, wenn dann noch genug Text bleibt; sonst am Wortende mit „…“
  const sentences = [...cut.matchAll(/[.!?](?=\s)/g)].map((m) => m.index + 1);
  const end = sentences.length ? sentences[sentences.length - 1] : 0;
  if (end >= MIN_SENTENCE_CUT) return cut.slice(0, end);
  const words = t.slice(0, DESC_MAX - 1);
  return `${words.slice(0, Math.max(words.lastIndexOf(' '), DESC_MAX - 30)).replace(/[\s,;:–-]+$/, '')}…`;
}

// Beschreibung aus festem Anfang und Ende; dazwischen so viele Einträge, wie als ganzer Satz passen
function descriptionWithList(head, items, tail) {
  const build = (list) => [head, list.length ? `${list.join(', ')}.` : '', tail].filter(Boolean).join(' ');
  const list = [...(items || [])];
  while (list.length && build(list).length > DESC_MAX) list.pop();
  return build(list);
}

module.exports = {
  fitTitle,
  fillTemplate,
  seasonYear,
  entityDescription,
  entityTitle,
  entityTitleFromTemplates,
  fitDescription,
  descriptionWithList,
  TITLE_MAX,
  DESC_MAX,
  googleMapsUrl,
  googleMapsEmbedUrl,
  countryName, countryIn, countrySlug, countryFromSlug, distanceKm, inRegion, resolveRegions, regionsFor, primaryRegion, isGroup, REGION_RULES,
  averageClimate, bestMonths, inBestTimeRow, failedLimit, monthRanges, bestTimeText, featureShares, featureGroupShares,
  ldJson, websiteLd, itemListLd, breadcrumbLd, faqLd, entityLd, listPath, latest, withoutTrailingSlash,
};
