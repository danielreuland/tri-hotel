// CRM-Pipelines: Stufen, Regeln und nächster Schritt je Betrieb – reine Funktionen ohne Datenbank.
// Die Stufe wird nie gespeichert, sondern immer aus den vorhandenen Daten berechnet (Fakten-Lader: services/crm.js).
// Neutralität: Dieses Modul liest nur. Score, Reihenfolge und Faktenprüfung kennen weder Stufe noch Vereinbarung (test/crm.test.js).
const RETRY_MONTHS = 6;          // Ohne Rückmeldung: frühestens nach so vielen Monaten einmal neu ansprechen
const CAMP_FOLLOWUP_DAYS = 7;    // Camp-Anbieter: nachfassen nach dem ersten Kontakt
const CAMP_SILENT_DAYS = 30;     // Camp-Anbieter: danach „Ohne Rückmeldung“
const CAMP_TRIAL_LEADS = 3;      // Testphase: Bilanz nach so vielen weitergeleiteten Anfragen
const REVIEW_MONTHS = 12;        // Vereinbarung: Wiedervorlage

const PIPELINES = {
  entity: {
    intro: 'Ansicht aller veröffentlichten Betriebe nach ihrem Pipeline-Status. Ein Klick auf den Namen öffnet den Betrieb. Der Status ergibt sich aus den Daten; nur Vereinbarungen und Abmeldungen trägst du selbst ein.',
    stages: [
      { key: 'qualifiziert', label: 'Qualifiziert', short: 'noch nichts bestätigt', enter: 'Der Betrieb ist live, hat aber noch keine Angabe bestätigt.', leave: 'Du übernimmst die erste bestätigte Angabe, oder die Anfrage läuft ohne Reaktion ab.', next: 'Hängt von der Lage ab, siehe Auswahl unten.' },
      { key: 'verifiziert', label: 'Verifiziert', short: 'Angaben bestätigt', enter: 'Mindestens eine Angabe ist vom Betrieb bestätigt und von dir übernommen.', leave: 'Du gibst das erste Foto des Betriebs frei.', next: 'Fotos anfragen.' },
      { key: 'bilder', label: 'Bilder', short: 'Foto freigegeben', enter: 'Mindestens ein freigegebenes Foto des Betriebs mit gültiger Erlaubnis.', leave: 'Du trägst eine Vereinbarung ein. Läuft die letzte Fotoerlaubnis ab, geht es zurück.', next: 'Kooperation ansprechen, sofern der Betrieb zugestimmt hat.' },
      { key: 'partner', label: 'Partner', short: 'Vereinbarung besteht', enter: 'Eine Vereinbarung mit Datum und Nachweis ist eingetragen. Buchungslinks und bloßes Interesse zählen nicht.', leave: 'Die Vereinbarung endet.', next: `Vereinbarung betreuen, Wiedervorlage nach ${REVIEW_MONTHS} Monaten.` },
      { key: 'ohne-rueckmeldung', side: true, label: 'Ohne Rückmeldung', short: 'Anfrage abgelaufen', enter: 'Die Anfrage ist abgelaufen, ohne Antwort per Formular oder Mail. Unzustellbare Anfragen zählen nicht.', leave: 'Der Betrieb meldet sich doch noch oder wird neu angefragt.', next: `${RETRY_MONTHS} Monate nach Ablauf einmal neu anfragen.` },
      { key: 'abgemeldet', side: true, label: 'Abgemeldet', short: 'keine E-Mails', enter: 'Abmeldelink genutzt oder Abmeldung von dir eingetragen. Partner bleiben Partner, mit sichtbarer Sperre.', leave: 'Der Betrieb bittet selbst wieder um Kontakt.', next: 'Keiner. Das Profil bleibt online.' },
    ],
    models: ['Provision bei Direktbuchung', 'Vergütung je Anfrage', 'Gekennzeichnete Anzeige'],
  },
  camp_provider: {
    intro: 'Eigene Stufen für diese Betriebsart: Hier zählt nicht das Foto, sondern ob Camp-Anfragen weitergeleitet werden.',
    stages: [
      { key: 'gelistet', label: 'Gelistet', short: 'Profil ist aktiv', enter: 'Das Profil ist aktiv, bisher ist kein Kontakt eingetragen.', leave: 'Du schreibst oder rufst den Anbieter zum ersten Mal an und trägst das ein.', next: 'Angaben prüfen lassen oder Adresse suchen.' },
      { key: 'kontaktiert', label: 'Kontaktiert', short: 'Antwort steht aus', enter: 'Der erste Kontakt ist eingetragen, das Profil ist noch nicht bestätigt.', leave: `Bestätigung des Anbieters oder ${CAMP_SILENT_DAYS} Tage ohne Reaktion.`, next: `Nach ${CAMP_FOLLOWUP_DAYS} Tagen nachfassen.` },
      { key: 'verifiziert', label: 'Verifiziert', short: 'Profil bestätigt', enter: 'Der Anbieter hat sein Profil bestätigt oder korrigiert.', leave: 'Das Anfrageformular wird aktiviert.', next: 'Anfrageformular anbieten.' },
      { key: 'testphase', label: 'Testphase', short: 'Formular aktiv', enter: 'Das Anfrageformular ist aktiv, eine Vergütung ist noch nicht vereinbart.', leave: 'Eine Vergütung ist vereinbart.', next: `Nach ${CAMP_TRIAL_LEADS} weitergeleiteten Anfragen Bilanz ziehen und Vergütung besprechen.` },
      { key: 'partner', label: 'Partner', short: 'Vergütung vereinbart', enter: 'Vergütung je Anfrage oder Provision, mit Datum und Nachweis.', leave: 'Die Vereinbarung endet.', next: `Anfragen abrechnen, Wiedervorlage nach ${REVIEW_MONTHS} Monaten.` },
      { key: 'ohne-rueckmeldung', side: true, label: 'Ohne Rückmeldung', short: `${CAMP_SILENT_DAYS} Tage still`, enter: `${CAMP_SILENT_DAYS} Tage nach dem letzten eingetragenen Kontakt keine Antwort.`, leave: 'Der Anbieter meldet sich doch noch.', next: `Nach ${RETRY_MONTHS} Monaten einmal neu ansprechen.` },
      { key: 'abgemeldet', side: true, label: 'Abgemeldet', short: 'keine E-Mails', enter: 'Der Anbieter möchte keine E-Mails mehr.', leave: 'Er bittet selbst wieder um Kontakt.', next: 'Keiner. Das Profil bleibt gelistet.' },
    ],
    models: ['Vergütung je Anfrage', 'Provision je Buchung'],
  },
};

const DAY = 86400000;
const toDate = (d) => (d ? new Date(d) : null);
const addDays = (d, n) => new Date(new Date(d).getTime() + n * DAY);
// Monate addieren, am Monatsende abschneiden (31.08. + 6 Monate = 28./29.02.)
function addMonths(d, n) {
  const x = new Date(d);
  const day = x.getUTCDate();
  x.setUTCDate(1);
  x.setUTCMonth(x.getUTCMonth() + n);
  x.setUTCDate(Math.min(day, new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate()));
  return x;
}

// Schritt: label = nächster Schritt, why = Lage, due = Datum oder null, wait = nichts zu tun (nur warten), area = wohin der Knopf führt
const step = (label, why, extra = {}) => ({ label, why, due: null, wait: false, area: null, ...extra });

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const reviewStep = (f, what) => step(what, `${f.agreement.model}, Wiedervorlage fällig am`, { due: toDate(f.agreement.review_on), area: 'vereinbarung' });
const OFF = step('Nichts zu tun', 'E-Mail gesperrt', { wait: true });

// f: { live, optedOut, agreement, confirmed, photos, photosPending, pendingAnswers, mailNew, mailReplied, bounced, hasEmail, consent,
//      running: { expires_at }, runningPhotos, draft, answered, failed, expired: { expires_at }, expiredCount }
function entityStage(f, { marketingReleased = false } = {}) {
  if (!f.live) return null;
  const answers = f.pendingAnswers ? step('Antworten übernehmen', `${count(f.pendingAnswers, 'Angabe wartet', 'Angaben warten')} auf deine Prüfung`, { area: 'anfragen' }) : null;
  const mail = f.mailNew ? step('Mail bearbeiten', 'neue Mail im Postfach', { area: 'postfach' }) : null;
  // Partner geht vor Abmeldung: Die Vereinbarung besteht weiter, die Sperre bleibt sichtbar
  if (f.agreement) return { stage: 'partner', step: answers || mail || reviewStep(f, 'Vereinbarung betreuen') };
  if (f.optedOut) return { stage: 'abgemeldet', step: OFF };
  if (f.photos) {
    let s = answers || mail;
    if (!s && f.consent) {
      s = marketingReleased
        ? step('Kooperation ansprechen', 'Einwilligung liegt vor', { area: 'kontakt' })
        : step('Kooperation ansprechen', 'Einwilligung liegt vor, die erste Werbemail wartet auf die Rechtsprüfung', { blocked: true });
    }
    return { stage: 'bilder', open: f.confirmed ? [] : ['verifiziert'], step: s || step('Keine Werbung senden', 'keine Einwilligung zu Kooperationen', { wait: true }) };
  }
  if (f.confirmed) {
    let s = answers || mail;
    if (!s && f.photosPending) s = step('Fotos freigeben', `${count(f.photosPending, 'Foto wartet', 'Fotos warten')} auf Freigabe`, { area: 'bilder' });
    if (!s && f.running && f.runningPhotos) s = step('Antwort abwarten', 'Fotos sind angefragt', { due: toDate(f.running.expires_at), wait: true });
    if (!s && !f.hasEmail) s = step('Adresse suchen', 'keine Kontaktadresse', { area: 'stammdaten' });
    if (!s && f.bounced) s = step('Adresse prüfen', 'letzte Mail unzustellbar', { area: 'stammdaten' });
    return { stage: 'verifiziert', step: s || step('Fotos anfragen', 'noch keine Fotos', { area: 'anfragen' }) };
  }
  if (answers || mail) return { stage: 'qualifiziert', step: answers || mail };
  const silent = f.expired && !f.running && !f.draft && !f.answered && !f.mailReplied && !f.expired.bounced;
  if (silent) {
    return {
      stage: 'ohne-rueckmeldung',
      step: f.expiredCount > 1
        ? step('Nichts zu tun', 'zweimal ohne Antwort angefragt', { wait: true })
        : step('Neu anfragen', 'Anfrage ohne Antwort abgelaufen', { due: addMonths(f.expired.expires_at, RETRY_MONTHS), area: 'anfragen' }),
    };
  }
  let s;
  if (!f.hasEmail) s = step('Adresse suchen', 'keine Kontaktadresse', { area: 'stammdaten' });
  else if (f.bounced) s = step('Adresse prüfen', 'letzte Mail unzustellbar', { area: 'stammdaten' });
  else if (f.running) s = step('Antwort abwarten', 'Anfrage läuft', { due: toDate(f.running.expires_at), wait: true });
  else if (f.mailReplied) s = step('Angaben aus Mail eintragen', 'per Mail geantwortet, noch keine bestätigte Angabe', { area: 'fakten' });
  else if (f.failed) s = step('Adresse prüfen', 'Versand fehlgeschlagen', { area: 'stammdaten' });
  else if (f.draft) s = step('Entwurf freigeben', 'Entwurf liegt vor', { area: 'anfragen' });
  else s = step('Anfrage entwerfen', f.answered ? 'Antwort ohne bestätigte Angabe' : f.expired ? 'Adresse nach unzustellbarer Mail geändert' : 'noch keine Anfrage', { area: 'anfragen' });
  return { stage: 'qualifiziert', step: s };
}

// f: { live, optedOut, agreement, leadActive, leads, contactedOn, contactCount, confirmedOn, mailNew, repliedAt, hasEmail }
function campStage(f, { now = new Date() } = {}) {
  if (!f.live) return null;
  const mail = f.mailNew ? step('Mail bearbeiten', 'neue Mail im Postfach', { area: 'postfach' }) : null;
  if (f.agreement) return { stage: 'partner', step: mail || reviewStep(f, 'Anfragen abrechnen') };
  if (f.optedOut) return { stage: 'abgemeldet', step: OFF };
  if (f.leadActive) {
    const n = f.leads || 0;
    const s = n >= CAMP_TRIAL_LEADS
      ? step('Bilanz ziehen', `${n} Anfragen weitergeleitet`, { area: 'vereinbarung' })
      : step('Anfragen abwarten', `${n} von ${CAMP_TRIAL_LEADS} Anfragen weitergeleitet`, { wait: true });
    return { stage: 'testphase', open: f.confirmedOn ? [] : ['verifiziert'], step: mail || s };
  }
  if (f.confirmedOn) return { stage: 'verifiziert', step: mail || step('Anfrageformular anbieten', 'Profil bestätigt', { area: 'profil' }) };
  if (f.contactedOn) {
    const replied = f.repliedAt && new Date(f.repliedAt) >= new Date(f.contactedOn);
    if (mail) return { stage: 'kontaktiert', step: mail };
    if (replied) return { stage: 'kontaktiert', step: step('Antwort auswerten', 'per Mail geantwortet, Profil noch nicht bestätigt', { area: 'bestaetigt' }) };
    if (now >= addDays(f.contactedOn, CAMP_SILENT_DAYS)) {
      return {
        stage: 'ohne-rueckmeldung',
        step: f.contactCount > 2
          ? step('Nichts zu tun', 'mehrfach ohne Antwort angesprochen', { wait: true })
          : step('Neu ansprechen', 'keine Antwort', { due: addMonths(addDays(f.contactedOn, CAMP_SILENT_DAYS), RETRY_MONTHS), area: 'kontaktiert' }),
      };
    }
    return { stage: 'kontaktiert', step: step('Nachfassen', 'Antwort steht aus', { due: addDays(f.contactedOn, CAMP_FOLLOWUP_DAYS), area: 'kontaktiert' }) };
  }
  if (mail) return { stage: 'gelistet', step: mail };
  return { stage: 'gelistet', step: f.hasEmail ? step('Angaben prüfen lassen', 'Adresse vorhanden', { area: 'kontaktiert' }) : step('Adresse suchen', 'keine Kontaktadresse', { area: 'profil' }) };
}

const stageOf = (source, key) => (PIPELINES[source] ? PIPELINES[source].stages.find((s) => s.key === key) || null : null);
const compute = (source, facts, opts) => (source === 'entity' ? entityStage(facts, opts) : source === 'camp_provider' ? campStage(facts, opts) : null);

module.exports = { PIPELINES, entityStage, campStage, compute, stageOf, addMonths, addDays, RETRY_MONTHS, REVIEW_MONTHS, CAMP_SILENT_DAYS, CAMP_TRIAL_LEADS };
