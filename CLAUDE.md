# tri-hotel.de

Neutrale, filterbare Rankings. Das erste Ranking: Hotels für Triathlon-Trainingslager. Jedes Hotel bekommt einen nachvollziehbaren **TriScore** (0–100) aus geprüften Fakten und – ab Version 2 – Bewertungen von Athleten.

**Multi-Ranking von Anfang an:** Das Triathlon-Hotel-Ranking ist nur das erste Ranking. Weitere (z. B. Rad-Hotels, Hyrox-Gyms, andere Branchen) legt der Admin im Backend an – ohne Code-Änderung. Nichts im Code darf Triathlon-spezifisch hartcodiert sein (Kategorien, Kriterien, Gewichte, Labels, Scorename, Objekttyp kommen aus der DB).

Ausführliches Konzept (Score-Formel, Kriterien, Prozesse, Phase 2): https://claude.ai/code/artifact/f5918afd-7105-4996-b959-17dda9765e49 (Kopie als PDF: `docs/konzept.pdf`)

## Grundprinzipien (nicht verhandelbar)

- **Neutralität:** Partner- oder Affiliate-Status beeinflusst TriScore und Sortierung NIE.
- **Transparenz:** Jeder Faktenwert speichert Quelle, Vertrauensstufe, Fundstelle und Prüfdatum. Die Hotelseite zeigt das an.
- **Mensch prüft, Maschine bereitet vor:** In Phase 1 geht kein Hotel ohne Admin-Freigabe live. Automatisch extrahierte Werte sind Vorschläge.
- **Affiliate-Links werden als Werbung gekennzeichnet.**
- Sprache der Oberfläche: Deutsch.

## Stack

- Node.js + Express, PostgreSQL
- Server-seitiges Rendering (Template-Engine, z. B. EJS) – Hotelseiten müssen gut indexierbar sein
- Hintergrund-Jobs: pg-boss (Postgres-basiert, kein Redis)
- Mails: transaktionaler Mail-Dienst mit EU-Serverstandort (Anbieter noch offen, hinter Interface `mailer` kapseln)
- Extraktion: LLM-API mit festem JSON-Schema je Kriterium (Anbieter hinter Interface `extractor` kapseln)
- Geodaten: OpenStreetMap (Overpass / Nominatim), Klima: Open-Meteo
- Hosting: VPS mit Nginx + PM2 (wie triprep.de)

## Datenmodell in Kürze (Details: db/schema.sql)

- `rankings`: Definition eines Rankings (Code, Slug, Scorename z. B. „TriScore“, Objekttyp, Beschriftungen, optionale Subdomain, `formula` mit Gewichten 0,6/0,4, Bayes-C/-m, Mindest-Vollständigkeit, Nachprüfintervall; `labels` mit Score-Stufen; Status draft/active/archived; genau ein `is_default`).
- `ranking_categories`, `criteria`: Kategorien und Kriterien gehören zu einem Ranking. Die Summe `max_points` je Ranking ist frei (derzeit 106); der Score wird auf die erreichbaren Punkte normiert. Admin zeigt nur einen Hinweis bei Abweichung von 100.
- **Stand der Methode** (Migration 120, `services/method-status.js`): `rankings.catalog_version`/`catalog_changed_at` zählen Trigger bei jeder Katalogänderung hoch (Kriterien, Kategorien, Formel, Stufen – eine Version je Transaktion, auch aus Migrationen), Verlauf in `catalog_changes` (`public_text` für einen festen Satz). `scores_computed_at` setzt `recomputeRanking`. Anzeige auf der Methodik-Seite.
- Score-Labels (`rankings.labels`) sind Startwerte und werden nach den ersten bewerteten Hotels angepasst.
- `regions`: Landingpages je Site. Zuordnung per `match_rule`: Kreis (`radius`), Gruppe aller Unterregionen (`children`, z. B. Kanaren) oder Land ohne `exclude_ids` (`country`, z. B. Spanien Festland); `parent_id` = Unterregion einer Gruppe (Migration 141). Gruppen nur über `areas.regions()`/`seo.resolveRegions()` laden; Hauptregion eines Objekts = genaueste (`seo.primaryRegion`).
- `entities`: bewertete Objekte (Hotel, Gym, Produkt …) mit `entity_type`. Ein Objekt kann in mehreren Rankings stehen.
- `entity_rankings`: Status, Score, Vollständigkeit, K.O.-Grund **je Ranking**.
- `entity_facts`: Faktenwerte je Objekt und Kriterium (mit Quelle, Vertrauensstufe, Fundstelle).
- `entity_images`: Bilder mit Quelle, Lizenz, Urhebervermerk, Freigabe-Nachweis, Ablaufdatum. Öffentlich nur anzeigen, wenn `approved_at` gesetzt und `valid_until` leer oder in der Zukunft.
- Scoring-Typen (`option` – optional mit `multi` für Mehrfachauswahl, `bool`, `rating`, `climate`, `bonus` – Punkte nur, wenn alle in `requires` genannten Kriterien vorhanden sind, ohne eigenen Wert) sind für alle Rankings gleich; neue Typen nur als Erweiterung von `services/scoring.js` mit Tests.

URLs: Die Startseite `/` zeigt Bereiche (Über die Seite, Objekte, Camps, Regionen; Reihenfolge im Admin unter „Startseite“). Die Liste des Standard-Rankings liegt unter `/<Objekte>` (z. B. `/hotels`, aus `entity_label_pl`), Objektseiten unter `/hotel/:slug`; jedes weitere unter `/rankings/:ranking-slug` und `/rankings/:ranking-slug/:entity-slug`. Optional zusätzlich eine Subdomain je Ranking (`rankings.subdomain`, z. B. rad.tri-hotel.de), die per Host-Header dasselbe Ranking ausliefert.

## Vorgeschlagene Struktur

```
src/
  server.js
  routes/        public.js, submit.js, admin.js, admin-rankings.js
  services/      scoring.js, mailer.js, extractor.js, geo.js, climate.js
  jobs/          verify-expiry.js, auto-check.js, publish.js
  views/         public/, admin/, emails/
db/
  schema.sql
  seed_criteria.sql
  migrations/
```

## Version 1 (MVP) – Umfang

Öffentlich:
- `/` Startseite: Claim, TriScore kurz erklärt, Button „Hotel melden“, Liste der Live-Hotels
- `/hotel-melden` Formular (Version 1 nur für das Standard-Ranking; Formular und Pipeline sind ranking-parametrisiert, damit weitere Rankings später eigene Meldeformulare bekommen). Pflicht: Hotelname, Ort, Land, Website, E-Mail, Datenschutz-Häkchen. Optional: Poollänge, Radgarage, Hinweise, Rolle (Gast, Trainer, Hotel). Spamschutz: Honeypot + Rate-Limit pro IP
- `/bestaetigen/:token` bestätigt E-Mail (Token 72 h gültig, nur Hash in DB speichern)
- `/hotel/:slug` TriScore, Faktenblock mit Quelle je Wert, Klima je Monat, Karte, Buchungslink (als Werbung gekennzeichnet)
- `/triscore` Formel und Kriterienkatalog öffentlich
- Impressum, Datenschutz

Admin (`/admin`, Login, ein Admin):
- Warteschlange aller Meldungen, filterbar nach Status
- Detailansicht: jeder Wert mit Fundstelle, editierbar, Vertrauensstufe setzbar, Score-Vorschau live
- Aktionen: Freigeben · Ablehnen mit Begründung (löst Absage-Mail aus) · Zurückstellen mit Notiz
- Hotel selbst anlegen: gleicher Prozess ohne Bestätigungsmail (für die ersten 50 Hotels)
- **Rankings verwalten:** Ranking anlegen/bearbeiten (Name, Scorename, Objekttyp, Formel, Labels, Status), Kategorien und Kriterien pflegen (Punkteschema, K.O., Reihenfolge), Punktesumme-Prüfung, „Ranking duplizieren“ als Vorlage, Neuberechnung aller Scores nach Änderung (Kriterienversion hochzählen)
- **Rankings je Objekt** (`services/memberships.js`): Block „Rankings“ auf der Objektseite (Prüfen/Entfernen), Sammelaktion in der Objektliste, Kandidaten je Ranking (`rankings.candidate_rule`, Migration 091). „Prüfen“ = eigene Admin-Meldung für das Ranking, gleicher Ablauf wie jede Meldung; „Entfernen“ setzt den Eintrag auf `rejected`, ohne Mail.
- Bilder: Upload mit Pflichtangaben Quelle/Lizenz/Urhebervermerk/Nachweis, Freigabe, Ablaufwarnung bei `valid_until`
- Aufgaben: strittige Werte, fällige Nachprüfungen (Werte älter als 18 Monate)
- Audit-Log

Reihenfolge der Umsetzung:
1. Schema + Seed → 2. Meldeformular + Bestätigungsmail → 3. Auto-Prüfung → 4. Adminbereich → 5. Hotelseite → 6. Live-Mail

## Meldeprozess (Status in `submissions.status`)

`received` → (Mail mit Link) → `verified` → `auto_check` → `admin_review` → `live`
Nebenausgänge: `expired` (nicht bestätigt nach 72 h), `duplicate` (an bestehendes Hotel angehängt, Melder bekommt dessen Link), `rejected` (Admin oder – in Rankings mit K.O.-Kriterium – K.O., Mail mit Begründung).

Auto-Prüfung:
1. Hotelwebseite abrufen, Kriterien per LLM extrahieren – jede Angabe mit Fundstelle (URL + Textausschnitt). Kein Wert ohne Fundstelle.
2. Geodaten: Koordinaten, Flughafen-Distanz, nächstes 25/50-m-Becken, 400-m-Bahn, Strand.
3. Klimadaten je Monat.
4. Vollständigkeit (und K.O.-Kriterien, falls ein Ranking welche hat) prüfen, vorläufigen Score berechnen.
5. Hotelseite als Entwurf, Meldung in Admin-Warteschlange.

Mails: (1) Danke + Bestätigungslink, (2) Absage mit Begründung, (3) „Deine Hotelseite ist online“ mit Link.

Abmeldung von E-Mails je Objekt (`entities.inquiry_opt_out_at`/`_source`/`_note`, Migration 116): über den Abmeldelink der Anfrage oder im Admin eingetragen (Stammdaten → „Keine Anfragen mehr senden“, Vermerk Pflicht; Aufheben mit Begründung). Sperrt Anfragen und Erinnerungen (`mailer.send`), sichtbar in Stammdaten, Anfragen-Übersicht (Filter „abgemeldet“) und Morgenbericht; sperrt alle Adressen des Betriebs im CRM und beendet Werbe-Einwilligungen (`services/inquiries.js` → `applyOptOut`), das Ereignis `mail.opt_out` wird nur noch protokolliert.

Ansprechpartner aus Mail-Antworten (Migration 127, `services/mail-contacts.js`): Nach jedem Postfach-Abruf meldet jede einem Objekt/Camp-Anbieter zugeordnete Mail ihren Absender einmal je Adresse als `contact.profile` an den Hub (ohne Abwesenheit, Unzustellbar, ignorierte und eigene Adressen; Ergebnis in `mail_messages.hub_contact`). Ohne Personennamen heißt der Kontakt wie der Betrieb. Hinweis dazu in der Datenschutzerklärung (Abschnitt „Ansprechpartner“).

CRM-Vermerke (B-39, Migration 136, `services/crm-notes.js`): Mail-Antworten (`mail.received`, je Mail, ohne Betreff/Text), Unzustellbares (`mail.bounced`, mit Empfängeradresse) und Erinnerungen (`inquiry.reminded`) gehen als Vermerk an den Hub – nach jedem Postfach-Abruf bzw. nach den Erinnerungen, je Mail/Erinnerung einmal (`mail_messages.hub_note`, `inquiries.reminder_reported_for`).

CRM (Migration 147, Admin „CRM“, `services/crm.js`, `services/crm-ingest.js`, `lib/crm-pipelines.js`, `routes/admin-crm.js`; Stand und offene Schritte: `docs/crm.md`): Betriebe mit genau einer Betriebsart (`crm_kinds`, im Admin erweiterbar), beliebig vielen Kontakten und einem Pipeline-Status. Betriebe zu Objekten und Camp-Anbietern entstehen per Trigger. Die Stufe wird **nie gespeichert**, sondern aus Fakten, Bildern, Anfragen und Mails berechnet; von Hand kommen nur Vereinbarungen (Datum + Nachweis), Abmeldungen und bei Camp-Anbietern „kontaktiert“/„bestätigt“. `contact.profile`, `contact.consent` und `mail.bounced` verarbeitet das eigene CRM direkt in `hub-events.emit()`. Postanschrift je Betrieb (Migration 153, `lib/postal-address.js`): kommt per Trigger aus `entities.attributes.address`, gilt als ungeprüft; im CRM gespeichert = geprüft (Fundstelle Pflicht) und wird nie mehr automatisch überschrieben. Sperrliste `crm_suppressions` (nur Hash) prüft `mailer.optedOut`. **Nichts aus dem CRM darf Score, Reihenfolge oder Faktenprüfung beeinflussen** (`test/crm.test.js`). Audit nur mit Feldnamen, ohne Personendaten.

Tripadvisor-Fotos (B-87, Migration 117, `services/tripadvisor.js`, `lib/ta-budget.js`, Admin unter Inhalte → „Tripadvisor-Fotos“): Platzhalter für ausgewählte Objekte ohne eigene Fotos, nur auf der Unterseite `…/fotos` (keine Partnerlinks, noindex), Abruf erst nach Klick. Not-Aus `TA_PHOTOS_ENABLED` – ohne „true“ geht kein Aufruf an Tripadvisor. Jeder Aufruf läuft über den Budget-Wächter (Einheiten je Monat/Tag, Grenzen in der `.env`); Allowlist nur APPEND/DELETE. Stand, offene Punkte und Einschalt-Liste: `docs/tripadvisor-fotos-umsetzung.md`.

Ratgeber (Migration 122, `services/guides.js`, `routes/guides.js`, Admin Inhalte → „Ratgeber“): redaktionelle Seiten je Site unter `/ratgeber/:slug` (erste: `/ratgeber/trainingslager-ferienwohnung`, Vorlage `views/public/guides/<view>.ejs`, FAQ in `src/content/guides/`). Im Admin pflegbar: Stand-Daten, Title/Meta/H1 (Partnermarken gesperrt, `lib/brands.js`), Karten (`guide_cards`, öffentlich nur aktiv und ohne „[PRÜFEN“) und Link-Slots (`partner_slots`: Zieladresse über `link_template` mit `{sid}` oder fester Netzwerk-Link). Hinweiskasten „Oder doch lieber in eine Ferienwohnung?“ in Liste und Regionsseiten aus `guides.settings.box`. Übersicht `/ratgeber` (B-32, `services/topics.js`): Ratgeber und Themenseiten mit genug Treffern (`area_topics`, auch mit `noindex`) zusammen, erst ab 2 Einträgen – sonst 404; dann Link in der Fußzeile (nicht im Menü oben) und Startseiten-Bereich „Beliebte Themen“ (`topics`). Merkmal „Ferienwohnung“: `entities.attributes.vacation_rental` (`services/rental.js`), Setzen nur mit Beleg wie Stufe 2, Audit `vacation_rental.set`/`.unset`; ändert weder Score noch Reihenfolge.
  - **FeWo-direkt-/Expedia-Links nie über `/go/`:** `href` direkt (CJ-Link unverändert), Zählung per Beacon `/go/ratgeber/:programm/:slot/klick` (`outbound_clicks.kind = 'guide_link'`). Keine CJ-Pixel, Banner, iFrames; keine Marken (FeWo-direkt, Vrbo, Expedia) in Title/Meta/OG/Twitter/JSON-LD (`node scripts/check-meta-brands.js https://tri-hotel.de`).

KI-Suche (B-95, Migration 148, `/ki-suche`, `lib/ai-search.js`, `services/ai-search.js`, `routes/ai-search.js`, Admin Einstellungen → „KI-Suche“): Die KI übersetzt den Text nur in Filter (festes Schema aus Regionen und Leistungen), die Treffer kommen aus der Datenbank, Reihenfolge nur nach Score. Aus = 404 für Besucher, Admins sehen die Vorschau; Einschalten nur mit freigegebenem Datenschutztext (`partials/privacy-ai-search.ejs`). **Der Text des Besuchers steht nie in Adresse, Datenbank oder Logs** (nur `sessionStorage` im Browser). Eigenes Monatsbudget (`llm_usage.purpose = 'search'`, zählt nicht ins KI-Budget) und Grenze je Besucher. Texte je Ranking in `rankings.content.ai_search`. Reisedaten im Partnerlink: Regel je Programm (`partner_programs.date_params/date_enabled/date_note`), nur Direktlink-Programme und nur mit Nachweis der Erlaubnis; Tracking-Hülle und Kennung bleiben unverändert. Prüfung mit Beispielsätzen: `scripts/ai-search-check.js` (kostet KI-Aufrufe).

Partnerbereich „Für Partner“ (B-96, Migration 151, `/partner`, `/partner/hotels|camps|kooperation`, `services/partner-area.js`, `routes/partner-area.js`, Admin Eingang → „Partneranfragen“ unter `/admin/partneranfragen`; Auftrag `docs/partnerbereich-umsetzung.md`): Texte, Preise, Kontakt und Empfänger der Hinweis-Mail stehen nur in `views/sites/<code>/partner.json`; ohne diese Datei hat eine Site keine Partnerseite (404, keine Links). `released: false` = noindex und nicht in der Sitemap. Anrede Sie, nur Farbrollen der Site. Anfragen in `partner_inquiries`, Felder wie im CRM (Migration 152), je neue Anfrage eine Karte im Aufgaben-Board. Betrieb verknüpfen/anlegen und Kontakt ins CRM übernehmen nur per Klick (`services/partner-links.js`); Löschung 12 Monate nach der letzten Änderung, außer der verknüpfte Betrieb hat eine laufende Vereinbarung (`retention.js`). **Score, Reihenfolge und Faktenprüfung lesen nichts davon** (`test/partner-area.test.js`). Nicht verwechseln mit `/admin/partner` (Partnerprogramme) und `routes/partners.js` (`/go/`).

Partner-Button in der Rangliste (B-89, Migration 124, `src/lib/partner-button.js`, `partials/rank-row.ejs`, Admin Partnerprogramme → „Partner-Button-Test“): Schalter aus/Test/immer an (`app_settings.partner_button`), Test = gerade Tage A ohne, ungerade B mit Button (Europe/Berlin, ohne Cookie). Ziel = erstes aktives Programm mit Kennung in der Reihenfolge `sort_order` mit Link (`partners.bestLinks`); Direktlink-Programme direkt, sonst `/go/`; Zählung per Beacon mit `src`/`pos`/`v`/`liste` (`outbound_clicks.placement/position/variant/list`, Aufrufe in `ranking_list_stats`). Sortierung und Score lesen nichts davon (Test in `test/partner-button.test.js`).

## Scoring (Kurzfassung – Details im Konzept)

- `TriScore = round(0.6 * F + 0.4 * A)`; in Version 1 ohne Bewertungen gilt `TriScore = round(F)` und der Score ist als **vorläufig** markiert.
- **F (Fakten-Score):** Punkte aus `criteria` des jeweiligen Rankings (Summe derzeit 106, Score wird normiert), normiert auf die maximal erreichbaren Punkte der *bekannten* Kriterien.
- **Vollständigkeit:** Ins Ranking nur, wenn ≥ 70 % der Punktegewichte bekannt sind; sonst „Profil unvollständig“.
- **Kein K.O. im Triathlon-Ranking** (seit Migration 054): Hotels ohne Becken ≥ 25 m im Umkreis von 5 km bleiben im Ranking, „Becken“ bekommt dann 0 Punkte. Der K.O.-Mechanismus (`criteria.is_ko`) bleibt generisch für andere Rankings.
- **Becken** ist eine Mehrfachauswahl (`scoring.multi`): 50 m / 25 m im Hotel, 50 m / 25 m ≤ 5 km, Gegenstromanlage im Hotel – es zählt die beste Angabe, keine Addition.
- **Geteilte Werte** (`criteria.share_key`, Migration 088): Kriterien mit gleichem Schlüssel in verschiedenen Rankings teilen ihre Faktenwerte je Objekt. Ein DB-Trigger überträgt jede Änderung; `rankings.recomputeEntity` rechnet die anderen Rankings mit. Werttyp und Ausprägungen müssen gleich sein (`scoring.validateShared`), Punkte dürfen abweichen.
- **Fitness-Racing-Ranking** (`fitness-racing-hotel`, Score „HybridScore“, Migration 089): Entwurf für fitnessracing-hotel.de, 28 Kriterien, Summe 100, Bonus „alle Stationen trainierbar“, „Lage des Trainings-Gyms“ (im Hotel 7 · ≤ 1 km 5 · ≤ 5 km 3, Migration 093) – Geräte zählen im Hotel- oder Partner-Gym; teilt Sauna, Kältebad, Physio, 400-m-Bahn und Flughafen mit dem Triathlon-Ranking. HYROX nur beschreibend nennen (Marke).
- **Klima:** Punkte abhängig vom Reisemonat; ohne Monat zählt der beste Monat.
- **A (Athleten-Score, ab Version 2):** Bayes-Mittel `A = (C*m + Σ w_i*r_i) / (C + Σ w_i)`, C = 5, m = Plattformmittel (Start 70), Gewicht nach Alter (1,0 / 0,7 / 0,4 / 0).
- Labels: 85–100 Top-Trainingshotel · 70–84 Sehr gut geeignet · 55–69 Geeignet · < 55 Eingeschränkt geeignet.

Vertrauensstufen in `entity_facts.trust_level`: 1 = vom Hotel bestätigt, 2 = Admin geprüft, 3 = von Nutzern bestätigt, 4 = automatisch ermittelt.

Beleg je Wert (`src/lib/evidence.js`, Migration 108): Fundstelle (Link), Vermerk (`evidence_text`, z. B. „Telefonat 05.11.“) oder ausdrücklich `editorial_assessment` = „Einschätzung der Redaktion“ (für Werte ohne Nachweis, z. B. Küche). Neue oder geänderte Werte der Stufe 2 speichert der Admin nur mit einem davon; Stufe 1 (vom Betreiber bestätigt, z. B. per E-Mail) braucht keinen Beleg, ein Vermerk ist optional; Altwerte ohne Beleg zeigt der Admin als „Beleg fehlt“. Ausnahme: Der Wert „nein“ und Auswahlwerte mit 0 Punkten brauchen keinen Beleg (`evidence.needed`). Abgelehnte Zeilen bleiben im Formular stehen (`src/lib/fact-draft.js`). Öffentlich heißt es „Herkunft“, nicht „mit Quelle“ (Migration 109).

Die Werte 0,6/0,4, C, m und Mindest-Vollständigkeit stammen aus `rankings.formula`, nicht aus dem Code. Scoring-Logik gehört ausschließlich in `services/scoring.js` und braucht Unit-Tests für jede Regel (auch mit einem zweiten Test-Ranking, z. B. Hyrox, damit nichts Triathlon-spezifisch wird).

## Später (nicht in Version 1 bauen)

- Version 2: Bewertungen (7 Dimensionen, Faktencheck-Fragen), Vergleich von bis zu 3 Hotels (`/vergleich/a-vs-b-vs-c`, nur innerhalb eines Rankings)
- Phase 2: `/partner-werden` und Provisionsabrechnung. Das Partner-CRM gehört seit 23.12.2026 zu tri-hotel (Abschnitt „CRM“), nicht mehr in den Hub danielreuland.com (Entscheidung vom 29.10.2026 ersetzt: Trennung der Daten, möglicher Verkauf). Die Verbindung zum Hub ist seit 23.12.2026 getrennt (Einträge in der Server-`.env` leer): Ereignisse (`services/hub-events.js`) werden nur noch lokal verarbeitet, die interne API (`src/routes/internal.js`, Vertrag `docs/internal-api.md`) lehnt alles ab. Der Zustell- und API-Code fällt nach dem Abschalten des Hubs weg.

## Konventionen

- Mit dem Nutzer immer auf Deutsch kommunizieren (Chat, Rückfragen, Zusammenfassungen) – auch nach einer Kontext-Zusammenfassung.
- Keine Secrets im Repo; Konfiguration über `.env` (siehe `.env.example`).
- Datenbankänderungen nur über Migrationen in `db/migrations/`.
- Jede Admin-Änderung an Fakten oder Status schreibt einen Eintrag in `admin_actions`.
- Keine Fotos von fremden Websites übernehmen (Urheberrecht). Version 1: Hotelseiten ohne Hotelfoto (Karte/Platzhalter). Bilder nur mit dokumentierter Berechtigung in `entity_images` (Hotel-Freigabe, Partner-Feed nach dessen Bedingungen, Places mit Attribution, eigene Fotos, freie Lizenzen nur für generische Motive). Kein Hotlinking, Urhebervermerk immer anzeigen.
  - Ausnahme Tripadvisor-API: Fotos aus der Tripadvisor-API werden ausschließlich über die von der API gelieferten URLs eingebunden und erst nach Klick des Nutzers geladen. Sie werden nie gespeichert, nie auf unserem Server abgelegt und nie in Datenbank, Logs oder Caches geschrieben (gespeichert wird nur die Location ID). Sie stehen immer mit Tripadvisor-Logo, Link zur Tripadvisor-Seite des Hotels und ‚See all photos‘, klar getrennt von unseren eigenen Inhalten, und haben keinen Einfluss auf Score, Reihenfolge oder Faktenprüfung.
- Keine Triathlon-Annahmen im Code: Kategorien, Kriterien, Formel, Labels, Beschriftungen immer aus `rankings`/`criteria` lesen.

## Arbeiten auf zwei Rechnern

Abgleich nur über Git (GitHub `danielreuland/tri-hotel`). Chatverlauf und lokale Claude-Notizen (`~/.claude`) wandern nicht mit – Stand und Entscheidungen gehören in Commits, `CLAUDE.md` oder den Backlog `BACKLOG.md`.

- Vor dem Start `git pull`, am Ende committen und pushen. Arbeiten beide Rechner gleichzeitig: je Rechner bzw. Aufgabe ein eigener Branch, danach mergen.
- **Deploy** (Server holt `main`): nur deployen, wenn `main` lokal aktuell ist (`git pull` vorher), damit nichts vom anderen Rechner verloren geht.
- **Migrationen:** Nummern vor dem Anlegen mit `git pull` abgleichen – zwei parallele `0NN_…sql` mit derselben Nummer kollidieren.
- `package-lock.json` ist eingecheckt; Abhängigkeiten nur mit `npm install <paket>` ändern und Lock-Datei mitcommitten.
- Auf dem Server nach dem Pull nur `npm ci` ausführen, nie `npm install`: Der Server hat npm 10, der Mac npm 11. `npm install` schreibt die Lock-Datei dort im alten Format um (z. B. ohne `libc`-Angaben), dann scheitert der nächste `git pull`.
- `.env` gibt es nur auf dem Server (Schlüssel wie Hunter, Mail, KI). Lokal laufen die Tests ohne `.env`; lokale Werte nie ins Repo oder in `.env.example`.
