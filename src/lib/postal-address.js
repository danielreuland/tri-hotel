// Postanschrift eines Betriebs: vollständig? plausibel? Nur Hinweise – die Entscheidung trifft der Mensch im CRM.
// Form der Postleitzahl je Land; ohne Eintrag wird sie nicht geprüft und darf fehlen
const FIVE = /^\d{5}$/;
const FOUR = /^\d{4}$/;
const POSTAL = {
  DE: FIVE, ES: FIVE, IT: FIVE, FR: FIVE, HR: FIVE, TR: FIVE, EE: FIVE, TH: FIVE, FI: FIVE, AT: FOUR, CH: FOUR, CY: FOUR, SI: FOUR, BE: FOUR, DK: FOUR, HU: FOUR,
  GR: /^\d{3} ?\d{2}$/, SK: /^\d{3} ?\d{2}$/, CZ: /^\d{3} ?\d{2}$/, PL: /^\d{2}-\d{3}$/, PT: /^\d{4}-\d{3}$/, NL: /^\d{4} ?[A-Z]{2}$/i,
};
const STATES = { missing: 'fehlt', incomplete: 'unvollständig', unchecked: 'ungeprüft', checked: 'geprüft' };

const norm = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// → { state, label, missing: ['Straße', …], hints: [Text, …] }
function check(c) {
  const country = String(c.country || '').trim().toUpperCase();
  const rule = POSTAL[country];
  const missing = [];
  if (!c.street) missing.push('Straße');
  if (!c.postal_code && rule) missing.push('Postleitzahl');
  if (!c.postal_city) missing.push('Ort');
  if (!country) missing.push('Land');
  const hints = [];
  if (c.postal_code && rule && !rule.test(c.postal_code.trim())) hints.push('Die Postleitzahl passt nicht zum Land.');
  if (c.street && c.postal_city && norm(c.street) === norm(c.postal_city)) hints.push('Straße und Ort sind gleich.');
  if (c.street && c.postal_code && c.street.includes(c.postal_code)) hints.push('Die Postleitzahl steht auch in der Straße.');
  // „s/n“ = ohne Hausnummer (Spanien)
  if (c.street && !/\d/.test(c.street) && !/\bs\s*\/\s*n\b/i.test(c.street)) hints.push('In der Straße fehlt die Hausnummer.');
  const empty = !c.street && !c.postal_code && !c.postal_city;
  const state = empty ? 'missing' : missing.length ? 'incomplete' : c.address_checked_at ? 'checked' : 'unchecked';
  return { state, label: STATES[state], missing: empty ? [] : missing, hints: c.address_checked_at ? [] : hints };
}

module.exports = { check, STATES, POSTAL };
