// Admin-Navigation: sechs Bereiche (Dashboard, Aufgaben, Eingang, CRM, Inhalte, Einstellungen), Unterpunkte als Reiter auf der Seite.
// Der Bereich ergibt sich aus der Adresse; die Bezeichnung der Objekte (z. B. „Hotels“) kommt aus dem Standard-Ranking.
const db = require('../db');

const SECTIONS = [
  { key: 'start', label: 'Dashboard', tabs: [{ href: '/admin', label: 'Dashboard', match: /^\/admin\/?$/ }] },
  { key: 'aufgaben', label: 'Aufgaben', tabs: [{ href: '/admin/aufgaben', label: 'Board' }] },
  {
    key: 'kommunikation', label: 'Eingang',
    tabs: [
      { href: '/admin/postfach', label: 'Postfach' },
      { href: '/admin/anfragen', label: 'Anfragen' },
      { href: '/admin/bewertungen', label: 'Bewertungen' },
      { href: '/admin/kontakt', label: 'Kontakt' },
      { href: '/admin/camp-anfragen', label: 'Camp-Anfragen' },
      { href: '/admin/partneranfragen', label: 'Partneranfragen' },
    ],
  },
  // Je Betriebsart mit Pipeline kommt ein Reiter dazu (crm_kinds, siehe middleware)
  {
    key: 'crm', label: 'CRM',
    tabs: [
      { href: '/admin/crm/betriebe', label: 'Betriebe', match: /^\/admin\/crm(\/betriebe(\/|$)|\/?$)/ },
      { href: '/admin/crm/kontakte', label: 'Kontakte' },
    ],
  },
  {
    key: 'inhalte', label: 'Inhalte',
    tabs: [
      // Objekte (Beschriftung aus rankings.entity_label_pl): Liste, Detail, Anlegen, Google-IDs
      { href: '/admin/objekte', label: null, match: /^\/admin\/(objekte|meldungen|neu|google-orte)(\/|$)/ },
      { href: '/admin/startseite', label: 'Startseite' },
      { href: '/admin/bilder', label: 'Objektbilder' },
      { href: '/admin/medien', label: 'Seitenbilder' },
      { href: '/admin/tripadvisor', label: 'Tripadvisor-Fotos' },
      { href: '/admin/camps', label: 'Camps' },
      { href: '/admin/regionen', label: 'Regionen' },
      { href: '/admin/radreviere', label: 'Radreviere' },
      { href: '/admin/ratgeber', label: 'Ratgeber' },
      { href: '/admin/leistungen', label: 'Leistungen' },
      { href: '/admin/ki-texte', label: 'KI-Texte' },
    ],
  },
  {
    key: 'einstellungen', label: 'Einstellungen',
    tabs: [
      { href: '/admin/rankings', label: 'Rankings' },
      { href: '/admin/sites', label: 'Sites' },
      { href: '/admin/partner', label: 'Partnerprogramme' },
      { href: '/admin/emails', label: 'E-Mail-Vorlagen' },
      { href: '/admin/ki-budget', label: 'KI-Budget' },
      { href: '/admin/ki-suche', label: 'KI-Suche' },
      { href: '/admin/team', label: 'Team' },
      { href: '/admin/log', label: 'Log' },
    ],
  },
];

const tabMatches = (tab, path) => (tab.match ? tab.match.test(path) : path === tab.href || path.startsWith(`${tab.href}/`));

function locate(path, sections = SECTIONS) {
  for (const s of sections) {
    const tab = s.tabs.find((t) => tabMatches(t, path));
    if (tab) return { section: s.key, tab: tab.href };
  }
  return { section: null, tab: null };
}

// Reiter „Pipeline …“ aus den Betriebsarten mit Pipeline
const withPipelines = (kinds) => SECTIONS.map((s) => (s.key === 'crm'
  ? { ...s, tabs: [...s.tabs, ...kinds.map((k) => ({ href: `/admin/crm/pipeline/${k.slug}`, label: `Pipeline ${k.label}` }))] } : s));

// Offene Vorgänge je Reiter unter „Eingang“; eine Anfrage zählt einmal, egal wie viele Angaben sie enthält. Die Summe steht im Hauptmenü.
function commTabCounts(r) {
  return {
    '/admin/postfach': r.mail, '/admin/anfragen': r.inquiries, '/admin/bewertungen': r.reviews, '/admin/kontakt': r.contact, '/admin/camp-anfragen': r.leads,
    '/admin/partneranfragen': r.partner,
  };
}

// Middleware für /admin: aktiver Bereich und Zähler (nur für angemeldete Admins)
async function middleware(req, res, next) {
  try {
    const path = req.originalUrl.split('?')[0].replace(/\/+$/, '') || '/admin';
    res.locals.adminNav = { sections: SECTIONS, ...locate(path), counts: {}, tabCounts: {}, objectsLabel: 'Objekte' };
    if (req.session && req.session.admin) {
      const r = await db.one(
        `SELECT (SELECT entity_label_pl FROM rankings WHERE is_default LIMIT 1) AS label,
                (SELECT count(*)::int FROM admin_tasks WHERE status = 'open') AS aufgaben,
                (SELECT count(*)::int FROM reviews WHERE status = 'pending') AS reviews,
                (SELECT count(*)::int FROM contact_messages WHERE handled_at IS NULL) AS contact,
                (SELECT count(DISTINCT inquiry_id)::int FROM (
                   SELECT inquiry_id FROM inquiry_answers WHERE status = 'pending'
                   UNION ALL SELECT inquiry_id FROM inquiry_feature_answers WHERE status = 'pending') a) AS inquiries,
                (SELECT count(*)::int FROM camp_leads WHERE status = 'confirmed') AS leads,
                (SELECT count(*)::int FROM partner_inquiries WHERE status = 'neu') AS partner,
                (SELECT count(*)::int FROM mail_messages WHERE status = 'new') AS mail,
                (SELECT json_agg(json_build_object('slug', slug, 'label', label) ORDER BY sort_order, label) FROM crm_kinds WHERE source IS NOT NULL) AS pipelines`);
      const sections = withPipelines(r.pipelines || []);
      Object.assign(res.locals.adminNav, { sections, ...locate(path, sections) });
      const tabs = commTabCounts(r);
      res.locals.adminNav.counts = { aufgaben: r.aufgaben, kommunikation: Object.values(tabs).reduce((a, b) => a + b, 0) };
      res.locals.adminNav.tabCounts = tabs;
      if (r.label) res.locals.adminNav.objectsLabel = r.label;
    }
  } catch (err) {
    console.error('[adminnav]', err.message);
  }
  next();
}

module.exports = { SECTIONS, locate, withPipelines, commTabCounts, middleware };
