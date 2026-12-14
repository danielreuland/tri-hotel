// Zählung von Partnerklicks im Browser (public/js/site.js): Direktlinks (CHECK24, Expedia …) gehen ohne Zwischenadresse
// zum Anbieter – gezählt wird nur über die Meldung an data-count. Fehlt sie, sieht der Anbieter den Klick, unser Admin nicht.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'site.js'), 'utf8');
const COUNT = '/go/hotel-a/check24/klick?src=hotelseite';

// Minimaler Browser: keine Elemente auf der Seite, nur die Listener am document werden gesammelt
function load({ keepalive = true, beacon = true, beaconResult = true, brokenPage = false } = {}) {
  const listeners = {};
  const sent = [];
  const document = {
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    querySelectorAll: () => { if (brokenPage) throw new Error('kaputt'); return []; },
    querySelector: () => null,
    getElementById: () => null,
  };
  class Request {}
  if (keepalive) Object.defineProperty(Request.prototype, 'keepalive', { get: () => false });
  const ctx = {
    document, Request,
    navigator: beacon ? { sendBeacon: (url) => { sent.push({ via: 'beacon', url }); return beaconResult; } } : {},
    fetch: (url, opts) => { sent.push({ via: 'fetch', url, opts }); return Promise.resolve(); },
    location: { pathname: '/hotel/hotel-a', hash: '' },
    requestAnimationFrame: () => {},
  };
  ctx.window = ctx;
  ctx.window.addEventListener = () => {};
  vm.createContext(ctx);
  try { vm.runInContext(SRC, ctx); } catch (err) { if (!brokenPage) throw err; }
  const fire = (type, { button = 0, link = true } = {}) => {
    const a = { getAttribute: (n) => (n === 'data-count' ? COUNT : null) };
    const target = { closest: (sel) => (link && sel === 'a[data-count]' ? a : null) };
    for (const fn of listeners[type] || []) fn({ type, button, target });
  };
  return { fire, sent, listeners };
}

test('Klick auf einen Partner-Direktlink meldet den Zählpfad (POST, gleiche Herkunft, keepalive)', () => {
  const { fire, sent } = load();
  fire('click');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].via, 'fetch');
  assert.equal(sent[0].url, COUNT);
  assert.deepEqual({ ...sent[0].opts }, { method: 'POST', keepalive: true, credentials: 'same-origin' });
});

test('Mittelklick (neuer Tab, nur auxclick) zählt ebenfalls; rechte Maustaste nicht', () => {
  const { fire, sent } = load();
  fire('auxclick', { button: 1 });
  assert.equal(sent.length, 1, 'Mittelklick öffnet den Partnerlink – muss gezählt werden');
  fire('auxclick', { button: 2 });
  assert.equal(sent.length, 1, 'Kontextmenü öffnet nichts – keine Meldung');
});

test('Klick außerhalb eines Zähllinks meldet nichts', () => {
  const { fire, sent } = load();
  fire('click', { link: false });
  assert.equal(sent.length, 0);
});

test('Ohne keepalive: sendBeacon; lehnt der Browser ab oder fehlt er, dann fetch', () => {
  let r = load({ keepalive: false });
  r.fire('click');
  assert.deepEqual([...r.sent.map((s) => s.via)], ['beacon']);
  r = load({ keepalive: false, beaconResult: false });
  r.fire('click');
  assert.deepEqual([...r.sent.map((s) => s.via)], ['beacon', 'fetch'], 'abgelehnter Beacon -> fetch');
  r = load({ keepalive: false, beacon: false });
  r.fire('click');
  assert.deepEqual([...r.sent.map((s) => s.via)], ['fetch'], 'ohne sendBeacon -> fetch');
});

test('Zählung ist eingerichtet, bevor anderer Seitencode scheitern kann', () => {
  const { fire, sent, listeners } = load({ brokenPage: true });
  assert.ok((listeners.click || []).length >= 1, 'Listener steht vor dem ersten querySelectorAll');
  fire('click');
  assert.equal(sent.length, 1);
});
