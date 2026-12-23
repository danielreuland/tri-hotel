const test = require('node:test');
const assert = require('node:assert/strict');
const p = require('../src/lib/crm-pipelines');

const now = new Date('2026-12-23T10:00:00Z');
const E = (f) => p.entityStage({ live: true, hasEmail: true, ...f });
const C = (f) => p.campStage({ live: true, hasEmail: true, ...f }, { now });
const is = (r, stage, label) => assert.deepEqual([r.stage, r.step.label], [stage, label]);
const agreement = { model: 'Provision', review_on: '2027-12-01' };
const expired = { expires_at: '2026-11-19T09:00:00Z', bounced: false };

test('Pipeline Objekte: Qualifiziert mit passendem nächsten Schritt', () => {
  is(E({}), 'qualifiziert', 'Anfrage entwerfen');
  is(E({ hasEmail: false }), 'qualifiziert', 'Adresse suchen');
  is(E({ draft: true }), 'qualifiziert', 'Entwurf freigeben');
  is(E({ running: { expires_at: '2027-01-15' } }), 'qualifiziert', 'Antwort abwarten');
  is(E({ running: { expires_at: '2027-01-15' }, bounced: true }), 'qualifiziert', 'Adresse prüfen');
  is(E({ failed: true }), 'qualifiziert', 'Adresse prüfen');
  is(E({ mailNew: 1, mailReplied: true, running: { expires_at: '2027-01-15' } }), 'qualifiziert', 'Mail bearbeiten');
  is(E({ mailReplied: true }), 'qualifiziert', 'Angaben aus Mail eintragen');
  is(E({ pendingAnswers: 3, mailNew: 1, answered: true }), 'qualifiziert', 'Antworten übernehmen');
  assert.equal(p.entityStage({ live: false, agreement }), null, 'nicht veröffentlicht = keine Stufe');
});

test('Pipeline Objekte: Ohne Rückmeldung nur bei echtem Schweigen', () => {
  const r = E({ expired, expiredCount: 1 });
  is(r, 'ohne-rueckmeldung', 'Neu anfragen');
  assert.equal(r.step.due.toISOString().slice(0, 10), '2027-05-19', '6 Monate nach Ablauf');
  is(E({ expired, expiredCount: 2 }), 'ohne-rueckmeldung', 'Nichts zu tun');
  is(E({ expired: { ...expired, bounced: true }, bounced: true }), 'qualifiziert', 'Adresse prüfen');
  is(E({ expired: { ...expired, bounced: true } }), 'qualifiziert', 'Anfrage entwerfen');
  for (const f of [{ mailReplied: true }, { answered: true }, { running: { expires_at: '2027-01-15' } }, { draft: true }]) {
    assert.equal(E({ expired, expiredCount: 1, ...f }).stage, 'qualifiziert', JSON.stringify(f));
  }
});

test('Pipeline Objekte: Verifiziert, Bilder, Partner und Vorrang', () => {
  is(E({ confirmed: 1 }), 'verifiziert', 'Fotos anfragen');
  is(E({ confirmed: 1, photosPending: 2 }), 'verifiziert', 'Fotos freigeben');
  is(E({ confirmed: 1, running: { expires_at: '2027-01-15' }, runningPhotos: true }), 'verifiziert', 'Antwort abwarten');
  is(E({ confirmed: 1, expired, expiredCount: 1 }), 'verifiziert', 'Fotos anfragen');
  is(E({ confirmed: 5, photos: 2 }), 'bilder', 'Keine Werbung senden');
  is(E({ confirmed: 5, photos: 2, consent: true }), 'bilder', 'Kooperation ansprechen');
  const only = E({ photos: 1, pendingAnswers: 9 });
  is(only, 'bilder', 'Antworten übernehmen');
  assert.deepEqual(only.open, ['verifiziert'], 'übersprungene Stufe bleibt sichtbar offen');
  is(E({ confirmed: 5, photos: 2, optedOut: true }), 'abgemeldet', 'Nichts zu tun');
  is(E({ agreement }), 'partner', 'Vereinbarung betreuen');
  assert.equal(E({ agreement, optedOut: true }).stage, 'partner', 'Partner bleibt trotz Abmeldung Partner');
});

test('Kooperation bleibt gesperrt, bis die Werbemail freigegeben ist', () => {
  assert.equal(E({ photos: 1, confirmed: 1, consent: true }).step.blocked, true);
  assert.ok(!p.entityStage({ live: true, photos: 1, confirmed: 1, consent: true }, { marketingReleased: true }).step.blocked);
});

test('Pipeline Camp-Anbieter: alle Stufen', () => {
  is(C({}), 'gelistet', 'Angaben prüfen lassen');
  is(C({ hasEmail: false }), 'gelistet', 'Adresse suchen');
  is(C({ contactedOn: '2026-12-20', contactCount: 1 }), 'kontaktiert', 'Nachfassen');
  is(C({ contactedOn: '2026-11-23', contactCount: 1 }), 'ohne-rueckmeldung', 'Neu ansprechen');
  assert.equal(C({ contactedOn: '2026-11-24', contactCount: 1 }).stage, 'kontaktiert', '29 Tage sind noch keine 30');
  is(C({ contactedOn: '2026-11-01', contactCount: 1, repliedAt: '2026-11-05' }), 'kontaktiert', 'Antwort auswerten');
  is(C({ contactedOn: '2026-11-01', contactCount: 1, repliedAt: '2026-10-05' }), 'ohne-rueckmeldung', 'Neu ansprechen');
  is(C({ contactedOn: '2026-12-01', confirmedOn: '2026-12-05' }), 'verifiziert', 'Anfrageformular anbieten');
  is(C({ leadActive: true, leads: 1 }), 'testphase', 'Anfragen abwarten');
  is(C({ leadActive: true, leads: 3 }), 'testphase', 'Bilanz ziehen');
  is(C({ leadActive: true, agreement }), 'partner', 'Anfragen abrechnen');
  is(C({ optedOut: true, leadActive: true }), 'abgemeldet', 'Nichts zu tun');
  assert.equal(C({ optedOut: true, agreement }).stage, 'partner');
});

test('Jede berechnete Stufe ist in der Pipeline beschrieben', () => {
  for (const [source, d] of Object.entries(p.PIPELINES)) {
    assert.equal(new Set(d.stages.map((s) => s.key)).size, d.stages.length, source);
    for (const s of d.stages) for (const k of ['label', 'short', 'enter', 'leave', 'next']) assert.ok(s[k], `${source}/${s.key}/${k}`);
  }
  assert.equal(p.compute(null, {}), null, 'Betriebsart ohne Pipeline');
  assert.equal(p.addMonths('2026-08-31T00:00:00Z', 6).toISOString().slice(0, 10), '2027-02-28');
});
