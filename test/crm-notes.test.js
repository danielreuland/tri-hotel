const test = require('node:test');
const assert = require('node:assert/strict');
const notes = require('../src/services/crm-notes');

const own = new Set(['tri-hotel.de']);
const site = { primary_domain: 'tri-hotel.de' };

test('CRM-Vermerke: welche Mails gemeldet werden', () => {
  const mail = { kind: 'mail', status: 'new', entity_id: 'e1', camp_provider_id: null, from_email: 'info@maspelegri.com' };
  assert.equal(notes.skipReason(mail, { own }), null);
  assert.equal(notes.skipReason({ ...mail, status: 'done' }, { own }), null, 'auch erledigte Mails');
  assert.equal(notes.skipReason({ ...mail, entity_id: null, camp_provider_id: 'c1' }, { own }), null);
  assert.equal(notes.skipReason({ ...mail, kind: 'auto_reply' }, { own }), 'auto_reply');
  assert.equal(notes.skipReason({ ...mail, status: 'ignored' }, { own }), 'ignored');
  assert.equal(notes.skipReason({ ...mail, entity_id: null }, { own }), 'unassigned');
  assert.equal(notes.skipReason({ ...mail, from_email: 'Daniel@tri-hotel.de' }, { own }), 'own');
  const bounce = { kind: 'bounce', status: 'done', entity_id: 'e1', from_email: 'mailer-daemon@kundenserver.de', recipient: 'alt@hotel.de' };
  assert.equal(notes.skipReason(bounce, { own }), null);
  assert.equal(notes.skipReason({ ...bounce, recipient: null }, { own }), 'unmatched', 'ohne unsere Originalmail');
  assert.equal(notes.skipReason({ ...bounce, entity_id: null }, { own }), 'unassigned');
});

test('CRM-Vermerke: Ereignisse ohne Betreff, Absender und Mailtext', () => {
  const m = {
    kind: 'mail', id: 'm1', entity_id: 'e1', entity_name: 'Mas Pelegri', inquiry_id: 'i1', received_at: new Date('2026-11-16T15:45:00Z'),
    from_email: 'ana@maspelegri.com', subject: 'Re: Ihre Anfrage', body_text: 'Hallo',
  };
  const ev = notes.buildMailEvent(m, site);
  assert.equal(ev.type, 'mail.received');
  assert.deepEqual(ev.data, { inquiryId: 'i1', receivedAt: '2026-11-16T15:45:00.000Z' });
  assert.equal(ev.occurredAt, '2026-11-16T15:45:00.000Z', 'echtes Datum (Altfälle)');
  assert.ok(!JSON.stringify(ev).includes('ana@'));
  const camp = notes.buildMailEvent({ ...m, entity_id: null, inquiry_id: null, camp_provider_id: 'c1', provider_name: 'Camp X' }, site);
  assert.deepEqual(camp.subject, { kind: 'camp_provider', id: 'c1', name: 'Camp X' });
  const b = notes.buildMailEvent({ ...m, kind: 'bounce', recipient: 'Alt@MasPelegri.com' }, site);
  assert.equal(b.type, 'mail.bounced');
  assert.deepEqual(b.data.emails, ['alt@maspelegri.com']);
  assert.equal(b.data.bouncedAt, '2026-11-16T15:45:00.000Z');
});
