// Partnerlinks (Affiliate) je Objekt: Programme, Links, Weiterleitung mit Klickzählung.
// Grundsatz: Partnerlinks beeinflussen weder Score noch Reihenfolge der Objekte; Anbieter erscheinen in der vom Admin
// festgelegten Reihenfolge (sort_order), immer als Anzeige gekennzeichnet, wenn Provision möglich ist.
// Objekte ohne eigenen Link bekommen bei Programmen mit auto_search die Suchseite des Anbieters (Name + Ort).
const db = require('../db');

const KINDS = { booking: 'Preise / Buchung', reviews: 'Bewertungen' };

// Nur eine Nummer eingetragen (z. B. Expedia-Hotel-ID 793891)? Dann Adresse aus der Vorlage des Programms (id_url mit {id}).
// Steht vor {id} ein fester Präfix im Parameter (trivago: ?search=100-{id}), darf die Nummer auch mit Präfix kommen (100-179546).
function fromId(program, raw) {
  let v = String(raw || '').trim();
  const pre = program.id_url && idParam(program.id_url);
  if (pre && pre.prefix && v.startsWith(pre.prefix) && /^\d{3,12}$/.test(v.slice(pre.prefix.length))) v = v.slice(pre.prefix.length);
  return program.id_url && /^\d{3,12}$/.test(v) ? program.id_url.replace(/\{id\}/g, v) : v;
}

// Nummer aus einer Adresse lesen, die nach der Vorlage des Programms gebaut ist – auch aus langen Adressen mit Hotelnamen
// (…/h1786689.Hotel-Information oder …/Playitas.h1786689.Hotel-Information → 1786689). Gesucht wird das letzte Pfadstück
// vor {id} und der Text danach (bei Expedia „h“ und „.Hotel-Information“). Steht {id} in einem Parameter
// (CHECK24: ?c24pp_hotel_id={id}), zählt der Parameter an beliebiger Stelle der Adresse – auch mit festem Präfix vor der Nummer
// (trivago: ?search=100-{id}) und mit weiteren Angaben nach einem Semikolon, auch kodiert (trivago: search=100-179546;dr-20261117-… bzw. %3Bdr-…).
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// id_params: weitere Parameternamen mit derselben Nummer, z. B. hotelId in Adressen von urlaub.check24.de
const paramRe = (name, prefix = '') => new RegExp(`[?&#]${escRe(name)}=${escRe(prefix)}(\\d{3,12})(?:[&#;%]|$)`);
function idParam(idUrl) {
  const m = /[?&]([\w.-]+)=([^?&#=]*)$/.exec(String(idUrl).split('{id}')[0]);
  return m ? { name: m[1], prefix: m[2] } : null;
}
function idOf(program, url) {
  if (!program || !program.id_url || !url || !program.id_url.includes('{id}')) return null;
  const u = String(url);
  const [before, after] = program.id_url.split('{id}');
  const param = idParam(program.id_url);
  let m;
  if (param) {
    m = paramRe(param.name, param.prefix).exec(u);
  } else {
    const lead = before.slice(before.lastIndexOf('/') + 1);
    const tail = (after || '').split(/[/?#]/)[0];
    m = new RegExp(`${escRe(lead)}(\\d{3,12})${escRe(tail)}(?:[/?#]|$)`).exec(u);
  }
  // weitere Parameter auch in kodierter Schreibweise (hotel.de: hotelTeaserKey%5B0%5D=251368 = hotelTeaserKey[0]=251368)
  let plain = u;
  try { plain = decodeURIComponent(u); } catch { /* ungültige Kodierung: nur Original prüfen */ }
  for (const name of program.id_params || []) m = m || paramRe(name).exec(u) || paramRe(name).exec(plain);
  return m ? m[1] : null;
}

// Programm mit id_from (z. B. Hotels.com ← Expedia): Adresse aus der Nummer im Link des anderen Programms
function derivedUrl(program, source, sourceUrl) {
  const id = idOf(source, sourceUrl);
  return id && program.id_url ? program.id_url.replace(/\{id\}/g, id) : null;
}

// Zieladresse zulässig? Nur https und – wenn das Programm Domains vorgibt – nur diese (inkl. Subdomains)
function allowedUrl(program, raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return null; }
  if (u.protocol !== 'https:') return null;
  const domains = program.domains || [];
  if (domains.length && !domains.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`))) return null;
  return u.toString();
}

// Parameter entfernen, die das Programm nicht in gespeicherten Links haben will (strip_params): fremde Partnerkennungen
// (Booking: aid, label, sid) und Reisedaten. '*' = ganze Abfrage und Anker außer den mit '!' genannten Parametern
// (Booking: '!ss' – der Suchbegriff einer Suchseite muss bleiben). Erwartet eine gültige Adresse (nach allowedUrl).
function cleanUrl(program, url) {
  const strip = (program && program.strip_params) || [];
  if (!url || !strip.length) return url;
  const u = new URL(url);
  if (strip.includes('*')) {
    const keep = strip.filter((k) => k.startsWith('!')).map((k) => k.slice(1));
    const kept = [...u.searchParams].filter(([k]) => keep.includes(k));
    u.search = ''; u.hash = '';
    for (const [k, v] of kept) u.searchParams.append(k, v);
    return u.toString();
  }
  for (const k of strip.filter((x) => !x.startsWith('!'))) u.searchParams.delete(k);
  return u.toString();
}

// Passt das Programm zum Objekt? Programme mit requires_attribute (z. B. FeWo-direkt → vacation_rental) nur für Objekte,
// bei denen dieses Merkmal gesetzt ist (attributes.<name>.value = true); alle anderen Programme passen immer.
function appliesTo(program, entity) {
  const key = program && program.requires_attribute;
  if (!key) return true;
  const a = (entity && entity.attributes) || {};
  return Boolean(a[key] && a[key].value === true);
}

// Verdient das Programm an Klicks? (Partnerkennung oder Netzwerk-Vorlage eingetragen)
const monetized = (program) => Boolean(program.link_template || Object.keys(program.link_params || {}).length);

// Ausgehende Adresse: Netzwerk-Vorlage ({url}, {url_enc}) oder Parameter anhängen (vorhandene bleiben)
// {slug} = Objekt-Slug, z. B. als Unterkennung (CJ: sid), damit im Netzwerk sichtbar ist, welches Objekt die Buchung brachte
// {sid} = Unterkennung für Links ohne Objekt (Ratgeber, Hinweiskasten: Seite und Slot, z. B. ratgeber-palma); ohne Angabe der Slug
function buildUrl(program, url, { slug = '', sid = null } = {}) {
  if (program.link_template) {
    return program.link_template.replace(/\{url_enc\}/g, encodeURIComponent(url)).replace(/\{url\}/g, url)
      .replace(/\{slug\}/g, encodeURIComponent(slug)).replace(/\{sid\}/g, encodeURIComponent(sid === null ? slug : sid));
  }
  const u = new URL(url);
  for (const [k, v] of Object.entries(program.link_params || {})) if (!u.searchParams.has(k)) u.searchParams.set(k, String(v));
  return u.toString();
}

// Reisedaten in der Zieladresse (KI-Suche): Regel je Programm (date_params), nur eingeschaltet (date_enabled) und nur bei
// Programmen mit Direktlink. trip: { checkin, checkout, nights, adults }. Kennung und Netzwerk-Hülle ändern sich nicht –
// buildUrl setzt nur die ergänzte Zieladresse ein. Ohne Reisedaten oder Regel: Adresse unverändert.
const takesDates = (program) => Boolean(program && program.date_enabled && program.direct_link && program.date_params);
function datedUrl(program, url, trip) {
  if (!trip || !takesDates(program)) return url;
  const u = new URL(url);
  const filled = program.date_params.replace(/\{(checkin|checkout|nights|adults)\}/g, (_, k) => String(trip[k]));
  for (const [k, v] of new URLSearchParams(filled)) u.searchParams.set(k, v);
  return u.toString();
}

async function programs({ activeOnly = false } = {}) {
  return db.many(`SELECT * FROM partner_programs ${activeOnly ? "WHERE status = 'active'" : ''} ORDER BY sort_order, lower(name)`);
}

// Suchseite des Anbieters für ein Objekt ({q} = Name + Ort); null, wenn das Programm keine hat
function searchUrl(program, entity) {
  if (!program.search_url || !/\{q\}/.test(program.search_url)) return null;
  const q = [entity.name, entity.city].filter(Boolean).join(' ');
  return program.search_url.replace(/\{q\}/g, encodeURIComponent(q));
}

// Angaben des Programms, die jede Link-Zeile mitführt (eigener, übernommener oder Such-Link)
const programFields = (p) => ({ code: p.code, name: p.name, label_booking: p.label_booking, label_reviews: p.label_reviews,
  link_params: p.link_params, link_template: p.link_template, sort_order: p.sort_order, direct_link: p.direct_link,
  trademark_notice: p.trademark_notice, logo_file: p.logo_file });

// Logo-Adresse (Datei aus dem Admin-Upload, Werbemittel des Programms) oder null
const logoUrl = (file) => (file && /^[a-z0-9-]+\.(svg|png|webp)$/.test(file) ? `/partner-logo/${file}` : null);

// Beschriftung neben Logo bzw. Name: „Preise prüfen bei Expedia“ → „Preise prüfen“ – auch wenn der Anzeigename länger ist
// („Pauschalreise mit Flug bei CHECK24“ bei „CHECK24 Pauschalreise“)
function shortLabel(label, name) {
  const l = String(label || '').trim();
  const m = /^(.+?)\s+(?:bei|auf|über)\s+(\S.*)$/i.exec(l);
  return m && String(name || '').toLowerCase().startsWith(m[2].toLowerCase()) ? m[1] : l;
}

// Links eines Objekts für die öffentliche Seite: nur aktive Programme, in Admin-Reihenfolge.
// Ohne eigenen Link: Suchseite bei Programmen mit auto_search (auto: true, id: null).
async function linksFor(entityOrId) {
  const entity = typeof entityOrId === 'object' ? entityOrId : await db.one('SELECT id, name, city FROM entities WHERE id = $1', [entityOrId]);
  if (!entity) return [];
  const rows = await db.many(
    `SELECT l.id, l.kind, l.url, p.code, p.name, p.label_booking, p.label_reviews, p.link_params, p.link_template, p.sort_order,
            p.direct_link, p.trademark_notice, p.logo_file
       FROM entity_links l JOIN partner_programs p ON p.id = l.program_id
      WHERE l.entity_id = $1 AND p.status = 'active'`, [entity.id]);
  // Nummer von einem anderen Programm übernehmen (id_from), wenn kein eigener Preis-Link eingetragen ist
  for (const p of await db.many(`SELECT * FROM partner_programs WHERE status = 'active' AND id_from IS NOT NULL AND id_url IS NOT NULL`)) {
    if (rows.some((r) => r.code === p.code && r.kind === 'booking')) continue;
    const src = await db.one(
      `SELECT l.url, s.id_url FROM entity_links l JOIN partner_programs s ON s.id = l.program_id
        WHERE l.entity_id = $1 AND s.code = $2 AND l.kind = 'booking'`, [entity.id, p.id_from]);
    const url = src && derivedUrl(p, src, src.url);
    if (url) rows.push({ id: null, kind: 'booking', url, ...programFields(p), derived: true });
  }
  for (const p of await db.many(`SELECT * FROM partner_programs WHERE status = 'active' AND auto_search IS NOT NULL`)) {
    if (rows.some((r) => r.code === p.code && r.kind === p.auto_search)) continue;
    const url = searchUrl(p, entity);
    if (url) rows.push({ id: null, kind: p.auto_search, url, ...programFields(p), auto: true });
  }
  rows.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de') || a.kind.localeCompare(b.kind));
  for (const r of rows) r.monetized = monetized(r);
  return rows;
}

// Links je Anbieter gruppieren (Hotelseite, Vergleich): href je Art – über /go oder direkt (direct_link, Zählung per Beacon)
// meta (z. B. { placement: 'hotelseite' }) hängt die Messparameter an /go/ und den Beacon (lib/partner-button.metaQuery)
function groupLinks(links, slug, meta = null) {
  const q = meta ? require('../lib/partner-button').metaQuery(meta) : '';
  const groups = [];
  for (const l of links) {
    let g = groups.find((x) => x.code === l.code);
    if (!g) {
      groups.push((g = { code: l.code, name: l.name, label_booking: l.label_booking, label_reviews: l.label_reviews, monetized: l.monetized,
        trademark_notice: l.trademark_notice || null, logo: logoUrl(l.logo_file), short_booking: shortLabel(l.label_booking, l.name),
        kinds: [], href: {}, count: {} }));
    }
    g.kinds.push(l.kind);
    const go = `/go/${slug}/${l.code}${l.kind === 'reviews' ? '/bewertungen' : ''}`;
    g.href[l.kind] = l.direct_link ? buildUrl(l, l.url, { slug }) : `${go}${q}`;
    // Gezählt wird der Klick per Beacon aus der Seite (Bots, die Links nur abrufen, lösen ihn nicht aus)
    g.count[l.kind] = `${go}/klick${q}`;
  }
  return groups;
}

// Partner-Button der Rangliste: je Objekt der beste Preis-Link – das aktive, monetarisierte Programm, das in der
// Admin-Reihenfolge (sort_order) am weitesten vorn steht und für das Objekt einen Link hat (eigener Link oder aus der
// Nummer eines anderen Programms abgeleitet, id_from). Suchseiten (auto_search) zählen nicht: kein Link zu genau diesem Objekt.
// Programme mit requires_attribute nur für passende Objekte. Eine Abfrage für die ganze Liste.
// Ergebnis: Map entityId -> { code, name, url, direct_link, link_template, link_params, derived }
// Neutralität: Das Ergebnis bestimmt nur, ob und wohin der Button zeigt – nie Score oder Reihenfolge.
function pickBest(progs, entities, linkRows) {
  const byEntity = new Map();
  for (const r of linkRows) {
    if (!byEntity.has(r.entity_id)) byEntity.set(r.entity_id, new Map());
    byEntity.get(r.entity_id).set(r.code, r.url);
  }
  const all = new Map(progs.map((p) => [p.code, p]));
  const candidates = progs.filter((p) => p.status === 'active' && monetized(p))
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'de'));
  const out = new Map();
  for (const e of entities) {
    const links = byEntity.get(e.id) || new Map();
    for (const p of candidates) {
      if (!appliesTo(p, e)) continue;
      let url = links.get(p.code) || null;
      let derived = false;
      if (!url && p.id_from && p.id_url && links.has(p.id_from)) {
        url = derivedUrl(p, all.get(p.id_from) || {}, links.get(p.id_from));
        derived = Boolean(url);
      }
      if (!url) continue;
      out.set(e.id, { code: p.code, name: p.name, url, direct_link: p.direct_link, link_template: p.link_template, link_params: p.link_params, derived,
        date_params: p.date_params, date_enabled: p.date_enabled });
      break;
    }
  }
  return out;
}

async function bestLinks(entities) {
  if (!entities.length) return new Map();
  const [progs, rows] = await Promise.all([
    db.many('SELECT * FROM partner_programs'),
    db.many(
      `SELECT l.entity_id, p.code, l.url FROM entity_links l JOIN partner_programs p ON p.id = l.program_id
        WHERE l.kind = 'booking' AND l.entity_id = ANY($1::uuid[])`, [entities.map((e) => e.id)]),
  ]);
  return pickBest(progs, entities, rows);
}

// Button-Ziel: Direktlink-Programme (Expedia, Hotels.com, CHECK24 – Bedingungen: keine eigene Weiterleitung) direkt zum
// Partner, sonst über /go/. Gezählt wird immer per Beacon an /go/…/klick mit den Messparametern.
// trip (KI-Suche): Reisedaten für Programme, die sie übernehmen dürfen
function buttonLink(best, slug, meta, trip = null) {
  const q = require('../lib/partner-button').metaQuery(meta);
  const go = `/go/${slug}/${best.code}`;
  return { href: best.direct_link ? buildUrl(best, datedUrl(best, best.url, trip), { slug }) : `${go}${q}`, count: `${go}/klick${q}`, program: best.name };
}

// Admin: Links eines Objekts speichern (leer = löschen). input: { [programId]: { booking, reviews, absent } }
// absent = „gibt es nicht“ (Objekt beim Anbieter nicht gelistet) – nur ohne Preis-Link; ein Link hebt den Vermerk auf.
async function saveLinks(entityId, input, adminId) {
  const progs = await programs();
  const errors = [];
  const changes = [];
  for (const p of progs) {
    for (const kind of Object.keys(KINDS)) {
      const raw = String(((input || {})[p.id] || {})[kind] || '').trim();
      const old = await db.one('SELECT * FROM entity_links WHERE entity_id = $1 AND program_id = $2 AND kind = $3', [entityId, p.id, kind]);
      if (!raw) {
        if (old) { await db.query('DELETE FROM entity_links WHERE id = $1', [old.id]); changes.push({ program: p.code, kind, old: old.url, new: null }); }
        continue;
      }
      // Adresse mit erkennbarer Hotel-Nummer auf die kurze Form der Vorlage bringen (ohne Reisedaten, die veralten)
      const id = idOf(p, raw);
      const url = cleanUrl(p, allowedUrl(p, fromId(p, id || raw)));
      if (!url) {
        errors.push(`${p.name} (${KINDS[kind]}): nur https-Adressen${p.domains.length ? ` von ${p.domains.join(', ')}` : ''}${p.id_url ? ' oder eine Adresse mit erkennbarer Hotel-Nummer' : ''}.`);
        continue;
      }
      if (old && old.url === url) continue;
      await db.query(
        `INSERT INTO entity_links (entity_id, program_id, kind, url, created_by) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (entity_id, program_id, kind) DO UPDATE SET url = EXCLUDED.url, updated_at = now()`,
        [entityId, p.id, kind, url, adminId]);
      changes.push({ program: p.code, kind, old: old ? old.url : null, new: url });
    }
    const hasBooking = Boolean(await db.one(`SELECT 1 FROM entity_links WHERE entity_id = $1 AND program_id = $2 AND kind = 'booking'`, [entityId, p.id]));
    const wantAbsent = !hasBooking && ((input || {})[p.id] || {}).absent === 'on';
    const wasAbsent = Boolean(await db.one('SELECT 1 FROM entity_link_absences WHERE entity_id = $1 AND program_id = $2', [entityId, p.id]));
    if (wantAbsent && !wasAbsent) {
      await db.query('INSERT INTO entity_link_absences (entity_id, program_id, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [entityId, p.id, adminId]);
      changes.push({ program: p.code, kind: 'absent', old: null, new: true });
    } else if (!wantAbsent && wasAbsent) {
      await db.query('DELETE FROM entity_link_absences WHERE entity_id = $1 AND program_id = $2', [entityId, p.id]);
      changes.push({ program: p.code, kind: 'absent', old: true, new: null });
    }
  }
  return { errors, changes };
}

// Weiterleitung: Link über Objekt-Slug, Programm-Code und Art finden; sonst Suchseite (auto_search)
async function resolve(entityType, slug, code, kind) {
  const link = await db.one(
    `SELECT l.*, p.link_params, p.link_template, p.status FROM entity_links l
       JOIN partner_programs p ON p.id = l.program_id JOIN entities e ON e.id = l.entity_id
      WHERE e.entity_type = $1 AND e.slug = $2 AND p.code = $3 AND l.kind = $4 AND p.status = 'active'`,
    [entityType, slug, code, kind]);
  if (link) return link;
  // Nummer aus dem Link eines anderen Programms (id_from)
  if (kind === 'booking') {
    const d = await db.one(
      `SELECT p.*, l.url AS source_url, s.id_url AS source_id_url FROM partner_programs p
         JOIN partner_programs s ON s.code = p.id_from
         JOIN entities e ON e.entity_type = $1 AND e.slug = $2
         JOIN entity_links l ON l.entity_id = e.id AND l.program_id = s.id AND l.kind = 'booking'
        WHERE p.code = $3 AND p.status = 'active' AND p.id_url IS NOT NULL`, [entityType, slug, code]);
    const url = d && derivedUrl(d, { id_url: d.source_id_url }, d.source_url);
    if (url) return { id: null, program_id: d.id, url, link_params: d.link_params, link_template: d.link_template, derived: true };
  }
  const p = await db.one(`SELECT * FROM partner_programs WHERE code = $1 AND status = 'active' AND auto_search = $2`, [code, kind]);
  const entity = p && await db.one('SELECT id, name, city FROM entities WHERE entity_type = $1 AND slug = $2', [entityType, slug]);
  const url = entity && searchUrl(p, entity);
  return url ? { id: null, program_id: p.id, url, link_params: p.link_params, link_template: p.link_template, auto: true } : null;
}

// Klicks nur als Anzahl je Tag (keine personenbezogenen Daten); Suchlinks je Programm
// Herkunftsseite eines Klicks: Parameter ?von=<domain> am Link (z. B. von fitnessracing-hotel.de), sonst Host des Referers,
// sonst „direkt“. Nur der Hostname wird gespeichert (ohne www), keine personenbezogenen Daten.
function hostOf(v) {
  const raw = String(v || '').trim().toLowerCase();
  if (!raw) return null;
  let h = raw;
  try { h = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(raw) ? raw : `https://${raw}`).hostname; } catch { return null; }
  h = h.replace(/^www\./, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) && h.length <= 60 ? h : null;
}

function clickSource({ von, referer } = {}) {
  return hostOf(von) || hostOf(referer) || 'direkt';
}

// Link von außen mit ?von=<domain>: Der Klick zählt nur, wenn der Browser als Herkunft genau diese Domain meldet (Referer).
// Ein Mensch, der auf der Seite klickt, sendet sie mit; Crawler und Bot-Netze rufen den Link ohne Herkunft ab.
function cameFrom({ von, referer } = {}) {
  const want = hostOf(von);
  return Boolean(want) && hostOf(referer) === want;
}

// Zählt dieser Aufruf als Klick eines Menschen? Bots und Vorschauen nicht, Aufrufe aus dem Admin nicht, und bei Browsern
// mit Fetch-Metadaten nur eine Navigation durch einen echten Klick (Sec-Fetch-User). Programme, die alle Links einer Seite
// in einer Sekunde abrufen (z. B. Sicherheits-Scanner aus Rechenzentren), geben sich als Browser aus, klicken aber nicht.
const BOT_UA = /bot|crawl|spider|preview|slurp|facebookexternalhit|headless|python|curl|wget|go-http|java\/|okhttp|scan/i;
function isCountableClick({ userAgent = '', method = 'GET', fetchMode = null, fetchUser = null, admin = false } = {}) {
  if (!userAgent || BOT_UA.test(userAgent) || admin) return false;
  if (method === 'GET' && fetchMode && fetchUser !== '?1') return false;
  return true;
}

// Gleiche Adresse, gleiches Ziel, gleicher Tag: nur ein Klick (Doppelklicks, wiederholte Abrufe). Gilt je App-Prozess.
const seen = new Map();
function firstClickToday(ip, key, now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10);
  const k = `${day}|${ip}|${key}`;
  if (seen.has(k)) return false;
  if (seen.size > 20000) seen.clear();
  seen.set(k, true);
  return true;
}

// Request -> darf gezählt werden (Bot-Regeln und ein Klick je Adresse, Ziel und Tag)
function countable(req, key) {
  return isCountableClick({
    userAgent: req.get('user-agent') || '', method: req.method, fetchMode: req.get('sec-fetch-mode') || null,
    fetchUser: req.get('sec-fetch-user') || null, admin: Boolean(req.session && req.session.admin),
  }) && firstClickToday(req.ip, key);
}

// meta: geprüfte Messparameter (lib/partner-button.parseMeta): Platzierung, Rangplatz, Variante, Liste
async function insertClick(kind, target, source, meta = {}) {
  const m = { placement: '', position: 0, variant: '', list: '', ...meta };
  await db.query(
    `INSERT INTO outbound_clicks (kind, target_id, day, source, placement, position, variant, list, clicks)
     VALUES ($1, $2, (now() AT TIME ZONE 'Europe/Berlin')::date, $3, $4, $5, $6, $7, 1)
     ON CONFLICT (kind, target_id, day, source, placement, position, variant, list) DO UPDATE SET clicks = outbound_clicks.clicks + 1`,
    [kind, target, String(source || '').slice(0, 60), m.placement, m.position, m.variant, m.list]);
}

async function countClick(link, source = '', meta = {}) {
  const [kind, target] = typeof link === 'object' && !link.id ? ['partner_search', link.program_id] : ['entity_link', typeof link === 'object' ? link.id : link];
  await insertClick(kind, target, source, meta);
}

// Klick auf „Direkt beim <Objekt>“ (eigene Website des Objekts, kein Partnerprogramm): Anzahl je Objekt, Tag und Herkunft
const DIRECT_KIND = 'entity_website';
async function countDirectClick(entityId, source = '') {
  await insertClick(DIRECT_KIND, entityId, source);
}

// Dashboard: Klicks „Direkt beim <Objekt>“ für die Objekte eines Rankings – Summen und meistgeklickte Objekte
async function directStats(rankingId, days = 30) {
  const rows = await db.many(
    `SELECT e.name, sum(c.clicks)::int AS clicks, COALESCE(sum(c.clicks) FILTER (WHERE c.day > current_date - 7), 0)::int AS clicks7
       FROM outbound_clicks c JOIN entities e ON e.id = c.target_id
      WHERE c.kind = $1 AND c.day > current_date - $3::int
        AND EXISTS (SELECT 1 FROM entity_rankings er WHERE er.entity_id = e.id AND er.ranking_id = $2)
      GROUP BY e.id, e.name ORDER BY clicks DESC, e.name`, [DIRECT_KIND, rankingId, days]);
  return { c7: rows.reduce((s, r) => s + r.clicks7, 0), c30: rows.reduce((s, r) => s + r.clicks, 0), objects: rows.length, top: rows.slice(0, 5) };
}

// Admin-Übersicht: Klicks der letzten Tage je Programm und je Objekt
async function stats(days = 30) {
  const byProgram = await db.many(
    `SELECT p.id, p.name, p.auto_search, count(DISTINCT l.id)::int AS links, COALESCE(sum(c.clicks), 0)::int AS clicks,
            (SELECT COALESCE(sum(s.clicks), 0)::int FROM outbound_clicks s WHERE s.kind = 'partner_search' AND s.target_id = p.id
              AND s.day > current_date - $1::int) AS search_clicks,
            -- Partnerlinks auf redaktionellen Seiten (Ratgeber, Hinweiskasten)
            (SELECT COALESCE(sum(g.clicks), 0)::int FROM outbound_clicks g JOIN partner_slots ps ON ps.id = g.target_id
              WHERE g.kind = 'guide_link' AND ps.program_id = p.id AND g.day > current_date - $1::int) AS guide_clicks
       FROM partner_programs p LEFT JOIN entity_links l ON l.program_id = p.id
       LEFT JOIN outbound_clicks c ON c.kind = 'entity_link' AND c.target_id = l.id AND c.day > current_date - $1::int
      GROUP BY p.id, p.name ORDER BY p.sort_order, lower(p.name)`, [days]);
  const top = await db.many(
    `SELECT e.name, p.name AS program, l.kind, sum(c.clicks)::int AS clicks
       FROM outbound_clicks c JOIN entity_links l ON l.id = c.target_id JOIN partner_programs p ON p.id = l.program_id JOIN entities e ON e.id = l.entity_id
      WHERE c.kind = 'entity_link' AND c.day > current_date - $1::int
      GROUP BY e.name, p.name, l.kind ORDER BY clicks DESC LIMIT 15`, [days]);
  // Herkunftsseite je Programm (eigene Links und Suchlinks zusammen)
  const bySource = await db.many(
    `SELECT c.source, p.name AS program, sum(c.clicks)::int AS clicks
       FROM outbound_clicks c
       JOIN partner_programs p ON p.id = CASE WHEN c.kind = 'partner_search' THEN c.target_id
                                              WHEN c.kind = 'guide_link' THEN (SELECT program_id FROM partner_slots WHERE id = c.target_id)
                                              ELSE (SELECT program_id FROM entity_links WHERE id = c.target_id) END
      WHERE c.kind IN ('entity_link', 'partner_search', 'guide_link') AND c.day > current_date - $1::int
      GROUP BY c.source, p.name ORDER BY c.source = '', sum(c.clicks) DESC`, [days]);
  return { byProgram, top, bySource };
}

module.exports = { takesDates, datedUrl, pickBest, bestLinks, buttonLink, insertClick, appliesTo, isCountableClick, firstClickToday, countable, KINDS, fromId, idOf, derivedUrl, allowedUrl, cleanUrl, monetized, buildUrl, searchUrl, logoUrl, shortLabel, programs, linksFor, groupLinks, saveLinks, resolve, clickSource, cameFrom, hostOf, countClick, countDirectClick, directStats, DIRECT_KIND, stats };
