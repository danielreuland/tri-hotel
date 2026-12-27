// Regionen verwalten (SEO-Landingpages): Name, „auf/am/an …“, Mittelpunkt + Radius oder Gruppe (Unterregionen, Land ohne …), Einleitungstext.
const express = require('express');
const db = require('../db');
const { requireAdmin } = require('../middleware/context');
const { logAction } = require('../lib/audit');
const { slugify } = require('../lib/util');
const regionData = require('../services/region-data');
const regionText = require('../services/region-text');
const stations = require('../services/stations');
const pageSeo = require('../services/page-seo');
const { REGION_RULES } = require('../lib/seo');

const router = express.Router();
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.use(requireAdmin);
router.param('id', (req, res, next, v) => (UUID_RE.test(v) ? next() : next('route')));

function readForm(b) {
  const errors = [];
  const num = (v) => Number(String(v || '').replace(',', '.'));
  const f = {
    site_id: UUID_RE.test(b.site_id || '') ? b.site_id : null,
    name: String(b.name || '').trim().slice(0, 80),
    name_in: String(b.name_in || '').trim().slice(0, 80),
    slug: slugify(b.slug || b.name),
    country: String(b.country || '').trim().toUpperCase().slice(0, 2),
    lat: num(b.lat), lng: num(b.lng), radius_km: num(b.radius_km),
    // Klimapunkt optional: beide leer = automatisch (Lage der Hotels bzw. tiefer gelegener Ort nahe der Mitte)
    climate_lat: String(b.climate_lat || '').trim() ? num(b.climate_lat) : null,
    climate_lng: String(b.climate_lng || '').trim() ? num(b.climate_lng) : null,
    intro: String(b.intro || '').trim().slice(0, 2000) || null,
    status: ['draft', 'active', 'archived'].includes(b.status) ? b.status : 'active',
    sort_order: Number(b.sort_order) || 100,
    // Gruppen (Migration 141): Regel, übergeordnete Region, bei „Land ohne …“ die ausgenommenen Regionen
    match_rule: REGION_RULES.includes(b.match_rule) ? b.match_rule : 'radius',
    parent_id: UUID_RE.test(b.parent_id || '') ? b.parent_id : null,
    exclude_ids: [].concat(b.exclude_ids || []).filter((id) => UUID_RE.test(id)),
  };
  if (f.match_rule !== 'country') f.exclude_ids = [];
  if (!f.site_id) errors.push('Site wählen.');
  if (!f.name || !f.name_in || !f.slug) errors.push('Name, „auf/am …“ und Slug sind Pflicht.');
  if (!/^[A-Z]{2}$/.test(f.country)) errors.push('Land als zweistelliger Code.');
  if (!(Math.abs(f.lat) <= 90) || !(Math.abs(f.lng) <= 180) || !(f.radius_km > 0 && f.radius_km <= 500)) errors.push('Koordinaten und Radius (1–500 km) prüfen.');
  if ((f.climate_lat === null) !== (f.climate_lng === null) || (f.climate_lat !== null && !(Math.abs(f.climate_lat) <= 90 && Math.abs(f.climate_lng) <= 180))) {
    errors.push('Klimapunkt: Breiten- und Längengrad angeben oder beide leer lassen.');
  }
  return { f, errors };
}

// Gruppen-Angaben gegen die übrigen Regionen prüfen: gleiche Site, keine Kreise über parent_id
function checkGroups(f, id, all) {
  const errors = [];
  const byId = new Map(all.map((r) => [r.id, r]));
  if (f.parent_id) {
    const p = byId.get(f.parent_id);
    if (!p || p.site_id !== f.site_id) errors.push('Übergeordnete Region muss zur selben Site gehören.');
    else if (p.match_rule === 'radius') errors.push(`„${p.name}“ ist keine Gruppe – zuerst dort die Regel „Unterregionen“ oder „Land ohne …“ wählen.`);
    for (let r = p, n = 0; r && n < 10; r = byId.get(r.parent_id), n++) {
      if (id && r.id === id) { errors.push('Übergeordnete Region: das ergäbe einen Kreis.'); break; }
    }
  }
  if (f.exclude_ids.some((x) => x === id || !byId.has(x) || byId.get(x).site_id !== f.site_id)) errors.push('Ausgenommene Regionen: nur andere Regionen derselben Site.');
  if (f.match_rule === 'country' && !f.exclude_ids.length) errors.push('„Land ohne …“: mindestens eine Region zum Ausnehmen wählen (sonst genügt die Länderseite).');
  return errors;
}

async function render(res, extra = {}) {
  const rows = await db.many(
    `SELECT r.*, s.name AS site_name, b.score AS bike_score, b.computed_at AS bike_at, b.error AS bike_error,
            (SELECT count(*)::int FROM region_climate_monthly c WHERE c.region_id = r.id) AS climate_months
       FROM regions r JOIN sites s ON s.id = r.site_id LEFT JOIN bike_areas b ON b.key = 'region:' || r.id
      ORDER BY s.name, r.sort_order, r.name`);
  const sites = await db.many(`SELECT id, name FROM sites ORDER BY is_default DESC, name`);
  const pairs = [];
  for (const s of sites) {
    const list = await regionText.pairOverview(s.id);
    if (list.length) pairs.push({ site: s, list });
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const r of rows) {
    r.parent_name = r.parent_id && byId.has(r.parent_id) ? byId.get(r.parent_id).name : null;
    r.member_names = rows.filter((c) => c.parent_id === r.id).map((c) => c.name);
    r.excluded_names = (r.exclude_ids || []).map((x) => byId.get(x)).filter(Boolean).map((x) => x.name);
  }
  res.render('admin/regions', { pairs, title: 'Regionen', rows, sites, errors: [], flash: null, edit: null, stationList: null, stationError: null, climatePointText: regionData.climatePointText, lowM: regionData.LOW_M, minHotels: regionData.MIN_HOTELS, ...extra });
}

router.get('/', wrap(async (req, res) => render(res, { flash: req.query.ok || null })));

// Title/H1/Beschreibung der Regions- und Länderseiten je Standard-Ranking einer Site (B-45). Leer = Muster aus rankings.content.
async function seoRows() {
  const rankingsSvc = require('../services/rankings');
  const areas = require('../services/areas');
  const seo = require('../lib/seo');
  const out = [];
  for (const site of await db.many('SELECT id, name FROM sites ORDER BY is_default DESC, name')) {
    const ranking = await rankingsSvc.getDefaultRanking(site.id);
    if (!ranking) continue;
    const ov = await areas.overview(ranking, site.id);
    const saved = new Map((await pageSeo.list(ranking.id)).map((r) => [`${r.page_type}:${r.slug}`, r]));
    const rows = [...ov.regions, ...ov.countries].map((area) => {
      const type = area.type === 'region' ? 'region' : 'land';
      const override = saved.get(`${type}:${area.slug}`) || null;
      const fill = (t) => seo.fillTemplate(t, { in: area.nameIn, name: area.name, score: ranking.score_name, objekte: ranking.entity_label_pl, objekt: ranking.entity_label_sg });
      const pattern = pageSeo.areaTexts({ content: ranking.content, area, ranking, override: null, fill });
      return { type, slug: area.slug, name: area.name, indexable: area.indexable, override, pattern, shownTitle: seo.fitTitle((override && override.title) || pattern.title, site.name) };
    });
    out.push({ site, ranking, rows });
  }
  return out;
}

router.get('/seo', wrap(async (req, res) => {
  res.render('admin/regions-seo', { title: 'Regionen: Title & H1', groups: await seoRows(), flash: req.query.ok || null, error: req.query.fehler || null, TITLE_MAX: require('../lib/seo').TITLE_MAX });
}));

router.post('/seo', wrap(async (req, res) => {
  const b = req.body;
  const ranking = UUID_RE.test(b.ranking_id || '') ? await db.one('SELECT id FROM rankings WHERE id = $1', [b.ranking_id]) : null;
  if (!ranking || !pageSeo.TYPES.includes(b.page_type) || !/^[a-z0-9-]+$/.test(b.slug || '')) return res.redirect('/admin/regionen/seo');
  const v = pageSeo.clean(b);
  const problems = require('../lib/brands').metaProblems([v.title, v.description].filter(Boolean).join(' '));
  const anchor = `#seo-${b.page_type}-${b.slug}`;
  if (problems.length) return res.redirect(`/admin/regionen/seo?fehler=${encodeURIComponent(`${b.slug}: ${problems.join(', ')} – nicht gespeichert`)}${anchor}`);
  const before = await pageSeo.get(ranking.id, b.page_type, b.slug);
  await pageSeo.set(ranking.id, b.page_type, b.slug, v);
  await logAction(req.session.admin.id, 'ranking', ranking.id, 'page_seo.set', { page: `${b.page_type}/${b.slug}`, before, after: v });
  res.redirect(`/admin/regionen/seo?ok=${encodeURIComponent(`/${b.page_type}/${b.slug} gespeichert`)}${anchor}`);
}));

// Vergleichsseite eines Regionspaars indexieren ja/nein (wirkt nur mit Redaktionstext)
router.post('/vergleich', wrap(async (req, res) => {
  const siteId = UUID_RE.test(req.body.site_id || '') ? req.body.site_id : null;
  const pair = String(req.body.pair || '');
  if (!siteId || !/^[a-z0-9-]+-vs-[a-z0-9-]+$/.test(pair)) return res.redirect('/admin/regionen#vergleiche');
  const indexable = req.body.indexable === '1';
  await regionText.setPairIndexable(siteId, pair, indexable);
  await logAction(req.session.admin.id, 'region', siteId, 'set_pair_indexable', { pair, indexable });
  res.redirect(`/admin/regionen?ok=${encodeURIComponent(`${pair}: ${indexable ? 'wird indexiert' : 'noindex'}`)}#vergleiche`);
}));

// Daten je Region (Klima mit Wind/Sonne/Wasser, Radrevier aus OSM) im Hintergrund berechnen – dauert je Region 1–3 Minuten
router.post('/daten', wrap(async (req, res) => {
  regionData.refreshAll({ force: req.body.alle === '1', log: (t) => console.log('[regionen]', t) }).catch((err) => console.error('[regionen]', err.message));
  await logAction(req.session.admin.id, 'region', req.session.admin.id, 'refresh_all_region_data', { force: req.body.alle === '1' });
  res.redirect(`/admin/regionen?ok=${encodeURIComponent('Berechnung läuft im Hintergrund (je Region 1–3 Minuten) – Seite später neu laden')}`);
}));
router.post('/:id/daten', wrap(async (req, res, next) => {
  const region = await db.one('SELECT * FROM regions WHERE id = $1', [req.params.id]);
  if (!region) return next();
  regionData.refresh(region, { force: true, adminId: req.session.admin.id }).catch((err) => console.error('[regionen]', err.message));
  res.redirect(`/admin/regionen?ok=${encodeURIComponent(`${region.name}: Berechnung läuft (1–3 Minuten) – Seite später neu laden`)}`);
}));
router.get('/:id', wrap(async (req, res, next) => {
  const edit = await db.one('SELECT * FROM regions WHERE id = $1', [req.params.id]);
  if (!edit) return next();
  // Messstationen im Umkreis nur auf Wunsch laden (Abruf bei NOAA)
  let stationList = null;
  let stationError = null;
  if (req.query.stationen === '1' && edit.match_rule === 'radius') {
    try {
      stationList = await stations.candidates(edit);
    } catch (err) {
      stationError = `Messstationen nicht abrufbar (${err.message}) – später erneut versuchen.`;
    }
  }
  return render(res, { edit, stationList, stationError });
}));

// Messstation für Wind und Regen von Hand wählen (leer = automatisch). Im Hintergrund: Der Abruf der Messwerte kann dauern;
// ein Fehler steht danach bei der Region in der Spalte „Daten“
router.post('/:id/stationen', wrap(async (req, res, next) => {
  const region = await db.one(`SELECT * FROM regions WHERE id = $1 AND match_rule = 'radius'`, [req.params.id]);
  if (!region) return next();
  const changes = ['wind', 'rain'].flatMap((kind) => {
    const v = req.body[kind];
    const cur = region[`${kind}_station`];
    const now = cur && cur.manual ? cur.id : '';
    return typeof v === 'string' && v !== now && (v === '' || /^(isd|ghcn):[\w-]{1,40}$/i.test(v)) ? [{ kind, id: v || null }] : [];
  });
  if (!changes.length) return res.redirect(`/admin/regionen?ok=${encodeURIComponent(`${region.name}: Messstationen unverändert`)}`);
  (async () => {
    const done = [];
    const errors = [];
    for (const c of changes) {
      try {
        done.push(await stations.setRegionStation(region, c.kind, c.id));
      } catch (err) {
        errors.push(`Messstation ${c.kind === 'wind' ? 'Wind' : 'Regen'}: ${err.message} (bisherige Zuordnung bleibt)`);
      }
    }
    // andere Hinweise (z. B. Wassertemperatur) stehen lassen, nur frühere zur Stationswahl ersetzen
    const kept = String(region.data_error || '').split(' · ').filter((t) => t && !/^Messstation (Wind|Regen):/.test(t));
    await db.query('UPDATE regions SET data_error = $2 WHERE id = $1', [region.id, [...kept, ...errors].join(' · ') || null]);
    await logAction(req.session.admin.id, 'region', region.id, 'set_region_stations', { result: done, errors });
  })().catch((err) => console.error('[regionen]', err.message));
  return res.redirect(`/admin/regionen?ok=${encodeURIComponent(`${region.name}: Messwerte werden geladen (bis zu 2 Minuten) – Seite später neu laden`)}`);
}));

router.post('/:id?', wrap(async (req, res) => {
  const { f, errors } = readForm(req.body);
  errors.push(...checkGroups(f, req.params.id || null, await db.many('SELECT id, site_id, name, parent_id, match_rule FROM regions')));
  if (errors.length) return render(res, { errors, edit: { ...f, id: req.params.id } });
  try {
    if (req.params.id) {
      await db.query(
        `UPDATE regions SET site_id=$2, name=$3, name_in=$4, slug=$5, country=$6, lat=$7, lng=$8, radius_km=$9, intro=$10, status=$11, sort_order=$12,
           climate_lat=$13, climate_lng=$14, match_rule=$15, parent_id=$16, exclude_ids=$17::uuid[], updated_at=now() WHERE id=$1`,
        [req.params.id, f.site_id, f.name, f.name_in, f.slug, f.country, f.lat, f.lng, f.radius_km, f.intro, f.status, f.sort_order, f.climate_lat, f.climate_lng,
          f.match_rule, f.parent_id, f.exclude_ids]
      );
      await logAction(req.session.admin.id, 'region', req.params.id, 'edit_region', { name: f.name, radius_km: f.radius_km, climate_lat: f.climate_lat, climate_lng: f.climate_lng,
        match_rule: f.match_rule, parent_id: f.parent_id, exclude_ids: f.exclude_ids });
    } else {
      const row = await db.one(
        `INSERT INTO regions (site_id, name, name_in, slug, country, lat, lng, radius_km, intro, status, sort_order, climate_lat, climate_lng, match_rule, parent_id, exclude_ids)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16::uuid[]) RETURNING id`,
        [f.site_id, f.name, f.name_in, f.slug, f.country, f.lat, f.lng, f.radius_km, f.intro, f.status, f.sort_order, f.climate_lat, f.climate_lng,
          f.match_rule, f.parent_id, f.exclude_ids]
      );
      await logAction(req.session.admin.id, 'region', row.id, 'create_region', { name: f.name, match_rule: f.match_rule, parent_id: f.parent_id });
    }
  } catch (err) {
    if (err.code !== '23505') throw err;
    return render(res, { errors: ['Diesen Slug gibt es auf der Site schon.'], edit: { ...f, id: req.params.id } });
  }
  res.redirect('/admin/regionen?ok=Gespeichert');
}));

module.exports = router;
