const test = require('node:test');
const assert = require('node:assert/strict');
const topics = require('../src/services/topics');
const areaTopics = require('../src/services/area-topics');

const tri = { id: 'r1', score_name: 'TriScore', entity_label_pl: 'Hotels', is_default: true };
const gym = { id: 'r2', score_name: 'HybridScore', entity_label_pl: 'Gyms', is_default: false };

const guide = { slug: 'trainingslager-ferienwohnung', h1: 'Trainingslager in der Ferienwohnung', description: 'Planung ohne Hotel',
  settings: { box: { guide_label: 'Ratgeber Ferienwohnung' } }, content_changed_at: new Date('2026-11-20') };
const topic = {
  region: { slug: 'mallorca', name: 'Mallorca', lastmod: new Date('2026-12-01') },
  topic: { slug: 'hotels-mit-25-m-becken', h1: 'Hotels mit 25-m-Becken auf Mallorca', description: '{anzahl} Hotels, sortiert nach {score}.' },
  count: 18,
};

test('Ratgeber und Themen: Ratgeber zuerst, dann Themen; Platzhalter mit Anzahl und Scorename ersetzt', () => {
  const list = topics.build([guide], [topic], tri);
  assert.deepEqual(list.map((t) => t.kind), ['guide', 'topic']);
  assert.equal(list[0].href, '/ratgeber/trainingslager-ferienwohnung');
  assert.equal(list[0].label, 'Ratgeber Ferienwohnung');
  assert.equal(list[0].title, 'Trainingslager in der Ferienwohnung');
  assert.equal(list[1].href, '/region/mallorca/hotels-mit-25-m-becken');
  assert.equal(list[1].description, '18 Hotels, sortiert nach TriScore.');
  assert.equal(list[1].region, 'Mallorca');
});

test('Ratgeber und Themen: Label ohne Linktext im Kasten = H1', () => {
  const [g] = topics.build([{ ...guide, settings: {} }], [], tri);
  assert.equal(g.label, guide.h1);
});

test('Ratgeber und Themen: sichtbar erst ab 2 Einträgen, egal welcher Art', () => {
  assert.equal(topics.MIN_FOR_OVERVIEW, 2);
  assert.equal(topics.visible(topics.build([guide], [], tri)), false);
  assert.equal(topics.visible(topics.build([], [topic], tri)), false);
  assert.equal(topics.visible(topics.build([guide], [topic], tri)), true);
  assert.equal(topics.visible(topics.build([guide, { ...guide, slug: 'zwei' }], [], tri)), true);
  assert.equal(topics.visible(null), false);
});

test('Ratgeber und Themen: zweites Ranking ohne Themen – nichts Triathlon-spezifisches im Text', () => {
  const list = topics.build([], [{ ...topic, topic: { ...topic.topic, description: 'Nach {score}' } }], gym);
  assert.equal(list[0].description, 'Nach HybridScore');
  assert.deepEqual(topics.build([], [], gym), []);
});

test('Ratgeber und Themen: ohne Site oder Ranking leere Liste (kein Datenbankzugriff)', async () => {
  assert.deepEqual(await topics.forSite(null, tri), []);
  assert.deepEqual(await topics.forSite({ id: 's1' }, null), []);
});

test('Themenseite: indexierbar nur mit genug Treffern und ohne noindex', () => {
  assert.equal(areaTopics.indexable({ min_count: 5, noindex: false }, 5), true);
  assert.equal(areaTopics.indexable({ min_count: 5, noindex: false }, 4), false);
  assert.equal(areaTopics.indexable({ min_count: 5, noindex: true }, 21), false);
});

test('Themenseite auf noindex zählt weiter für /ratgeber', () => {
  const list = topics.build([guide], [{ ...topic, topic: { ...topic.topic, noindex: true } }], tri);
  assert.equal(topics.visible(list), true);
});
