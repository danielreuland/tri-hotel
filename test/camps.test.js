const test = require('node:test');
const assert = require('node:assert/strict');
const camps = require('../src/services/camps');

test('camps.flag: ja/nein/unbekannt, Flug „über Partner“ zählt als buchbar', () => {
  const p = { features: { beginner: true, women: false, flight: 'partner' } };
  assert.equal(camps.flag(p, 'beginner'), true);
  assert.equal(camps.flag(p, 'women'), false);
  assert.equal(camps.flag(p, 'swim'), null);
  assert.equal(camps.flag(p, 'flight'), true);
  assert.equal(camps.flag({ features: { flight: 'unknown' } }, 'flight'), null);
});

test('camps.parseFilters: nur bekannte Typen und Merkmale', () => {
  const f = camps.parseFilters({ typ: 'coach', region: 'Mallorca', merkmal: ['beginner', 'hack'] });
  assert.deepEqual(f, { model: 'coach', region: 'Mallorca', flags: ['beginner'], active: true });
  assert.equal(camps.parseFilters({ typ: 'x' }).active, false);
});

test('camps.outboundUrl: Kampagnenkennung anhängen, vorhandene nicht überschreiben, Partner-Link bevorzugen', () => {
  const u = new URL(camps.outboundUrl({ website: 'https://coach.example/camps?x=1' }, 'tri-hotel.de'));
  assert.equal(u.searchParams.get('utm_source'), 'tri-hotel.de');
  assert.equal(u.searchParams.get('x'), '1');
  assert.equal(camps.outboundUrl({ website: 'https://a.example/?utm_source=partner' }), 'https://a.example/?utm_source=partner');
  assert.match(camps.outboundUrl({ website: 'https://a.example/', partner: true, partner_url: 'https://aff.example/r?id=7' }), /^https:\/\/aff\.example\/r\?id=7/);
});

test('camps.indexable: Profil erst ab Mindestzahl eigener Wörter in Suchmaschinen', () => {
  assert.equal(camps.profileWords({ summary: 'Coach-Camps auf Lanzarote – für Einsteiger und Profis.' }), 7);
  assert.equal(camps.profileWords({ summary: null }), 0);
  assert.equal(camps.indexable({ summary: 'kurz und knapp' }), false);
  assert.equal(camps.indexable({ summary: Array(camps.MIN_PROFILE_WORDS).fill('Wort').join(' ') }), true);
});

// Regionen wie live (B-33): Gruppe Kanaren mit Inseln, Spanien Festland (Land ohne Mallorca/Kanaren) mit Girona, Kreis-Regionen
const seo = require('../src/lib/seo');
function siteRegions() {
  return seo.resolveRegions([
    { id: 'm', slug: 'mallorca', name: 'Mallorca', match_rule: 'radius', country: 'ES', lat: 39.6, lng: 2.9, radius_km: 60 },
    { id: 'k', slug: 'kanaren', name: 'Kanaren', match_rule: 'children', country: 'ES' },
    { id: 'l', slug: 'lanzarote', name: 'Lanzarote', match_rule: 'radius', country: 'ES', lat: 29.04, lng: -13.63, radius_km: 40, parent_id: 'k' },
    { id: 't', slug: 'teneriffa', name: 'Teneriffa', match_rule: 'radius', country: 'ES', lat: 28.29, lng: -16.63, radius_km: 50, parent_id: 'k' },
    { id: 's', slug: 'spanien-festland', name: 'Spanien Festland', match_rule: 'country', country: 'ES', exclude_ids: ['m', 'k'] },
    { id: 'g', slug: 'girona', name: 'Girona & Costa Brava', match_rule: 'radius', country: 'ES', lat: 41.98, lng: 2.82, radius_km: 45, parent_id: 's' },
    { id: 'a', slug: 'salzburger-land', name: 'Salzburger Land', match_rule: 'radius', country: 'AT', lat: 47.6, lng: 13.1, radius_km: 60 },
  ]);
}
const R = (slug) => siteRegions().find((r) => r.slug === slug);
const hotel = (lat, lng, country) => ({ hotel_name: 'H', lat, lng, country });

test('camps.inArea: Name (auch Unterregion einer Gruppe, Akzente/Klammern egal) oder verknüpftes Hotel in der Region', () => {
  const lanzaroteOnly = { regions: ['Kanaren'], destinations: ['Lanzarote'], hotels: [] };
  assert.equal(camps.inArea(lanzaroteOnly, R('lanzarote')), true, 'Ziel Lanzarote');
  assert.equal(camps.inArea(lanzaroteOnly, R('kanaren')), true, 'Gruppe über eigenen Namen');
  assert.equal(camps.inArea({ regions: [], destinations: ['Lanzarote'] }, R('kanaren')), true, 'Gruppe über Unterregion');
  assert.equal(camps.inArea({ regions: ['Kanaren'], destinations: ['Kanaren'] }, R('teneriffa')), false, 'nur „Kanaren“ heißt nicht Teneriffa');
  assert.equal(camps.inArea({ regions: [], destinations: ['Fuschlsee (Österreich)'], hotels: [hotel(47.8, 13.27, 'AT')] }, R('salzburger-land')), true, 'Hotel im Umkreis');
  assert.equal(camps.inArea({ regions: [], destinations: ['Girona'], hotels: [] }, R('girona')), false, 'nur genaue Namen, kein Teilwort');
  assert.equal(camps.inArea({ regions: ['Europa'], hotels: [hotel(41.7, 2.85, 'ES')] }, R('spanien-festland')), true, 'Land-Regel über Hotel');
  assert.equal(camps.inArea({ regions: ['Mallorca'], hotels: [hotel(39.7, 3.0, 'ES')] }, R('spanien-festland')), false, 'Mallorca ist ausgenommen');
  assert.equal(camps.inArea({ regions: [], hotels: [{ hotel_name: 'frei', lat: null, lng: null }] }, R('mallorca')), false, 'freie Zeile ohne Koordinaten');
});

test('camps.matchRegion/filterRegions: Site-Regionen per Name oder Slug, übrige Gebiete der Anbieter als freier Name', () => {
  const regions = siteRegions();
  const ps = [
    { id: 1, regions: ['Kanaren'], destinations: ['Lanzarote'], hotels: [] },
    { id: 2, regions: ['Mallorca', 'Alpen'], destinations: ['Mallorca'], hotels: [] },
    { id: 3, regions: ['Südafrika'], destinations: ['Südafrika'], hotels: [] },
  ];
  assert.deepEqual(ps.filter((p) => camps.matchRegion(p, 'lanzarote', regions)).map((p) => p.id), [1]);
  assert.deepEqual(ps.filter((p) => camps.matchRegion(p, 'Kanaren', regions)).map((p) => p.id), [1]);
  assert.deepEqual(ps.filter((p) => camps.matchRegion(p, 'Alpen', regions)).map((p) => p.id), [2]);
  const f = camps.filterRegions(ps, regions);
  assert.deepEqual(f.site.map((r) => [r.name, r.sub, r.count]), [['Mallorca', false, 1], ['Kanaren', false, 1], ['Lanzarote', true, 1]]);
  assert.deepEqual(f.other, ['Alpen', 'Südafrika'], '„Kanaren“/„Mallorca“ stehen schon als Site-Region');
});

test('camps.parseRankingIds: nur Rankings der Site, mindestens eins (Migration 143)', () => {
  const site = [{ id: 'tri' }, { id: 'fr' }];
  assert.deepEqual(camps.parseRankingIds({ ranking_ids: ['fr', 'fremd', 'fr'] }, site), { ids: ['fr'], error: null });
  assert.deepEqual(camps.parseRankingIds({ ranking_ids: 'tri' }, site).ids, ['tri'], 'ein Kästchen kommt als Text');
  assert.match(camps.parseRankingIds({}, site).error, /mindestens ein Ranking/);
});
