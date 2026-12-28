const test = require('node:test');
const assert = require('node:assert/strict');
const tasks = require('../src/services/tasks');

test('tasks: Spalten und Labels, Fingerabdruck ändert sich mit dem Inhalt', () => {
  assert.deepEqual(Object.keys(tasks.STATUSES), ['open', 'in_progress', 'done']);
  for (const k of ['review', 'answers', 'draft', 'manual']) assert.ok(tasks.LABELS[k], k);
  const a = tasks.fingerprint([{ level: 'todo', text: '5 Vorschläge' }]);
  assert.equal(a, tasks.fingerprint([{ level: 'todo', text: '5 Vorschläge' }]));
  assert.notEqual(a, tasks.fingerprint([{ level: 'todo', text: '7 Vorschläge' }]));
});

test('Admin-Menü: je Reiter offene Vorgänge, die Summe ist die Zahl im Hauptmenü', () => {
  const { commTabCounts } = require('../src/lib/adminnav');
  const tabs = commTabCounts({ mail: 1, inquiries: 2, reviews: 0, contact: 3, leads: 0, partner: 2 });
  assert.deepEqual(tabs, { '/admin/postfach': 1, '/admin/anfragen': 2, '/admin/bewertungen': 0, '/admin/kontakt': 3, '/admin/camp-anfragen': 0, '/admin/partneranfragen': 2 });
  assert.equal(Object.values(tabs).reduce((a, b) => a + b, 0), 8);
});

test('tasks: Portal je Karte aus Ranking, Objekt oder Site (generisch, ohne feste Domains)', () => {
  const ctx = {
    domains: [
      { domain: 'a.example', site_id: 'S1', ranking_id: null },
      { domain: 'gym.example', site_id: null, ranking_id: 'R-GYM' },
      { domain: 'b.example', site_id: 'S2', ranking_id: null },
    ],
    rankingSite: new Map([['R-TRI', 'S1'], ['R-GYM', 'S1'], ['R-B', 'S2'], ['R-X', 'S9']]),
    entityRankings: new Map([['E1', ['R-TRI', 'R-GYM']], ['E2', ['R-GYM']]]),
  };
  const r = (scope) => tasks.resolvePortals(scope, ctx);
  assert.deepEqual(r({ ranking_ids: ['R-TRI'] }), ['a.example'], 'Ranking ohne eigene Domain -> Domain seiner Site');
  assert.deepEqual(r({ ranking_ids: ['R-GYM'] }), ['gym.example'], 'eigene Domain des Rankings');
  assert.deepEqual(r({ ranking_ids: ['R-B'] }), ['b.example']);
  assert.deepEqual(r({ ranking_ids: ['R-X'] }), ['a.example'], 'unbekannte Site -> erste Domain');
  assert.deepEqual(r({ entity_ids: ['E1'] }), ['a.example', 'gym.example'], 'Objekt in zwei Rankings -> beide Portale, in Reihenfolge');
  assert.deepEqual(r({ entity_ids: ['E2', 'E1'] }), ['a.example', 'gym.example'], 'ohne Doppelte');
  assert.deepEqual(r({ entity_ids: ['E-ohne'] }), [], 'Objekt ohne Ranking -> übergreifend');
  assert.deepEqual(r({ site_id: 'S2' }), ['b.example']);
  assert.deepEqual(r({ site_id: 'S9' }), [], 'Site ohne Domain -> übergreifend');
  assert.deepEqual(r({ ranking_ids: ['R-GYM'], site_id: 'S2' }), ['gym.example'], 'Ranking geht vor Site');
  assert.deepEqual(r(undefined), []);
});

test('tasks: Nachprüfung der Camp-Anbieter geht mit neuem Stand im Folgejahr wieder auf', () => {
  const c = { id: 'x', site_id: 's', name: 'Camp GmbH', dated: true, since: '01.10.2025' };
  const card = tasks.campRecheckCard(c);
  assert.ok(tasks.LABELS[card.source]);
  assert.match(card.detail[0].text, /Angaben vom 01\.10\.2025/);
  assert.notEqual(tasks.fingerprint(card.detail), tasks.fingerprint(tasks.campRecheckCard({ ...c, since: '02.10.2026' }).detail));
  assert.match(tasks.campRecheckCard({ ...c, dated: false }).detail[0].text, /Kein Stand/);
});
