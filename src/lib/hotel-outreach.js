// Stopp für unaufgeforderte Mails an Betreiber (B-50): erste Anfrage und automatische Erinnerung.
// app_settings 'hotel_outreach' = {"first": true, "reminders": true}; ohne Eintrag (oder bei Fehlern) ist beides aus.
// Antworten auf Mails eines Betriebs und das Antwortformular schon versendeter Anfragen sind davon nicht betroffen.
const db = require('../db');

const SETTING_KEY = 'hotel_outreach';
const PAUSED_ERROR = 'Neue Anfragen per E-Mail sind angehalten, bis die rechtliche Prüfung abgeschlossen ist (B-50). Der Entwurf bleibt erhalten.';

async function status() {
  try {
    const row = await db.one('SELECT value FROM app_settings WHERE key = $1', [SETTING_KEY]);
    const v = (row && row.value) || {};
    return { first: v.first === true, reminders: v.reminders === true };
  } catch (err) {
    console.error('[hotel-outreach] Einstellung nicht lesbar, Versand bleibt aus:', err.message);
    return { first: false, reminders: false };
  }
}

async function assertFirst() {
  if (!(await status()).first) throw new Error(PAUSED_ERROR);
}

module.exports = { SETTING_KEY, PAUSED_ERROR, status, assertFirst };
