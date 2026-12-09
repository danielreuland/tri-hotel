const test = require('node:test');
const assert = require('node:assert/strict');
const req = require('../src/services/camp-requests');

const now = new Date('2026-10-20T10:00:00Z');
const regions = [{ slug: 'mallorca', name: 'Mallorca' }, { slug: 'lanzarote', name: 'Lanzarote' }];
const base = { kind: 'private', period_month: '2027-03', persons: '4', rooms_double: '2' };

test('validateWishes: Zimmer müssen für alle reichen, Gruppe braucht einen Namen', () => {
  assert.deepEqual(req.validateWishes(base, { regions, now }).errors, []);
  assert.match(req.validateWishes({ ...base, rooms_double: '1' }, { regions, now }).errors.join(), /Zimmer reichen nicht/);
  assert.deepEqual(req.validateWishes({ ...base, rooms_double: '' }, { regions, now }).errors, [], 'ohne Zimmerangabe kein Fehler');
  assert.match(req.validateWishes({ ...base, kind: 'group' }, { regions, now }).errors.join(), /Vereins/);
  const g = req.validateWishes({ ...base, kind: 'group', club_name: 'Tri Club Nord', invoice_to_club: 'on', exclusive: 'own', destination: 'mallorca' }, { regions, now });
  assert.deepEqual(g.errors, []);
  assert.equal(g.wishes.invoice_to_club, true);
  assert.equal(req.validateWishes({ ...base, club_name: 'X' }, { regions, now }).wishes.club_name, null, 'Vereinsfelder nur bei Gruppe');
});

test('validateWishes: ungültige Werte fallen weg (Region, Fokus, Budget)', () => {
  const w = req.validateWishes({ ...base, destination: 'mond', focus: ['swim', 'hack'], budget_pp: '1.200 €' }, { regions, now }).wishes;
  assert.equal(w.destination, null);
  assert.deepEqual(w.focus, ['swim']);
  assert.equal(w.budget_pp, 1200, 'Punkt als Tausendertrenner');
  assert.equal(req.validateWishes({ ...base, budget_pp: '1200' }, { regions, now }).wishes.budget_pp, 1200);
});

const P = (id, name, extra = {}) => ({ id, name, status: 'active', contact_email: `${id}@x.de`, regions: [], destinations: [], features: {}, model: 'coach', ...extra });

test('rankProviders: nur nach Passung, Partnerstatus egal; Ziel schließt andere Regionen aus; ohne Adresse nicht wählbar', () => {
  const providers = [
    P('a', 'Alpha', { regions: ['Mallorca'], lead_active: true, lead_email: 'a@x.de' }),
    P('b', 'Beta', { regions: ['Mallorca'], match_months: [3], features: { swim: true } }),
    P('c', 'Gamma', { regions: ['Lanzarote'] }),
    P('d', 'Delta', { regions: ['Mallorca'], contact_email: null }),
  ];
  const w = req.validateWishes({ ...base, destination: 'mallorca', focus: ['swim'] }, { regions, now }).wishes;
  const ranked = req.rankProviders(providers, w, { regionName: 'Mallorca', monthNo: 3 });
  assert.deepEqual(ranked.map((p) => p.id), ['b', 'a'], 'Beta passt besser (Monat + Schwimmen), obwohl Alpha Partner ist');
  assert.ok(ranked[0].match.reasons.includes('Termin im Wunschmonat'));
});

test('scoreProvider: Zielregion über regionProviderIds (camps.inArea) statt Teilwort im Namen', () => {
  const w = req.validateWishes({ ...base, destination: 'lanzarote' }, { regions, now }).wishes;
  const islands = P('k', 'K', { regions: ['Kanaren'], destinations: ['Lanzarote'] });
  const other = P('m', 'M', { regions: ['Mallorca'] });
  assert.ok(req.scoreProvider(islands, w, { regionName: 'Lanzarote', regionProviderIds: ['k'] }).score > 0);
  assert.equal(req.scoreProvider(other, w, { regionName: 'Lanzarote', regionProviderIds: ['k'] }).score, -100);
  assert.equal(req.scoreProvider(islands, w, { regionName: 'Kanaren', regionProviderIds: [] }).score, -100, 'Liste entscheidet, nicht der Name');
});

test('scoreProvider: Hotel der Anfrage zählt stark, Gruppengröße und Vereinscamps werden berücksichtigt', () => {
  const w = req.validateWishes({ ...base, kind: 'group', club_name: 'TC', persons: '20', exclusive: 'own' }, { regions, now }).wishes;
  const inHotel = req.scoreProvider(P('h', 'H', { exclusive_groups: true }), w, { hotelProviderIds: ['h'] });
  const tooSmall = req.scoreProvider(P('s', 'S', { group_max: 12, exclusive_groups: false }), w, {});
  assert.ok(inHotel.score > tooSmall.score);
  assert.ok(inHotel.reasons.includes('Camps in diesem Hotel'));
  assert.ok(tooSmall.score < 0);
});

test('validateSelection: höchstens 5, nur angebotene Anbieter, Einwilligung und E-Mail Pflicht', () => {
  const ranked = ['1', '2', '3', '4', '5', '6'].map((id) => P(id, `A${id}`));
  const ok = req.validateSelection({ providers: ['1', '2', 'x'], name: 'Anna', email: 'anna@example.com', consent: 'on' }, ranked);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.ids, ['1', '2']);
  assert.match(req.validateSelection({ providers: ['1', '2', '3', '4', '5', '6'], name: 'Anna', email: 'anna@example.com', consent: 'on' }, ranked).errors.join(), /höchstens 5/);
  assert.equal(req.validateSelection({ providers: ['1'], name: 'Anna', email: 'kaputt' }, ranked).errors.length, 2);
});

test('consentText nennt jeden Empfänger; detailLines beschreibt Zimmer und Gruppe', () => {
  assert.match(req.consentText(['Alpha', 'Beta']), /Alpha, Beta/);
  const lines = req.detailLines({ kind: 'group', club_name: 'TC Nord', contact_role: 'Trainer', rooms_double: 2, rooms_single: 1, focus: ['bike'], support: 'coach',
    hotel_wanted: 'yes', flight_wanted: 'any', budget_pp: 1400, level_range: 'Einsteiger bis LD', own_coaches: true, exclusive: 'own', invoice_to_club: true, duration_days: 8 });
  assert.ok(lines.includes('Zimmer: 2 Doppelzimmer, 1 Einzelzimmer'));
  assert.ok(lines.some((l) => l.startsWith('Gruppe/Verein: TC Nord')));
  assert.ok(lines.includes('Rechnung an den Verein'));
  assert.ok(!lines.some((l) => l.startsWith('Flug')), '„egal“ wird nicht aufgeführt');
});

test('Camp-Anfrage: Hotel direkt anfragen (allein oder zusätzlich zu Anbietern)', () => {
  const ranked = [{ id: 'p1', name: 'Anbieter 1' }];
  const contact = { name: 'Anna K.', email: 'anna@example.com', consent: 'on' };
  const hotel = { id: 'h1', name: 'Hotel Mar', contact_email: 'info@mar.example' };
  const onlyHotel = req.validateSelection({ ...contact, ask_hotel: 'on' }, ranked, { hotel });
  assert.deepEqual(onlyHotel.errors, []);
  assert.equal(onlyHotel.askHotel, true);
  assert.deepEqual(onlyHotel.ids, []);
  const none = req.validateSelection({ ...contact }, ranked, { hotel });
  assert.match(none.errors.join(' '), /Hotel oder mindestens einen Anbieter/);
  const noAddress = req.validateSelection({ ...contact, ask_hotel: 'on' }, ranked, { hotel: { ...hotel, contact_email: null } });
  assert.equal(noAddress.askHotel, false, 'ohne Kontaktadresse kein Hotel als Empfänger');
  assert.match(req.consentText(['Hotel Mar', 'Anbieter 1']), /folgende Empfänger \(Camp-Anbieter bzw. Hotels\) weitergibt.*Hotel Mar, Anbieter 1/);
});

// ---------- B-91 (09.12.): Gruppe mit Hotels, Matching der Einzelanfrage ----------

test('validateWishes: Gruppe ohne Niveau/Betreuung/„Hotel inklusive?“, Ziel ist Pflicht', () => {
  const g = { ...base, kind: 'group', club_name: 'TC Nord', level: 'beginner', support: 'coach', hotel_wanted: 'yes', level_range: 'alle' };
  const r = req.validateWishes(g, { regions, now });
  assert.match(r.errors.join(), /Region/);
  const ok = req.validateWishes({ ...g, destination: 'mallorca' }, { regions, now });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.wishes.level, null);
  assert.equal(ok.wishes.support, null);
  assert.equal(ok.wishes.hotel_wanted, 'any');
  assert.equal(ok.wishes.level_range, null);
  const single = req.validateWishes({ ...base, level: 'beginner', support: 'coach' }, { regions, now }).wishes;
  assert.equal(single.level, 'beginner', 'Einzelanfrage behält Niveau');
  assert.equal(single.support, 'coach');
});

test('hotelCandidates: Region, Kontaktadresse, nicht abgemeldet, Ranking-Reihenfolge; Hotel der Hotelseite vorn', () => {
  const region = { slug: 'mallorca', name: 'Mallorca', match_rule: 'radius', lat: 39.6, lng: 2.9, radius_km: 60 };
  const E = (id, extra = {}) => ({ id, name: id, slug: id, lat: 39.6, lng: 2.9, country: 'ES', contact_email: `${id}@h.de`, score: 80, ...extra });
  const live = [E('a', { score: 90 }), E('b', { contact_email: null }), E('c', { inquiry_opt_out_at: new Date() }), E('d', { lat: 28.0, lng: -15.0 }), E('e', { score: 70 })];
  assert.deepEqual(req.hotelCandidates(live, region).map((h) => h.id), ['a', 'e']);
  assert.deepEqual(req.hotelCandidates(live, region, live[4]).map((h) => h.id), ['e', 'a'], 'Hotel der Hotelseite zuerst, nicht doppelt');
  assert.deepEqual(req.hotelCandidates(live, null).map((h) => h.id), [], 'ohne Region keine Kandidaten');
});

test('validateSelection: Gruppe wählt bis zu 5 Hotels (nur Kandidaten), Hotel oder Anbieter Pflicht', () => {
  const hotels = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((id) => ({ id, name: id }));
  const contact = { name: 'Anna', email: 'anna@example.com', consent: 'on' };
  const ok = req.validateSelection({ ...contact, hotels: ['h1', 'h2', 'fremd'] }, [], { hotels });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.hotelIds, ['h1', 'h2']);
  assert.match(req.validateSelection({ ...contact, hotels: hotels.map((h) => h.id) }, [], { hotels }).errors.join(), /höchstens 5 Hotels/);
  assert.match(req.validateSelection({ ...contact }, [], { hotels }).errors.join(), /mindestens ein Hotel oder einen Anbieter/);
  assert.deepEqual(req.validateSelection({ ...contact, hotels: ['h1'] }, [], {}).hotelIds, [], 'Einzelanfrage: keine Hotelliste');
});

test('rankProviders: Gleichstand zufällig statt alphabetisch; preselect nur mit Passung über die Region hinaus', () => {
  const w = req.validateWishes({ ...base, destination: 'mallorca' }, { regions, now }).wishes;
  const ps = ['a', 'b', 'c'].map((id) => P(id, id.toUpperCase(), { regions: ['Mallorca'] }));
  const ctx = { regionName: 'Mallorca', regionProviderIds: ['a', 'b', 'c'] };
  const seq = (vals) => { let i = 0; return () => vals[i++ % vals.length]; };
  assert.deepEqual(req.rankProviders(ps, w, ctx, { random: seq([0.9, 0.5, 0.1]) }).map((p) => p.id), ['c', 'b', 'a']);
  assert.deepEqual(req.rankProviders(ps, w, ctx, { random: seq([0.1, 0.5, 0.9]) }).map((p) => p.id), ['a', 'b', 'c']);
  assert.deepEqual(req.preselect(req.rankProviders(ps, w, ctx), ctx), [], 'nur Region → keine Vorauswahl');
  const swim = req.validateWishes({ ...base, destination: 'mallorca', focus: ['swim'] }, { regions, now }).wishes;
  const withSwim = [...ps, P('s', 'S', { regions: ['Mallorca'], features: { swim: true } })];
  assert.deepEqual(req.preselect(req.rankProviders(withSwim, swim, { ...ctx, regionProviderIds: ['a', 'b', 'c', 's'] }), ctx), ['s']);
  assert.deepEqual(req.preselect(req.rankProviders([P('x', 'X', { features: { beginner: true } })], req.validateWishes({ ...base, level: 'beginner' }, { regions, now }).wishes, {}), {}), ['x'],
    'ohne Ziel: jede Passung > 0 zählt');
});

test('scoreProvider: Hotel „optional“ zählt bei „Hotel inklusive: ja“, Einsteiger-Grund nicht doppelt; ohne Adresse nur direkt', () => {
  const w = req.validateWishes({ ...base, hotel_wanted: 'yes', level: 'beginner' }, { regions, now }).wishes;
  const p = P('o', 'O', { features: { hotel: 'optional', beginner: true }, match_levels: ['beginner'] });
  const m = req.scoreProvider(p, w, {});
  assert.equal(m.score, 3, 'Hotel optional +1, Niveau +1, Einsteiger-Camp +1');
  assert.equal(m.reasons.filter((r) => /Einsteiger/.test(r)).length, 1);
  const noMail = P('n', 'N', { contact_email: null });
  assert.deepEqual(req.rankProviders([noMail], w, {}).map((x) => x.id), []);
  assert.deepEqual(req.directProviders([noMail], w, {}).map((x) => x.id), ['n']);
});
