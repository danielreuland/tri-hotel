const test = require('node:test');
const assert = require('node:assert/strict');
const geo = require('../src/services/geo');

// Antworten je Aufruf: Zahl = Status mit JSON, 'html' = Status 200 mit HTML-Fehlerseite (wie die Spiegel-Server bei Überlast)
const fake = (answers) => {
  const urls = [];
  const f = async (url) => {
    urls.push(new URL(url).hostname);
    const a = answers[Math.min(urls.length - 1, answers.length - 1)];
    if (a === 'html') return { ok: true, status: 200, text: async () => '<?xml version="1.0"?><html><body><p>The server is probably too busy.</p></body></html>' };
    return { ok: a === 200, status: a, text: async () => JSON.stringify({ elements: [{ id: 1 }] }) };
  };
  f.urls = urls;
  return f;
};
const opts = (f) => ({ fetchImpl: f, wait: async () => {} });

test('Overpass: HTML-Fehlerseite mit Status 200 führt zum nächsten Server statt zum Abbruch', async () => {
  const f = fake([429, 'html', 200]);
  assert.deepEqual(await geo.overpass('[out:json];node(1);out;', opts(f)), { elements: [{ id: 1 }] });
  assert.equal(f.urls.length, 3);
  assert.equal(new Set(f.urls).size, 3, 'drei verschiedene Server');
});

test('Overpass: nur HTML-Antworten → verständlicher Fehler nach allen Versuchen', async () => {
  const f = fake(['html']);
  await assert.rejects(() => geo.overpass('[out:json];node(1);out;', opts(f)), /Overpass ohne JSON \([^)]+\): The server is probably too busy/);
  assert.equal(f.urls.length, 6);
});

test('Overpass: 400 (fehlerhafte Abfrage) wird nicht wiederholt', async () => {
  const f = fake([400]);
  await assert.rejects(() => geo.overpass('kaputt', opts(f)), /Overpass 400/);
  assert.equal(f.urls.length, 1);
});
