const test = require('node:test');
const assert = require('node:assert/strict');
const fe = require('../src/lib/feature-evidence');

test('Leistung neu anhaken: Stufe 2 nur mit Beleg, Stufe 1 ohne', () => {
  assert.equal(fe.decide({ wanted: true, old: null, input: {} }).action, 'reject', 'ohne Beleg nicht speichern');
  const link = fe.decide({ wanted: true, old: null, input: { trust: '2', evidence_url: 'clublasanta.com/de/kids' } });
  assert.equal(link.action, 'insert');
  assert.equal(link.row.evidence_url, 'https://clublasanta.com/de/kids');
  assert.equal(link.row.source, 'admin');
  assert.equal(fe.decide({ wanted: true, old: null, input: { trust: '2', evidence_text: 'Telefonat 05.11.' } }).action, 'insert');
  const assess = fe.decide({ wanted: true, old: null, input: { trust: '2', assessment: 'on' } });
  assert.equal(assess.action, 'insert');
  assert.equal(assess.row.editorial_assessment, true);
  const owner = fe.decide({ wanted: true, old: null, input: { trust: '1' } });
  assert.deepEqual([owner.action, owner.row.source, owner.row.trust_level], ['insert', 'hotel', 1]);
  assert.equal(fe.decide({ wanted: true, old: null, input: { trust: '4' } }).row.trust_level, 2, 'Stufe 4 wird nie neu vergeben');
});

test('Einschätzung nur ohne Beleg; Altwerte ohne Beleg bleiben, bis sie geändert werden', () => {
  const both = fe.decide({ wanted: true, old: null, input: { trust: '2', evidence_text: 'Vermerk', assessment: 'on' } });
  assert.equal(both.row.editorial_assessment, false);
  const legacy = { trust_level: 2, evidence_url: null, evidence_text: null, editorial_assessment: false };
  assert.equal(fe.decide({ wanted: true, old: legacy, input: { trust: '2', evidence_url: '', evidence_text: '' } }).action, 'keep');
  assert.equal(fe.decide({ wanted: true, old: legacy, input: { trust: '2', evidence_text: 'Kids Club laut Prospekt' } }).action, 'update');
  assert.equal(fe.decide({ wanted: false, old: legacy, input: {} }).action, 'delete');
  assert.equal(fe.decide({ wanted: false, old: null, input: {} }).action, 'keep');
});

test('Automatisch erkannte Leistung bleibt, bis eine andere Stufe gewählt wird; Fundstelle gilt nicht als geändert', () => {
  const auto = { trust_level: 4, source: 'auto', evidence_url: 'https://Example.org/spa?utm_source=x', evidence_text: 'Sauna im Haus', editorial_assessment: false };
  assert.equal(fe.decide({ wanted: true, old: auto, input: { trust: '4', evidence_url: auto.evidence_url, evidence_text: auto.evidence_text } }).action, 'keep');
  const confirm = fe.decide({ wanted: true, old: auto, input: { trust: '2', evidence_url: auto.evidence_url, evidence_text: auto.evidence_text } });
  assert.deepEqual([confirm.action, confirm.row.trust_level, confirm.row.source], ['update', 2, 'admin']);
  assert.equal(fe.decide({ wanted: true, old: { ...auto, evidence_url: null, evidence_text: null }, input: { trust: '2' } }).action, 'reject');
});

test('Beleg in Worten und Entwurf für abgelehnte Zeilen', () => {
  assert.equal(fe.label({ trust_level: 2, evidence_url: 'https://x.org' }), 'Fundstelle');
  assert.equal(fe.label({ trust_level: 2, evidence_text: 'Telefonat' }), 'Vermerk');
  assert.equal(fe.label({ trust_level: 2, editorial_assessment: true }), 'Einschätzung der Redaktion');
  assert.equal(fe.label({ trust_level: 2 }), 'Beleg fehlt');
  assert.equal(fe.label({ trust_level: 1 }), 'vom Betreiber bestätigt');
  assert.equal(fe.label({ trust_level: 4 }), 'automatisch – nicht bestätigt');
  assert.equal(fe.draft('s1', []), null);
  const d = fe.draft('s1', [{ id: 'f1', input: { trust: '2', evidence_url: 'x', assessment: 'on' } }]);
  const session = { featureDraft: d };
  assert.equal(fe.take(session, 's2'), null, 'nur für die eigene Meldung');
  session.featureDraft = d;
  assert.deepEqual(fe.take(session, 's1').rows.f1, { trust: 2, evidence_url: 'x', evidence_text: '', assessment: true });
  assert.equal(session.featureDraft, undefined, 'nur einmal');
});
