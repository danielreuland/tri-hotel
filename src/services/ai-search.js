// KI-Suche: Einstellungen, Daten des Rankings und der eine KI-Aufruf je Suche.
// Der Text des Besuchers geht an die KI und wird hier weder gespeichert noch protokolliert (auch nicht in Fehlermeldungen).
const db = require('../db');
const config = require('../config');
const llm = require('../lib/llm');
const lib = require('../lib/ai-search');
const featureLib = require('../lib/features');
const rankings = require('./rankings');
const features = require('./features');
const areas = require('./areas');

const SETTING_KEY = 'ai_search';
// on: öffentlich sichtbar; monthly_usd: eigenes KI-Budget (getrennt vom Monatsbudget der übrigen Aufgaben); per_day: Suchen je Besucher
const DEFAULTS = { on: false, monthly_usd: 5, per_day: 20, privacy_ok_at: null };
const LIMITS = { monthly_usd: [1, 200], per_day: [1, 200] };

const inRange = (v, [min, max]) => {
  const n = Number(String(v === undefined || v === null ? '' : v).trim().replace(',', '.'));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

// Gespeicherte Werte prüfen; Unbrauchbares fällt auf den Standard zurück, „an“ gilt nur mit Freigabe des Datenschutztexts
function resolveSettings(stored) {
  const s = stored && typeof stored === 'object' ? stored : {};
  return {
    on: s.on === true && Boolean(s.privacy_ok_at),
    monthly_usd: inRange(s.monthly_usd, LIMITS.monthly_usd) || DEFAULTS.monthly_usd,
    per_day: Math.floor(inRange(s.per_day, LIMITS.per_day) || DEFAULTS.per_day),
    privacy_ok_at: s.privacy_ok_at || null,
  };
}

async function settings() {
  try {
    const row = await db.one('SELECT value FROM app_settings WHERE key = $1', [SETTING_KEY]);
    return resolveSettings(row && row.value);
  } catch (err) {
    console.error('[ki-suche] Einstellungen nicht lesbar, Suche bleibt aus:', err.message);
    return { ...DEFAULTS };
  }
}

async function saveSettings(input, adminId) {
  const before = await settings();
  const usd = inRange(input.monthly_usd, LIMITS.monthly_usd);
  const perDay = inRange(input.per_day, LIMITS.per_day);
  if (usd === null) throw new Error(`Monatsbudget: Betrag zwischen ${LIMITS.monthly_usd[0]} und ${LIMITS.monthly_usd[1]} $ angeben.`);
  if (perDay === null || !Number.isInteger(perDay)) throw new Error(`Suchen je Besucher und Tag: ganze Zahl zwischen ${LIMITS.per_day[0]} und ${LIMITS.per_day[1]} angeben.`);
  if (input.on && !input.privacyOk && !before.on) throw new Error('Zum Einschalten bitte den Datenschutztext freigeben (Häkchen).');
  const after = { on: Boolean(input.on), monthly_usd: usd, per_day: perDay, privacy_ok_at: input.on ? (before.on ? before.privacy_ok_at : new Date().toISOString()) : before.privacy_ok_at };
  await db.query(
    `INSERT INTO app_settings (key, value, updated_by) VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`, [SETTING_KEY, JSON.stringify(after), adminId || null]);
  return { before, after };
}

// Verbrauch der KI-Suche im laufenden Monat
const spend = () => db.one(
  `SELECT COALESCE(SUM(cost_usd), 0)::float AS usd, COUNT(*)::int AS calls FROM llm_usage
    WHERE purpose = $1 AND created_at >= date_trunc('month', now())`, [llm.SEARCH_PURPOSE]);

// Objekte mit Score, Regionen und filterbare Leistungen eines Rankings
async function load(site, ranking) {
  const [{ ranked }, catalog, regionList] = await Promise.all([rankings.listLive(ranking), features.catalog(ranking.entity_type), site ? areas.regions(site.id) : []]);
  ranked.forEach((e, i) => { e.rank = i + 1; });
  const map = await features.forEntities(ranking.entity_type, ranked.map((e) => e.id));
  const filterable = catalog.filter((f) => f.filterable);
  return {
    ranked, now: new Date(),
    features: filterable,
    groups: featureLib.alternativeGroups(filterable),
    featureSets: new Map([...map].map(([id, list]) => [id, new Set(list.map((f) => f.code))])),
    regions: lib.regionOptions(regionList, ranked),
  };
}

const available = () => config.llm.provider === 'anthropic';

// Gründe für „gerade nicht möglich“: off (kein KI-Zugang), budget, failed
class SearchError extends Error {
  constructor(code, detail) { super(detail || code); this.code = code; }
}

function request(text, ranking, ctx, model) {
  return {
    model,
    max_tokens: 3000,
    system: lib.systemPrompt(ranking, ctx),
    output_config: { effort: 'low', format: { type: 'json_schema', schema: lib.schema(ctx) } },
    // Haiku kennt keinen serverseitigen Ersatz bei Ablehnung
    ...(/haiku/.test(model) ? {} : { fallbacks: 'default' }),
    messages: [{ role: 'user', content: `<suchwunsch>${text}</suchwunsch>` }],
  };
}

// Text -> Suchzustand. deps nur für Tests.
async function understand(rawText, ranking, ctx, { limitUsd, client = null, record = llm.record, getSpend = spend, model = llm.modelFor('search') } = {}) {
  const text = lib.cleanText(rawText);
  if (!client && !available()) throw new SearchError('off');
  if (limitUsd && (await getSpend()).usd >= limitUsd) throw new SearchError('budget');
  const body = request(text, ranking, ctx, model);
  let response;
  try {
    response = await (client || llm.anthropic()).messages.create(body, {
      timeout: 20000, maxRetries: 1, ...(body.fallbacks ? { headers: { 'anthropic-beta': 'server-side-fallback-2026-07-01' } } : {}),
    });
  } catch (err) {
    // Nur Art und Status: Fehlermeldungen der API können Teile der Anfrage enthalten
    throw new SearchError('failed', `${err.name || 'Fehler'}${err.status ? ` ${err.status}` : ''}`);
  }
  const usage = await record({ purpose: llm.SEARCH_PURPOSE, model: response.model, usage: response.usage });
  const block = (response.content || []).filter((b) => b.type === 'text').at(-1);
  if (response.stop_reason !== 'end_turn' || !block) throw new SearchError('failed', `stop_reason ${response.stop_reason}`);
  let raw;
  try { raw = JSON.parse(block.text); } catch { throw new SearchError('failed', 'Antwort ist kein JSON'); }
  return { state: lib.clean(raw, ctx), usage };
}

module.exports = { SETTING_KEY, DEFAULTS, LIMITS, resolveSettings, settings, saveSettings, spend, load, available, SearchError, understand };
