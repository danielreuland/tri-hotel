// Camp-Anbieter: neutral gelistet (alphabetisch), ohne Score. Partnerstatus wird nur gekennzeichnet.
const db = require('../db');
const { logAction } = require('../lib/audit');
const { slugify, normalizeUrl, websiteKey } = require('../lib/util');

const MODELS = {
  operator: 'Reiseveranstalter',
  coach: 'Coach-Camp',
  resort: 'Sportresort / Trainingszentrum',
  community: 'Spezial- und Community-Camp',
  group: 'Vereins- und Gruppenreise',
};

// Merkmale für Matrix und Filter (Werte in camp_providers.features)
const FLAGS = {
  beginner: 'Einsteiger',
  women: 'Frauen-Camp',
  swim: 'Schwimm-Camp',
  family: 'Familie / Kinder',
  camp_only: 'Camp ohne Hotel',
  flight: 'Flug buchbar',
};
const HOTEL_VALUES = { yes: 'im Paket', optional: 'optional', partner: 'über Partner', required: 'Pflicht (Resort)', no: 'nicht enthalten', unknown: 'nicht erkennbar' };
const FLIGHT_VALUES = { yes: 'buchbar', partner: 'über Partner', no: 'nicht im Angebot', unknown: 'nicht erkennbar' };

// Ja/Nein/unbekannt eines Merkmals (Flug: "yes"/"partner" zählt als ja)
function flag(p, key) {
  const v = (p.features || {})[key];
  if (key === 'flight') return v === 'yes' || v === 'partner' ? true : v === 'no' ? false : null;
  return v === true ? true : v === false ? false : null;
}

// Suchmaschinen: Anbieter-Profile erst mit eigenem Kurzprofil ab MIN_PROFILE_WORDS Wörtern indexieren (sonst dünne Seite);
// Preisbeispiele sind keine Pflicht (Entscheidung Daniel, 18.11.2026, B-46)
const MIN_PROFILE_WORDS = 50;
function profileWords(p) {
  return (String((p && p.summary) || '').match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu) || []).length;
}
function indexable(p) {
  return profileWords(p) >= MIN_PROFILE_WORDS;
}

function parseFilters(q) {
  const f = {
    model: MODELS[q.typ] ? q.typ : null,
    region: String(q.region || '').trim().slice(0, 40) || null,
    flags: [].concat(q.merkmal || []).filter((k) => FLAGS[k]),
  };
  f.active = Boolean(f.model || f.region || f.flags.length);
  return f;
}

// Anbieter eines Rankings (camp_provider_rankings, Migration 143); rankingId null = alle Anbieter der Site (Admin)
const IN_RANKING = (param) => `(${param}::uuid IS NULL OR EXISTS (SELECT 1 FROM camp_provider_rankings cr WHERE cr.provider_id = p.id AND cr.ranking_id = ${param}))`;

// rankingId: öffentlich immer das Ranking der Seite (req.hostRanking), damit Triathlon- und Fitness-Racing-Anbieter getrennt bleiben
async function list(siteId, filters = {}, { rankingId = null } = {}) {
  const rows = await db.many(
    `SELECT p.*, COALESCE(json_agg(json_build_object('hotel_name', h.hotel_name, 'place', h.place, 'region', h.region, 'entity_id', h.entity_id,
              'lat', e.lat, 'lng', e.lng, 'country', e.country)
              ORDER BY h.sort_order) FILTER (WHERE h.id IS NOT NULL), '[]') AS hotels
       FROM camp_providers p LEFT JOIN camp_provider_hotels h ON h.provider_id = p.id LEFT JOIN entities e ON e.id = h.entity_id
      WHERE p.site_id = $1 AND p.status = 'active' AND ${IN_RANKING('$2')}
      GROUP BY p.id ORDER BY lower(p.name)`,
    [siteId, rankingId]
  );
  const siteRegions = filters.region ? await require('./areas').regions(siteId) : [];
  return rows.filter((p) =>
    (!filters.model || p.model === filters.model)
    && (!filters.region || matchRegion(p, filters.region, siteRegions))
    && (filters.flags || []).every((k) => flag(p, k) === true));
}

// ---------- Regionen: Anbieter ↔ Regionen der Site (B-91) ----------
// camp_providers.regions/destinations sind freie Namen („Kanaren“, „Lanzarote“, „Alpen“), die Site-Regionen haben eigene
// Namen und Gruppen (Kanaren = Lanzarote, Fuerteventura …). Ein Anbieter gehört zu einer Site-Region, wenn
// (a) ein Name in regions/destinations dem Namen der Region oder einer ihrer Unterregionen entspricht, oder
// (b) eines seiner verknüpften Hotels in der Region liegt (seo.inRegion, Koordinaten des Objekts).
// Ein Anbieter nur mit „Kanaren“ steht damit auf der Kanaren-Seite, auf der Lanzarote-Seite nur mit Hotel oder Ziel dort.
const normName = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9&]+/g, ' ').trim();

function regionNames(region, depth = 0) {
  const names = [normName(region.name)];
  if (depth < 4) for (const m of region.members || []) names.push(...regionNames(m, depth + 1));
  return names;
}

function inArea(p, region) {
  if (!p || !region) return false;
  const names = new Set(regionNames(region));
  if ([...(p.regions || []), ...(p.destinations || [])].some((x) => names.has(normName(x)))) return true;
  const seo = require('../lib/seo');
  return (p.hotels || []).some((h) => h && h.lat !== null && h.lat !== undefined && h.lng !== null && h.lng !== undefined && seo.inRegion(h, region));
}

// Site-Region zu einem Filterwert (Name oder Slug, Groß-/Kleinschreibung und Akzente egal)
function siteRegion(value, siteRegions) {
  const v = normName(value);
  const slug = String(value || '').trim().toLowerCase();
  return (siteRegions || []).find((r) => normName(r.name) === v || r.slug === slug) || null;
}

// Filter: Site-Region über inArea, sonst (z. B. „Alpen“, „Südafrika“) der freie Name des Anbieters
function matchRegion(p, value, siteRegions) {
  const r = siteRegion(value, siteRegions);
  if (r) return inArea(p, r);
  const v = normName(value);
  return [...(p.regions || []), ...(p.destinations || [])].some((x) => normName(x) === v);
}

// Auswahl im Filter: Site-Regionen mit mindestens einem Anbieter (Gruppe, darunter ihre Unterregionen), danach freie Gebiete
// der Anbieter, die keiner Site-Region entsprechen. Ergebnis: { site: [{ name, slug, sub, count }], other: [Name] }
function filterRegions(providers, siteRegions) {
  const ordered = [];
  for (const r of siteRegions || []) {
    if (r.parent) continue;
    ordered.push({ r, sub: false });
    for (const m of r.members || []) ordered.push({ r: m, sub: true });
  }
  const site = ordered.map(({ r, sub }) => ({ name: r.name, slug: r.slug, sub, count: providers.filter((p) => inArea(p, r)).length }))
    .filter((x) => x.count > 0);
  const known = new Set((siteRegions || []).map((r) => normName(r.name)));
  const other = [...new Set(providers.flatMap((p) => p.regions || []))]
    .filter((n) => !known.has(normName(n))).sort((a, b) => a.localeCompare(b, 'de'));
  return { site, other };
}

async function regions(siteId, providers = null, { rankingId = null } = {}) {
  const [all, siteRegions] = await Promise.all([providers || list(siteId, {}, { rankingId }), require('./areas').regions(siteId)]);
  return filterRegions(all, siteRegions);
}

async function bySlug(siteId, slug, rankingId = null) {
  return db.one(`SELECT p.* FROM camp_providers p WHERE p.site_id = $1 AND p.slug = $2 AND p.status = 'active' AND ${IN_RANKING('$3')}`, [siteId, slug, rankingId]);
}

// ---------- Rankings je Anbieter (Admin) ----------
async function rankingsOf(providerId) {
  return (await db.many('SELECT ranking_id FROM camp_provider_rankings WHERE provider_id = $1', [providerId])).map((r) => r.ranking_id);
}

// Auswahl aus dem Formular: nur Rankings der Site; mindestens eins (sonst erscheint der Anbieter nirgends öffentlich)
function parseRankingIds(body, siteRankings) {
  const allowed = new Set((siteRankings || []).map((r) => r.id));
  const ids = [...new Set([].concat((body && body.ranking_ids) || []))].filter((id) => allowed.has(id));
  return { ids, error: ids.length ? null : 'Bitte mindestens ein Ranking wählen.' };
}

async function setRankings(client, providerId, ids) {
  await client.query('DELETE FROM camp_provider_rankings WHERE provider_id = $1 AND NOT (ranking_id = ANY($2::uuid[]))', [providerId, ids]);
  for (const id of ids) {
    await client.query('INSERT INTO camp_provider_rankings (provider_id, ranking_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [providerId, id]);
  }
}

// Hotels eines Anbieters, mit Link und Score, falls das Hotel im Ranking live ist
async function hotelsOf(providerId, rankingId) {
  return db.many(
    `SELECT h.*, e.slug AS entity_slug, e.name AS entity_name, er.score, er.status AS ranking_status, er.completeness
       FROM camp_provider_hotels h
       LEFT JOIN entities e ON e.id = h.entity_id
       LEFT JOIN entity_rankings er ON er.entity_id = e.id AND er.ranking_id = $2 AND er.status = 'live'
      WHERE h.provider_id = $1 ORDER BY h.sort_order`,
    [providerId, rankingId]
  );
}

// Anbieter, die in einem Hotel Camps durchführen (für die Hotelseite)
// Anbieter-Hotel einem Objekt zuordnen: gleicher Name (ohne Allerweltswörter wie „Hotel“, Akzente egal), nur eindeutige Treffer
async function matchEntity(hotelName, client = db) {
  const { nameMatch } = require('./places');
  const rows = client.query ? (await client.query('SELECT id, name FROM entities')).rows : await db.many('SELECT id, name FROM entities');
  const hits = rows.filter((e) => nameMatch(hotelName, e.name) === 2);
  return hits.length === 1 ? hits[0].id : null;
}

// ---------- Verknüpfung Hotel ↔ Camp-Anbieter per Auswahl ----------

// Objekte der aktiven Rankings einer Site für die Auswahl (Name, Ort; live oder nicht)
async function entityOptions(siteId) {
  return db.many(
    `SELECT e.id, e.name, e.city, e.country, bool_or(er.status = 'live') AS live
       FROM entities e JOIN entity_rankings er ON er.entity_id = e.id JOIN rankings r ON r.id = er.ranking_id
      WHERE r.status = 'active' AND r.site_id = $1 AND er.status <> 'rejected'
      GROUP BY e.id ORDER BY lower(e.name)`, [siteId]);
}

async function providerOptions(siteId) {
  return db.many(`SELECT id, name, status, seat FROM camp_providers WHERE site_id = $1 AND status <> 'archived' ORDER BY lower(name)`, [siteId]);
}

// Vorschlag für eine freie Zeile (Hotel nicht verknüpft): bestes Objekt nach Namen, bei Gleichstand der gleiche Ort.
// Nie automatisch verknüpfen – nur anzeigen. Ergebnis: { entity, exact } oder null
function suggestEntity(row, entities) {
  const { nameMatch } = require('./places');
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  let best = null;
  for (const e of entities) {
    const m = nameMatch(row.hotel_name, e.name) || nameMatch(e.name, row.hotel_name);
    if (!m) continue;
    const samePlace = Boolean(row.place && e.city && norm(row.place) === norm(e.city));
    const score = m * 2 + (samePlace ? 1 : 0);
    if (!best || score > best.score) best = { entity: e, exact: m === 2, score };
    else if (score === best.score) best.ambiguous = true;
  }
  return best && !best.ambiguous ? { entity: best.entity, exact: best.exact } : null;
}

// Freie Zeile meint dasselbe Hotel wie ein Objekt (gleicher Name ohne Allerweltswörter, Akzente egal)
function sameHotel(row, entity) {
  const { nameMatch } = require('./places');
  return Boolean(row && entity && nameMatch(row.hotel_name, entity.name) === 2);
}

// Hotels eines Anbieters speichern: verknüpfte Objekte (Reihenfolge der Auswahl) + freie Zeilen „Name | Ort | Region“.
// Bestehende Zeilen behalten ihre ID (gleiches Objekt bzw. gleicher freier Name); Ort/Region verknüpfter Zeilen aus dem Objekt.
// Freie Zeilen mit dem Namen eines verknüpften Objekts sind Dubletten: Die alte freie Zeile wird zur Verknüpfung
// (Fundstelle und Hotel-Meldung bleiben), eine neue freie Zeile mit diesem Namen wird nicht angelegt.
async function saveProviderHotels(client, providerId, { entityIds = [], free = [] }) {
  const old = (await client.query('SELECT * FROM camp_provider_hotels WHERE provider_id = $1', [providerId])).rows;
  const ents = entityIds.length ? (await client.query('SELECT id, name, city FROM entities WHERE id = ANY($1::uuid[])', [entityIds])).rows : [];
  const keep = new Set();
  let i = 0;
  for (const id of entityIds) {
    const e = ents.find((x) => x.id === id);
    if (!e) continue;
    const prev = old.find((r) => r.entity_id === id && !keep.has(r.id))
      || old.find((r) => !r.entity_id && !keep.has(r.id) && sameHotel(r, e));
    if (prev) {
      await client.query('UPDATE camp_provider_hotels SET entity_id = $5, hotel_name = $2, place = $3, sort_order = $4 WHERE id = $1', [prev.id, e.name, e.city || prev.place, i++, id]);
      keep.add(prev.id);
    } else {
      const r = await client.query('INSERT INTO camp_provider_hotels (provider_id, entity_id, hotel_name, place, sort_order) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [providerId, id, e.name, e.city || null, i++]);
      keep.add(r.rows[0].id);
    }
  }
  const freeRows = free.filter((h) => h.hotel_name && !ents.some((e) => sameHotel(h, e)));
  for (const h of freeRows) {
    const prev = old.find((r) => !r.entity_id && r.hotel_name === h.hotel_name && !keep.has(r.id));
    if (prev) {
      await client.query('UPDATE camp_provider_hotels SET place = $2, region = $3, sort_order = $4 WHERE id = $1', [prev.id, h.place || null, h.region || null, i++]);
      keep.add(prev.id);
    } else {
      const r = await client.query('INSERT INTO camp_provider_hotels (provider_id, entity_id, hotel_name, place, region, sort_order) VALUES ($1,NULL,$2,$3,$4,$5) RETURNING id',
        [providerId, h.hotel_name, h.place || null, h.region || null, i++]);
      keep.add(r.rows[0].id);
    }
  }
  const removed = old.filter((r) => !keep.has(r.id));
  if (removed.length) await client.query('DELETE FROM camp_provider_hotels WHERE id = ANY($1::uuid[])', [removed.map((r) => r.id)]);
  return { linked: entityIds.length, free: freeRows.length, removed: removed.map((r) => r.hotel_name) };
}

// Von der Objektseite aus: Anbieter dieses Objekts setzen (fügt Zeilen hinzu bzw. entfernt nur die Verknüpfungen dieses Objekts)
async function setEntityProviders(client, entity, providerIds) {
  const old = (await client.query('SELECT id, provider_id FROM camp_provider_hotels WHERE entity_id = $1', [entity.id])).rows;
  const added = [];
  for (const pid of providerIds) {
    if (old.some((r) => r.provider_id === pid)) continue;
    // freie Zeile mit passendem Namen beim Anbieter übernehmen statt doppelt anzulegen
    const free = (await client.query('SELECT id, hotel_name FROM camp_provider_hotels WHERE provider_id = $1 AND entity_id IS NULL', [pid])).rows
      .find((r) => suggestEntity({ hotel_name: r.hotel_name, place: null }, [entity]));
    if (free) {
      await client.query('UPDATE camp_provider_hotels SET entity_id = $2, hotel_name = $3, place = COALESCE($4, place) WHERE id = $1', [free.id, entity.id, entity.name, entity.city || null]);
    } else {
      await client.query(
        `INSERT INTO camp_provider_hotels (provider_id, entity_id, hotel_name, place, sort_order)
         VALUES ($1, $2, $3, $4, (SELECT COALESCE(max(sort_order), -1) + 1 FROM camp_provider_hotels WHERE provider_id = $1))`,
        [pid, entity.id, entity.name, entity.city || null]);
    }
    added.push(pid);
  }
  const removed = old.filter((r) => !providerIds.includes(r.provider_id));
  if (removed.length) await client.query('DELETE FROM camp_provider_hotels WHERE id = ANY($1::uuid[])', [removed.map((r) => r.id)]);
  return { added, removed: removed.map((r) => r.provider_id) };
}

// Noch nicht verknüpfte Anbieter-Hotels zuordnen; Rückgabe: neu verknüpfte Paare
async function autoLink() {
  const open = await db.many(`SELECT h.id, h.hotel_name, p.name AS provider FROM camp_provider_hotels h JOIN camp_providers p ON p.id = h.provider_id WHERE h.entity_id IS NULL`);
  const linked = [];
  for (const h of open) {
    const id = await matchEntity(h.hotel_name);
    if (!id) continue;
    await db.query('UPDATE camp_provider_hotels SET entity_id = $2 WHERE id = $1', [h.id, id]);
    linked.push({ provider: h.provider, hotel: h.hotel_name });
  }
  return linked;
}

async function forEntity(entityId, rankingId = null) {
  return db.many(
    `SELECT DISTINCT p.id, p.slug, p.name, p.model, p.model_label, p.partner, p.lead_active
       FROM camp_provider_hotels h JOIN camp_providers p ON p.id = h.provider_id
      WHERE h.entity_id = $1 AND p.status = 'active' AND ${IN_RANKING('$2')} ORDER BY p.name`,
    [entityId, rankingId]
  );
}

// Ziel der Weiterleitung: Partner-Link oder Website, mit Kampagnenkennung (nur wenn keine eigene vorhanden)
function outboundUrl(p, siteHost) {
  const target = p.partner && p.partner_url ? p.partner_url : p.website;
  try {
    const u = new URL(target);
    if (!u.searchParams.has('utm_source')) {
      u.searchParams.set('utm_source', siteHost || 'tri-hotel.de');
      u.searchParams.set('utm_medium', 'referral');
      u.searchParams.set('utm_campaign', 'trainingscamp');
    }
    return u.toString();
  } catch {
    return target;
  }
}

// source: Herkunftsseite (partners.clickSource)
async function countClick(providerId, source = '') {
  await db.query(
    `INSERT INTO outbound_clicks (kind, target_id, day, source, clicks) VALUES ('camp', $1, (now() AT TIME ZONE 'Europe/Berlin')::date, $2, 1)
     ON CONFLICT (kind, target_id, day, source, placement, position, variant, list) DO UPDATE SET clicks = outbound_clicks.clicks + 1`,
    [providerId, String(source || '').slice(0, 60)]
  );
}

async function clickStats(siteId) {
  const rows = await db.many(
    `SELECT p.id, COALESCE(sum(c.clicks) FILTER (WHERE c.day > current_date - 30), 0)::int AS last30, COALESCE(sum(c.clicks), 0)::int AS total
       FROM camp_providers p LEFT JOIN outbound_clicks c ON c.kind = 'camp' AND c.target_id = p.id
      WHERE p.site_id = $1 GROUP BY p.id`,
    [siteId]
  );
  return Object.fromEntries(rows.map((r) => [r.id, r]));
}

// Neuer Anbieter als Entwurf (Name, Website, optional Sitz); die automatische Prüfung startet sofort, öffentlich erst nach Freigabe
async function createDraft(siteId, body, adminId) {
  const form = { name: String(body.name || '').trim().slice(0, 120), website: normalizeUrl(body.website), seat: String(body.city || '').trim().slice(0, 120) || null };
  const errors = [];
  if (!form.name) errors.push('Name ist Pflicht.');
  if (!form.website) errors.push('Gültige Website angeben (https://…).');
  if (!errors.length) {
    const key = websiteKey(form.website);
    const dup = (await db.many('SELECT id, name, website FROM camp_providers WHERE site_id = $1', [siteId])).find((p) => websiteKey(p.website) === key);
    if (dup) errors.push(`Diese Website gehört schon zu „${dup.name}“.`);
  }
  if (errors.length) return { id: null, form, errors };
  let slug = slugify(form.name);
  for (let i = 2; await db.one('SELECT 1 FROM camp_providers WHERE site_id = $1 AND slug = $2', [siteId, slug]); i++) slug = `${slugify(form.name)}-${i}`;
  const row = await db.one(
    `INSERT INTO camp_providers (site_id, slug, name, model, website, seat, status, created_by) VALUES ($1, $2, $3, 'coach', $4, $5, 'draft', $6) RETURNING id`,
    [siteId, slug, form.name, form.website, form.seat, adminId]);
  await logAction(adminId, 'camp_provider', row.id, 'create_camp_provider', { name: form.name, website: form.website });
  await require('./camp-check').queue(row.id);
  return { id: row.id, form, errors };
}

module.exports = {
  createDraft,
  matchEntity, autoLink, entityOptions, providerOptions, suggestEntity, sameHotel, saveProviderHotels, setEntityProviders, MODELS, FLAGS, HOTEL_VALUES, FLIGHT_VALUES, flag, MIN_PROFILE_WORDS, profileWords, indexable, parseFilters, list, regions, inArea, matchRegion, filterRegions, siteRegion, bySlug, rankingsOf, parseRankingIds, setRankings, hotelsOf, forEntity, outboundUrl, countClick, clickStats };
