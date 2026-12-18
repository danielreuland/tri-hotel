// Belege für von Hand gepflegte Leistungen (entity_features, Admin „Leistungen“) – gleiche Regeln wie bei Faktenwerten
// (lib/evidence.js, Migration 108): Stufe 2 braucht Fundstelle, Vermerk oder ausdrücklich „Einschätzung der Redaktion“,
// Stufe 1 („vom Betreiber bestätigt“) nicht. Automatisch erkannte Leistungen (Stufe 4) bleiben, bis der Admin eine
// andere Stufe wählt. Abgelehnte Zeilen bleiben einen Seitenaufruf lang im Formular (Sitzung, wie lib/fact-draft.js).
const evidence = require('./evidence');
const { normalizeUrl } = require('./util');

const TRUST_SOURCE = { 1: 'hotel', 2: 'admin', 4: 'auto' };
const MAX_TEXT = 1000;

// Formularzeile einer Leistung → gespeicherte Form. old: vorhandene Zeile (für die Vorgabe der Stufe)
function parse(input, old) {
  const f = input || {};
  const t = Number(f.trust);
  // Stufe 4 nur behalten, nie neu vergeben
  const trust = t === 1 || t === 2 || (t === 4 && old && old.trust_level === 4) ? t : old && !f.trust ? old.trust_level : 2;
  const url = normalizeUrl(String(f.evidence_url || '').trim()) || null;
  const text = String(f.evidence_text || '').trim().slice(0, MAX_TEXT) || null;
  return {
    trust_level: trust,
    source: TRUST_SOURCE[trust] || 'admin',
    evidence_url: url,
    evidence_text: text,
    // „Einschätzung der Redaktion“ nur, solange es keinen Beleg gibt
    editorial_assessment: f.assessment === 'on' && !url && !text,
  };
}

// Was mit einer Leistung passiert: { action: 'insert' | 'update' | 'delete' | 'keep' | 'reject', row }
// wanted: Häkchen gesetzt; old: vorhandene Zeile oder null; input: Belegfelder aus dem Formular
function decide({ wanted, old, input }) {
  if (!wanted) return { action: old ? 'delete' : 'keep' };
  const row = parse(input, old);
  // gespeicherte Fundstellen der Auto-Prüfung sind nicht immer vereinheitlicht – gleich vergleichen, sonst gälte jede als geändert
  const changed = !old || old.trust_level !== row.trust_level || normalizeUrl(old.evidence_url) !== row.evidence_url
    || (old.evidence_text || null) !== row.evidence_text || Boolean(old.editorial_assessment) !== row.editorial_assessment;
  if (!changed) return { action: 'keep', row };
  // Neue Leistung, neue Stufe oder geänderter Beleg: Stufe 2 nur mit Beleg (wie Faktenwerte)
  if (evidence.missing({ trust: row.trust_level, url: row.evidence_url, text: row.evidence_text, assessment: row.editorial_assessment })) {
    return { action: 'reject', row };
  }
  return { action: old ? 'update' : 'insert', row };
}

// Beleg in Worten für den Admin
function label(row) {
  if (!row) return null;
  if (Number(row.trust_level) === 1) return row.evidence_text || row.evidence_url ? 'vom Betreiber bestätigt · Vermerk' : 'vom Betreiber bestätigt';
  if (Number(row.trust_level) === 4) return 'automatisch – nicht bestätigt';
  const k = evidence.kind(row);
  return { link: 'Fundstelle', note: 'Vermerk', assessment: 'Einschätzung der Redaktion', none: 'Beleg fehlt' }[k];
}

// Abgelehnte Eingaben für genau einen Seitenaufruf (nur für die Meldung, zu der sie gehören)
function draft(submissionId, rejected) {
  if (!rejected.length) return null;
  const rows = {};
  for (const r of rejected) {
    const f = r.input || {};
    rows[r.id] = { trust: Number(f.trust) || 2, evidence_url: String(f.evidence_url || '').slice(0, MAX_TEXT),
      evidence_text: String(f.evidence_text || '').slice(0, MAX_TEXT), assessment: f.assessment === 'on' };
  }
  return { sub: String(submissionId), rows };
}

function take(session, submissionId) {
  const d = session && session.featureDraft;
  if (!d) return null;
  delete session.featureDraft;
  return d.sub === String(submissionId) && d.rows ? d : null;
}

module.exports = { parse, decide, label, draft, take, TRUST_SOURCE };
