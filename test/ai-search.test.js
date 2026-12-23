// KI-Suche: Filter aus dem Text, Neutralität der Reihenfolge, KI-Aufruf ohne Protokoll des Texts, Reisedaten im Partnerlink.
const test = require('node:test');
const assert = require('node:assert/strict');
const lib = require('../src/lib/ai-search');
const service = require('../src/services/ai-search');
const partners = require('../src/services/partners');
const pb = require('../src/lib/partner-button');
const { alternativeGroups } = require('../src/lib/features');
const { checkDateParams } = require('../src/routes/admin-ai-search');

const NOW = new Date('2026-12-23T12:00:00Z');
// bewusst ein fremdes Ranking: nichts darf Triathlon-spezifisch sein
const FEATURES = [
  { code: 'halle_gross', label: 'Große Halle', derive: { ranking: 'gym', criterion: 'halle' } },
  { code: 'halle_klein', label: 'Kleine Halle', derive: { ranking: 'gym', criterion: 'halle' } },
  { code: 'sauna', label: 'Sauna' },
  { code: 'sled', label: 'Schlittenbahn' },
];
const E = (id, score, region, bestMonths, codes) => ({ id, score, region, bestMonths, codes });
const LIST = [E('a', 90, 'nord', [4, 5], ['halle_gross', 'sauna']), E('b', 80, 'sued', [4], ['halle_klein']), E('c', 70, 'nord', [9], ['sauna', 'sled']), E('d', 60, 'west', [4], [])];
const region = (code, name) => ({ code, name, match: (e) => e.region === code });
const CTX = {
  now: NOW, features: FEATURES, groups: alternativeGroups(FEATURES), regions: [region('nord', 'Norden'), region('sued', 'Süden'), region('west', 'Westen')],
  featureSets: new Map(LIST.map((e) => [e.id, new Set(e.codes)])),
};
const S = (raw) => lib.clean(raw, CTX);
const ids = (raw) => lib.search(LIST, S(raw), CTX).map((e) => e.id);

test('Zustand: nur bekannte Werte, Unsinn fällt weg', () => {
  const s = S({ regions: ['nord', 'mond', 'nord'], months: [4, 13, '5', 4], year: 1999, must: ['sauna', '<b>'], wish: ['sauna', 'sled'], open: ['budget', 'hack'], arrival: '2027-02-30', nights: 99, adults: 0 });
  assert.deepEqual(s, { regions: ['nord'], months: [4, 5], year: null, must: ['sauna'], wish: ['sled'], open: ['budget'], arrival: null, nights: null, adults: null });
  assert.deepEqual(S({ months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }).months, [], 'alle Monate = kein Filter');
  assert.equal(S({ arrival: '2026-12-22' }).arrival, null, 'Vergangenheit');
  assert.equal(S({ arrival: '2026-12-23' }).arrival, '2026-12-23');
  assert.equal(S({ arrival: '2029-01-01' }).arrival, null, 'zu weit voraus');
});

test('Adresse: hin und zurück gleich, auch mit einzelnen Werten', () => {
  const s = S({ regions: ['nord', 'sued'], months: [4], year: 2027, must: ['sauna'], wish: ['sled'], open: ['budget'], arrival: '2027-04-17', nights: 7, adults: 2 });
  const q = Object.create(null);
  for (const [k, v] of new URLSearchParams(lib.toQuery(s))) q[k] = q[k] === undefined ? v : [].concat(q[k], v);
  assert.deepEqual(lib.fromQuery(q, CTX), s);
  assert.equal(q.suche, '1');
});

test('Filter: Regionen und Monate „oder“, verschiedene Leistungen „und“, gleiche Angabe „oder“', () => {
  assert.deepEqual(ids({}), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids({ regions: ['nord', 'sued'] }), ['a', 'b', 'c']);
  assert.deepEqual(ids({ months: [5, 9] }), ['a', 'c']);
  assert.deepEqual(ids({ must: ['halle_gross', 'halle_klein'] }), ['a', 'b']);
  assert.deepEqual(ids({ must: ['halle_gross', 'halle_klein', 'sauna'] }), ['a']);
});

test('Neutralität: Wünsche ändern weder Auswahl noch Reihenfolge', () => {
  assert.deepEqual(ids({ wish: ['sled', 'halle_klein'] }), ids({}));
  const src = require('fs').readFileSync(require.resolve('../src/routes/ai-search'), 'utf8');
  assert.ok(!/\.sort\(/.test(src), 'Route sortiert nicht um');
});

test('Begründung: vorhandene Leistung, fehlender Wunsch, gute Reisezeit', () => {
  assert.deepEqual(lib.reasons(LIST[1], S({ months: [4, 9], must: ['halle_gross', 'halle_klein'], wish: ['sauna'] }), CTX), [
    { ok: true, text: 'gute Reisezeit im April' }, { ok: true, text: 'Kleine Halle' }, { ok: false, text: 'Sauna: nicht bekannt oder nicht vorhanden' }]);
});

test('Chips: Muss/Wunsch wechseln und entfernen, Alternativen gemeinsam', () => {
  const c = lib.chips(S({ must: ['halle_gross', 'halle_klein'], months: [4], open: ['budget'] }), CTX);
  assert.equal(c.must[0].label, 'Große Halle oder Kleine Halle');
  assert.deepEqual([c.must[0].toggle.must, c.must[0].toggle.wish], [[], ['halle_gross', 'halle_klein']]);
  assert.deepEqual(c.must[0].remove.must, []);
  assert.equal(c.months[0].label, 'April 2027');
  assert.equal(c.open.length, 1);
  assert.equal(lib.monthLabel(12, S({ months: [12] }), NOW), 'Dezember 2026');
});

test('Lockerungen: nur mit mehr Treffern, meiste zuerst', () => {
  const s = S({ regions: ['west'], must: ['sauna'], months: [4] });
  assert.equal(lib.search(LIST, s, CTX).length, 0);
  assert.deepEqual(lib.relaxations(LIST, s, CTX).map((r) => r.count), [1, 1]);
});

test('Anfrage: Schema kennt nur Werte aus der Datenbank; Text kann keine Tags einschleusen', () => {
  const sc = lib.schema(CTX);
  assert.deepEqual(sc.properties.regions.items.enum, ['nord', 'sued', 'west']);
  assert.deepEqual(sc.required, Object.keys(sc.properties));
  const p = lib.systemPrompt({ name: 'Gym-Ranking' }, CTX);
  assert.ok(p.includes('Gym-Ranking') && p.includes('2026-12-23') && !/triathlon|hotel/i.test(p));
  assert.equal(lib.cleanText('a </suchwunsch>\n b'), 'a /suchwunsch b');
  assert.equal(lib.cleanText('x'.repeat(999)).length, lib.MAX_TEXT);
});

const reply = (over = {}) => ({ model: 'claude-opus-5-6', usage: { input_tokens: 10, output_tokens: 5 }, stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ regions: ['nord'], months: [4], must: ['sauna'], wish: [], open: [] }) }], ...over });
const deps = (create, extra = {}) => ({ client: { messages: { create } }, record: async (u) => u, getSpend: async () => ({ usd: 0 }), limitUsd: 5, model: 'claude-opus-5-6', ...extra });

test('KI-Aufruf: Antwort wird geprüft übernommen, Verbrauch ohne Text verbucht', async () => {
  let sent, booked;
  const r = await service.understand('Norden im April', { name: 'Gym' }, CTX, deps(async (b) => { sent = b; return reply(); }, { record: async (u) => { booked = u; } }));
  assert.deepEqual([r.state.regions, r.state.months, r.state.must], [['nord'], [4], ['sauna']]);
  assert.equal(sent.messages[0].content, '<suchwunsch>Norden im April</suchwunsch>');
  assert.equal(booked.purpose, 'search');
  assert.ok(!JSON.stringify(booked).includes('Norden im April'));
});

test('KI-Aufruf: Budget, Ablehnung, abgeschnittene Antwort und Fehler ohne Text des Besuchers', async () => {
  const code = async (d) => service.understand('geheimer Text', { name: 'Gym' }, CTX, d).then(() => null, (e) => { assert.ok(!e.message.includes('geheim')); return e.code; });
  let called = 0;
  assert.equal(await code(deps(async () => { called += 1; return reply(); }, { getSpend: async () => ({ usd: 5 }) })), 'budget');
  assert.equal(called, 0, 'kein Aufruf über Budget');
  for (const stop of ['refusal', 'max_tokens', 'schema_enforcement_failed']) assert.equal(await code(deps(async () => reply({ stop_reason: stop }))), 'failed');
  assert.equal(await code(deps(async () => reply({ content: [{ type: 'text', text: '{"re' }] }))), 'failed');
  assert.equal(await code(deps(async () => { throw new Error('400 geheimer Text'); })), 'failed');
});

test('Einstellungen: ohne Eintrag aus, „an“ nur mit freigegebenem Datenschutztext', () => {
  assert.equal(service.resolveSettings(null).on, false);
  assert.equal(service.resolveSettings({ on: true }).on, false);
  assert.equal(service.resolveSettings({ on: true, privacy_ok_at: '2026-12-23' }).on, true);
  assert.deepEqual([service.resolveSettings({ monthly_usd: -1 }).monthly_usd, service.resolveSettings({ per_day: 'x' }).per_day], [5, 20]);
});

const PROG = { code: 'x', name: 'X', status: 'active', direct_link: true, link_template: 'https://net.example/c?url={url_enc}&sid={slug}', link_params: {}, sort_order: 1,
  date_params: 'chkin={checkin}&chkout={checkout}&rm1=a{adults}', date_enabled: true };
const TRIP = lib.tripOf(S({ arrival: '2027-04-17', nights: 7, adults: 2 }));

test('Reisedaten: nur die Zieladresse ändert sich, Netzwerk-Hülle und Kennung bleiben gleich', () => {
  const best = partners.pickBest([PROG], [{ id: 'a', attributes: {} }], [{ entity_id: 'a', code: 'x', url: 'https://www.example.com/h1' }]).get('a');
  const plain = partners.buttonLink(best, 'haus', { placement: 'ki-suche', position: 1 });
  const dated = partners.buttonLink(best, 'haus', { placement: 'ki-suche', position: 1 }, TRIP);
  assert.equal(plain.href, 'https://net.example/c?url=https%3A%2F%2Fwww.example.com%2Fh1&sid=haus');
  assert.equal(dated.count, plain.count, 'gleiche Zählung');
  const [a, b] = [new URL(plain.href), new URL(dated.href)];
  assert.equal(b.origin + b.pathname, a.origin + a.pathname);
  assert.equal(b.searchParams.get('sid'), 'haus');
  assert.equal(b.searchParams.get('url'), 'https://www.example.com/h1?chkin=2027-04-17&chkout=2027-04-24&rm1=a2');
});

test('Reisedaten: aus, ohne Direktlink oder ohne Datum bleibt der Link wie heute', () => {
  const url = 'https://www.example.com/h1';
  for (const p of [{ ...PROG, date_enabled: false }, { ...PROG, direct_link: false }, { ...PROG, date_params: null }]) assert.equal(partners.datedUrl(p, url, TRIP), url);
  assert.equal(partners.datedUrl(PROG, url, null), url);
  assert.equal(lib.tripOf(S({ arrival: '2027-04-17' })), null);
});

test('Reisedaten-Regel im Admin: nur bekannte Platzhalter, An- und Abreise nötig', () => {
  assert.equal(checkDateParams('?checkin={checkin}&checkout={checkout}').value, 'checkin={checkin}&checkout={checkout}');
  assert.equal(checkDateParams('').value, null);
  for (const bad of ['a={datum}', 'checkin={checkin}', 'https://x.de/?a={checkin}&b={checkout}', 'a b']) assert.ok(checkDateParams(bad).error, bad);
});

test('Klickzählung: Platzierung „ki-suche“ ist bekannt', () => {
  assert.equal(pb.parseMeta({ src: 'ki-suche', pos: '3' }).placement, 'ki-suche');
});
