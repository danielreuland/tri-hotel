// Seitenaufrufe aus Plausible (Stats API v1) für das Admin-Dashboard. Ohne PLAUSIBLE_API_KEY oder bei Fehlern: null.
// Ergebnisse werden 10 Minuten je Site zwischengespeichert, damit das Dashboard Plausible nicht bei jedem Aufruf fragt.
const config = require('../config');

const CACHE_MS = 10 * 60 * 1000;
const cache = new Map();

function apiBase() {
  if (config.plausibleApiUrl) return config.plausibleApiUrl.replace(/\/+$/, '');
  return config.plausibleSrc ? new URL(config.plausibleSrc).origin : null;
}

async function get(path, params) {
  const url = `${apiBase()}/api/v1/stats/${path}?${new URLSearchParams(params)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${config.plausibleApiKey}` }, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`Plausible ${path}: HTTP ${res.status}`);
  return (await res.json()).results;
}

// { week, month, days: [{ date, visitors, pageviews }], pages: [{ page, pageviews }], sources: [{ source, visitors }] }
async function overview(domain) {
  if (!config.plausibleApiKey || !apiBase() || !domain) return null;
  const hit = cache.get(domain);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  try {
    const site = { site_id: domain };
    const [week, month, days, pages, sources] = await Promise.all([
      get('aggregate', { ...site, period: '7d', metrics: 'visitors,visits,pageviews' }),
      get('aggregate', { ...site, period: '30d', metrics: 'visitors,visits,pageviews' }),
      get('timeseries', { ...site, period: '30d', metrics: 'visitors,pageviews' }),
      get('breakdown', { ...site, period: '7d', property: 'event:page', metrics: 'pageviews', limit: 6 }),
      get('breakdown', { ...site, period: '7d', property: 'visit:source', metrics: 'visitors', limit: 6 }),
    ]);
    const flat = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v && typeof v === 'object' ? v.value : v]));
    const data = { week: flat(week), month: flat(month), days, pages, sources };
    cache.set(domain, { at: Date.now(), data });
    return data;
  } catch (err) {
    console.error('[analytics]', err.message);
    return { error: true };
  }
}

// Summe einer Kennzahl im Zeitraum (YYYY-MM-DD bis YYYY-MM-DD, je einschließlich), gesamt und je Gruppe (Plausible-Filter).
// Ergebnis: { total, groups: { name: n } }, null (nicht eingerichtet) oder { error: true }
async function aggregateGroups(metric, domain, from, to, groups = {}, { total = true } = {}) {
  if (!config.plausibleApiKey || !apiBase() || !domain) return null;
  const key = `${metric}:${domain}:${from}:${to}:${total}:${JSON.stringify(groups)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  try {
    const base = { site_id: domain, period: 'custom', date: `${from},${to}`, metrics: metric };
    const entries = Object.entries(groups);
    const [all, ...parts] = await Promise.all([total ? get('aggregate', base) : null, ...entries.map(([, filters]) => get('aggregate', { ...base, filters }))]);
    const val = (r) => Number(r[metric] && typeof r[metric] === 'object' ? r[metric].value : r[metric]) || 0;
    const data = { total: all ? val(all) : null, groups: Object.fromEntries(entries.map(([k], i) => [k, val(parts[i])])) };
    cache.set(key, { at: Date.now(), data });
    return data;
  } catch (err) {
    console.error('[analytics]', err.message);
    return { error: true };
  }
}

// Seitenaufrufe gesamt und je Seitengruppe. groups: { name: 'event:page==/hotel/**' }; opts.total = false: ohne Gesamtzahl
const pageviews = (domain, from, to, groups = {}, opts = {}) => aggregateGroups('pageviews', domain, from, to, groups, opts);

// Anzahl ausgelöster Ziele (Custom Events) je Gruppe, ohne Gesamtzahl. groups: { name: 'event:goal==Hotelvergleich' }
const events = (domain, from, to, groups = {}) => aggregateGroups('events', domain, from, to, groups, { total: false });

// Besucher und Seitenaufrufe einer einzelnen Seite (Pfad) im Zeitraum, für die interne API (Lead-Argumente im CRM).
// Eigener, längerer Cache (Standard 6 h), damit der Hub Plausible nicht bei jedem Aufruf belastet.
// Ergebnis: { pageviews, visitors }, null (nicht eingerichtet) oder { error: true }
async function pageStats(domain, path, from, to, { cacheMs = 6 * 60 * 60 * 1000 } = {}) {
  if (!config.plausibleApiKey || !apiBase() || !domain || !path) return null;
  const key = `page:${domain}:${path}:${from}:${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < cacheMs) return hit.data;
  try {
    const r = await get('aggregate', { site_id: domain, period: 'custom', date: `${from},${to}`, metrics: 'visitors,pageviews', filters: `event:page==${path}` });
    const val = (v) => Number(v && typeof v === 'object' ? v.value : v) || 0;
    const data = { pageviews: val(r.pageviews), visitors: val(r.visitors) };
    // Schlüssel wechseln täglich (Zeitraum) – alte Einträge gelegentlich entfernen
    if (cache.size > 1000) for (const [k, v] of cache) if (Date.now() - v.at > cacheMs) cache.delete(k);
    cache.set(key, { at: Date.now(), data });
    return data;
  } catch (err) {
    console.error('[analytics]', err.message);
    return { error: true };
  }
}

// Unique Visitors, Besuche und Seitenaufrufe eines Tages (YYYY-MM-DD). Ergebnis: { visitors, visits, pageviews }, null oder { error: true }
const dayStats = (domain, day) => rangeStats(domain, day, day);

// Dasselbe für einen Zeitraum (je einschließlich)
async function rangeStats(domain, from, to) {
  if (!config.plausibleApiKey || !apiBase() || !domain) return null;
  const key = `range:${domain}:${from}:${to}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  try {
    const r = await get('aggregate', { site_id: domain, period: 'custom', date: `${from},${to}`, metrics: 'visitors,visits,pageviews' });
    const val = (v) => Number(v && typeof v === 'object' ? v.value : v) || 0;
    const data = { visitors: val(r.visitors), visits: val(r.visits), pageviews: val(r.pageviews) };
    cache.set(key, { at: Date.now(), data });
    return data;
  } catch (err) {
    console.error('[analytics]', err.message);
    return { error: true };
  }
}

module.exports = { overview, pageviews, events, pageStats, dayStats, rangeStats };
