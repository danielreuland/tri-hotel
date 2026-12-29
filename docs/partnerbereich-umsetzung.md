# Partnerbereich „Für Partner“ (Stufe 1, ohne Login)

Auftrag für Claude Code (Repo `danielreuland/tri-hotel`). Stand 28.12.2026.
Ablage im Repo: `docs/partnerbereich-umsetzung.md`. Ersetzt `docs/konzept-partnerbereich.md` (Fassung vom 06.11.2026).

Inhalt: A Backlog-Eintrag · B Start-Prompt · C Rahmen · D User Stories · E Seitentexte · F Mailtexte · G Abnahme · H Offen bei Daniel

---

## A. Eintrag für `BACKLOG.md`

Ersetzt den bisherigen Punkt „Partnerbereich Phase 1“. `B-xx` = nächste freie Nummer.

```markdown
### B-xx Partnerbereich „Für Partner“, Stufe 1 (P1)

**Ziel:** Hotels, Camp-Anbieter und Kooperationspartner finden Angebote mit Preisen und stellen eine Anfrage.
**Konzept:** `docs/partnerbereich-umsetzung.md`

- [ ] US1 Seite `/partner` mit drei Unterseiten (M)
- [ ] US2 Anfrageformular, Mails, Admin-Liste (M)
- [ ] US3 Links in Kopfzeile, Fußzeile, Hotelseite, Camp-Profil (S)
- [ ] US4 Messung und Datenschutz (S)
- [ ] US5 Ereignis `partner.inquiry` an den Hub (S, erst nach der Hub-Änderung)

**Blockiert Veröffentlichung:** Freigabe der Texte, Kontaktdaten, Datenschutztext.
**Blockiert erstes Angebot an einen Partner:** Partner-AGB, Gewerbeanmeldung abgeschlossen.
**Nicht Teil davon:** Login, Online-Zahlung, Hybrid-Portal, Kooperationsangebote mit Preisen.
```

---

## B. Start-Prompt für Claude Code

```
Bitte übernimm den Auftrag „Partnerbereich Stufe 1“.

1. `git pull` auf `main`, neuen Branch `partnerbereich` anlegen. Lies `docs/partnerbereich-umsetzung.md` vollständig.
   Übernimm Abschnitt A in `BACKLOG.md` (nächste freie B-Nummer) und entferne dort den alten Punkt
   „Partnerbereich Phase 1“. Markiere `docs/konzept-partnerbereich.md` oben als ersetzt.
2. Erst ansehen, dann bauen. Finde im Code:
   - Layout, Kopfzeile, Fußzeile und mobiles Menü
   - wie Farben und Wortmarke je Site gespeichert und ausgegeben werden
   - Hotelseite und Camp-Profil (Seitenende)
   - ein bestehendes Formular mit Honeypot, Rate-Limit und CSRF, dazu Mailversand mit Vorlagen
   - `src/services/hub-events.js` und die Tabelle `hub_events`
   - Plausible-Ziele
   Prüfe auch, ob die Vereinsseite (`docs/vereinsseite-umsetzung.md`) schon gebaut ist und was sich teilen lässt.
   Schreib mir eine kurze Zusammenfassung mit Dateipfaden, was du wiederverwendest und was neu ist.
   Warte auf mein OK. Wenn etwas anders gebaut ist als hier angenommen, sag es mir dann.
3. Setze US1 bis US4 in dieser Reihenfolge um. US5 erst, wenn ich bestätige, dass der Hub das Ereignis annimmt.
4. Harte Regeln:
   - Sortierung, TriScore und Faktenprüfung lesen keine Partnerdaten. Dazu ein Test.
   - Keine festen Farbwerte in den Vorlagen der Partnerseite, nur die Farbrollen der Site.
   - Preise und Texte genau aus Abschnitt E. Nichts dazuerfinden. Fehlt etwas, frag mich.
5. Tests schreiben, `npm test` laufen lassen. Im Test keine echten Mails versenden.
6. Nicht deployen. Zeig mir die Seite lokal in 360 px und am Desktop und warte auf „veröffentlichen“.
   Sammle offene Punkte am Ende in einer Liste.
```

**Vorher im Hub-Repo** (eigene Sitzung, nur für US5 nötig):

```
Bitte ergänze im Hub den Ereignistyp `partner.inquiry` laut `docs/partnerbereich-umsetzung.md`, US5.
Beachte: `subject` darf bei diesem Typ `null` sein. Ist kein Objekt genannt, lege kein Unternehmen automatisch an,
sondern zeige die Anfrage als neuen Lead zur Prüfung. Bestehende Unternehmen nur vorschlagen, nicht automatisch zusammenführen.
Ergänze Vertrag, Fixture und Tests. Nicht deployen, bis ich „veröffentlichen“ sage.
```

---

## C. Rahmen

- **Entwurf:** https://claude.ai/artifact/65v4XFmpWfA4gzMgfsUvw1. Aufbau und Verhalten daran ausrichten, Komponenten der App verwenden. Bei Abweichungen gelten die Texte in Abschnitt E.
- **Site:** nur tri-hotel.de. Auf fitnessracing-hotel.de antworten die Routen mit 404. Die Seite ist so gebaut, dass eine zweite Site später nur Einstellungen braucht: Farben, Wortmarke, Score-Name, Rücklink.
- **Anrede:** Sie.
- **Neutralität:** kein Partnerhinweis in Ranglisten, neben dem Score oder auf `/triscore`.
- **Gruppenanfragen** laufen über die Vereinsseite: Der Verein gibt ein Hotel frei, erst dann geht die Anfrage raus. Hier entsteht dafür **kein** zweites Formular. Partnerstatus ändert die Vorschläge nicht.
- **Kein Vertragsschluss auf der Seite.** Das Formular ist eine unverbindliche Anfrage.

### Farbrollen (Werte für tri-hotel)

| Rolle | Wert |
|---|---|
| Kopf, Überschriften, dunkle Flächen | `#12345A` |
| Text / Nebentext | `#102A43` / `#52637A` |
| Seitengrund / Karten / Linien | `#F5F8FB` / `#FFFFFF` / `#D8E1EA` |
| Hauptknopf | `#FF7A59` mit Schrift `#102A43` |
| Akzent (Score-Ring) | `#0DCFBD`, nie als Textfarbe auf Hell |
| Links | `#0B6F6A` |

---

## D. User Stories

### US1 – Seite

*Als Hotel oder Camp-Anbieter will ich sofort sehen, was es gibt und was es kostet.*

- Routen `GET /partner`, `/partner/hotels`, `/partner/camps`, `/partner/kooperation`. Alle zeigen dieselbe Seite. Die Unterseiten setzen die Auswahl, `/partner` startet mit „Hotel“.
- Die Auswahl „Was bieten Sie an?“ besteht aus echten Links auf die Unterseiten. So funktioniert sie ohne JavaScript.
- Eigener Kopf: Wortmarke, „Für Partner“ und „Zurück zu tri-hotel.de“, ohne Portalmenü.
- Preise liegen an einer Stelle (Konfiguration oder Tabelle), nicht verstreut in Vorlagen.
- Eigener Title, Description und Canonical je Unterseite. `/partner` und `/partner/hotels` zeigen denselben Inhalt, deshalb zeigt der Canonical von `/partner` auf `/partner/hotels`.
- `noindex` und nicht in der Sitemap, bis Daniel die Texte freigibt.
- Ab 360 px ohne Querscroll, komplett per Tastatur bedienbar.

### US2 – Anfrage

*Als Partner will ich in einer Minute anfragen.*

| Feld | Pflicht | Regel |
|---|---|---|
| Vorname | ja | max. 100 Zeichen |
| Nachname | ja | max. 100 Zeichen |
| E-Mail | ja | gültige Adresse |
| Telefon | nein | max. 60 Zeichen |
| Unternehmen | ja | max. 120 Zeichen, vorausgefüllt bei Herkunft von Hotel oder Camp |
| Ort | ja | max. 120 Zeichen, vorausgefüllt bei Herkunft von Hotel oder Camp |
| Website | nein | gültige Internetadresse |
| Ich vertrete | ja | Hotel, Camp-Anbieter, etwas anderes; vorausgewählt |
| Worum geht es? | nein | max. 2.000 Zeichen |
| Unternehmer-Bestätigung | ja | Häkchen, nicht vorausgewählt |

- Knöpfe an den Angeboten führen zum Formular und merken das Angebot (`?angebot=partnerpaket`, Whitelist). Es steht sichtbar im Formular und lässt sich entfernen.
- Herkunft: `/partner/hotels?hotel=<slug>` und `/partner/camps?anbieter=<slug>`. Unbekannte Werte verwerfen.
- Tabelle `partner_inquiries`: Gruppe, Angebot, Site, Objekt oder Camp-Anbieter (optional), Name, E-Mail, Unternehmen, Nachricht, Wortlaut und Version der Unternehmer-Bestätigung, Status (`neu`, `beantwortet`, `erledigt`), Zeitpunkte.
- Schutz wie bei bestehenden Formularen: Honeypot, Rate-Limit, CSRF, Prüfung auf dem Server.
- Mail P1 an den Partner, Mail P2 an Daniel. Fällt der Mailversand aus, bleibt die Anfrage gespeichert, und im Admin erscheint ein Hinweis.
- Admin: Liste mit Filter nach Status und Gruppe, Detailseite, Status ändern. Anfragen, die älter als zwei Werktage und noch `neu` sind, sind hervorgehoben.
- Fehler stehen direkt am Feld, Eingaben bleiben erhalten.

### US3 – Links auf dem Portal

1. **Kopfzeile:** „Für Partner“ rechts neben dem Menü, optisch zurückhaltend. Mobil letzter Menüpunkt.
2. **Fußzeile:** Spalte „Für Partner“ mit Hotels, Camp-Anbieter, Kooperationen.
3. **Hotelseite, unten:** „Ist das Ihr Haus? Prüfen Sie die Angaben kostenlos oder ergänzen Sie Fotos und Angebote.“ mit Link „Zum Partnerbereich“ und `?hotel=<slug>`.
4. **Camp-Profil, unten:** „Ist das Ihr Camp? Melden Sie uns Termine und Änderungen kostenlos.“ mit `?anbieter=<slug>`.
5. **Bestätigungsseite nach „Hotel melden“:** „Gehört das Hotel zu Ihnen? Hier finden Sie unsere Angebote für Hotels.“

Der Hinweis auf der Hotelseite ist bei allen Hotels gleich.

### US4 – Messung und Datenschutz

- Plausible-Ziele: `Partner-Angebot` (Klick auf ein Angebot, Eigenschaften `angebot`, `gruppe`), `Partner-Anfrage` (Formular gesendet, Eigenschaften `gruppe`, `quelle`). Keine personenbezogenen Daten, keine Cookies.
- `quelle`: `kopf`, `fuss`, `hotelseite`, `campprofil`, `meldung`, `mail`, sonst `direkt`.
- Datenschutzerklärung: Abschnitt „Partneranfragen“ als Entwurf (Zweck, Daten, Weitergabe an den Hub, Fristen). Daniel lässt ihn prüfen.
- Löschung per Job: 12 Monate nach der letzten Änderung, wenn kein Vertrag entstanden ist. Frist als Konfiguration, Freigabe durch Daniel.

### US5 – Ereignis an den Hub

- Neuer Typ `partner.inquiry` in `docs/internal-api.md` und Fixture `events/partner.inquiry.json`.
- **Reihenfolge:** erst Vertrag und Hub, dann tri-hotel. Der Hub beantwortet unbekannte Typen mit 400, und solche Ereignisse werden nicht wiederholt.
- `subject` ist das verknüpfte Hotel (`entity`) oder der Camp-Anbieter (`camp_provider`), sonst `null`. Das ist neu im Vertrag und muss dort stehen.
- `data`: `inquiryId`, `group` (`hotel`, `camp`, `cooperation`), `offer` oder `null`, `company`, `person` {`name`, `email`}, `message`, `submittedAt`, `notice` {`version`, `url`}.
- Der Name kommt als ein Feld. Nicht automatisch in Vor- und Nachname zerlegen.
- Eine Anfrage ist **keine** Einwilligung in Werbe-Mails. Der Hub setzt deshalb keine Werbe-Erlaubnis.
- Bis der Hub so weit ist, bleibt der Versand per Einstellung aus. Die Anfragen stehen im tri-hotel-Admin.

### Tests

- Reihenfolge der Ranglisten und TriScore sind mit und ohne Partneranfrage gleich.
- Formular: Pflichtfelder, Längen, fehlende Bestätigung, Honeypot, Rate-Limit, unbekannte Werte für `hotel`, `anbieter`, `angebot`.
- Auswahl und Formular funktionieren ohne JavaScript.
- 404 auf der zweiten Site, `noindex` ohne Freigabe.
- In den Vorlagen der Partnerseite steht kein Hex-Farbwert.
- Mailausfall verliert keine Anfrage. Löschjob löscht nach Frist.

---

## E. Seitentexte

Preise freigegeben am 28.12.2026. Kleinunternehmerregelung (Entscheidung Daniel, 28.12.2026), deshalb nicht mehr „netto“. Steuerhinweis unter den Angeboten und in der Fußzeile:
Als Kleinunternehmer berechnen wir derzeit keine Umsatzsteuer (§ 19 UStG). Fällt sie später an, kommt sie zum Preis hinzu.

**Title:** Für Partner: Angebote für Hotels und Camp-Anbieter | tri-hotel.de
**Description:** Zeigen Sie Ihr Hotel oder Camp Triathleten, die ihr Trainingslager planen. Kostenloses Profil, Partnerpaket und Vermittlung mit offenen Preisen.

**H1:** Werden Sie Partner. Der Score bleibt unabhängig.
tri-hotel.de vergleicht Hotels und Camps für Triathlon-Trainingslager. Zeigen Sie Ihr Haus oder Ihr Camp den Sportlern, die gerade planen.

*(daneben Beispielprofil, gekennzeichnet mit „Beispiel mit erfundenem Hotel“)*

### Was bieten Sie an?

- **Hotel:** Profil, Analyse und Gruppenanfragen
- **Trainingscamps:** Camp-Termine und Vermittlung
- **Etwas anderes:** Marke, Dienstleister, Region oder Medium

### Angebote für Hotels

Vom kostenlosen Profil bis zur Reportage vor Ort.

**Basisprofil, 0 €**
- Bewertung nach denselben Kriterien wie alle Hotels
- 4 Bilder, Lage und Sportangebot
- Link zu Ihrer Website
- Angaben prüfen und korrigieren lassen
- Login zur Verwaltung Ihres Profils (in Vorbereitung)

Knopf: Profil prüfen lassen

**Premium-Profil, 290 € pro Jahr**
- Hervorgehobener Eintrag in der Hotelliste, als Anzeige gekennzeichnet, Platz unverändert
- Bis zu 20 Bilder und Ihr Hotelvideo
- Angebotsbox für Trainingswochen und Gruppen
- Direktlink zu Ihrer Buchungsseite
- Klick- und Anfragebericht jedes Quartal
- Login zur Verwaltung Ihres Profils (in Vorbereitung)

Als „Premium, bezahltes Profil“ gekennzeichnet. Knopf: Premium anfragen

**Partnerpaket, 390 € pro Jahr** *(hervorgehoben)*
- Alles aus dem Premium-Profil
- Hotel-Analyse als PDF, einzeln 149 €
- Jedes Jahr eine neue Analyse mit Vergleich zum Vorjahr

Kasten: **Gründungspartner: 195 € im ersten Jahr, danach 390 €.** Nur fünf Plätze, bis 30. Juni 2027.
Knopf: Partnerpaket anfragen

Laufzeit 12 Monate, Verlängerung um jeweils 12 Monate, kündbar bis 30 Tage vor Ablauf.

**Einzeln buchen**
- **Gruppenanfragen, 20 € je Anfrage:** Trainingsgruppen ab 6 Personen wählen Ihr Haus auf tri-hotel.de aus und schicken Ihnen ihre Anfrage. Sie antworten direkt. Gründungspartner zahlen zwölf Monate nichts.
- **Hotel-Analyse, 149 € einmalig:** PDF mit Ihrem Score in allen Kriterien, dem Vergleich mit Ihrer Region und den größten Stärken und Schwächen. Nur für Sie, nicht öffentlich.
- **Ausführlicher Bericht, 449 € einmalig:** Vollanalyse, Maßnahmenplan und 60 Minuten Auswertungsgespräch aus Sportler- und Vereinssicht.
- **Vor-Ort-Reportage (Anzeige), ab 590 €, zuzüglich Kost und Logis:** Ein Triathlet testet Ihr Haus und berichtet in Text und Bild. Fließt nicht in den Score ein.

### Angebote für Camp-Anbieter

Ihr Camp steht dort, wo Sportler Hotel und Termin gemeinsam suchen. Der Einstieg kostet nichts.

**Anbieterprofil, 0 €**
- Kurzporträt mit Leistungen und Zielgruppe
- Verknüpfung mit den Hotels, in denen Sie Camps anbieten
- Link zu Ihrer Website
- Login zur Verwaltung Ihres Profils (in Vorbereitung)

Knopf: Profil anlegen lassen

**Camp-Termine, 0 € zum Start**
- Termin, Ort, Leistungen und Preis
- Link direkt zu Ihrer Anmeldung
- Terminpflege durch uns nach Ihrer Meldung

Später 49 € je Camp oder 129 € pro Jahr für alle Termine. Kostenpflichtig wird es erst, wenn wir Klickzahlen aus sechs Monaten vorlegen und Sie zustimmen. Knopf: Termine melden

**Vermittlung, 8 % je Teilnehmer, der bucht** *(hervorgehoben)*
- Anfragen über tri-hotel.de, dazu ein eigener Buchungscode
- Teilnehmer buchen und zahlen direkt bei Ihnen
- Berechnet auf den Camp-Preis ohne Flug, Versicherung und Kurtaxe
- Keine Grundgebühr, keine Exklusivität

Knopf: Vermittlung anfragen

Camps listen wir auch ohne Provisionsvereinbarung.

### Kooperationen

Sie bieten etwas an, das Sportler auf einer Trainingsreise brauchen? Feste Angebote gibt es dafür noch nicht. Schreiben Sie uns, was Sie sich vorstellen, dann entwickeln wir es mit den ersten Partnern.

- **Sportmarken und Ausrüster:** Zum Beispiel Testmaterial in Partnerhotels oder ein Beitrag im Ratgeber.
- **Dienstleister vor Ort:** Radverleih, Radtransport, Guides, Physiotherapie und Trainer.
- **Regionen und Tourismusverbände:** Zum Beispiel Inhalte zu Strecken, Becken und Trainingsbedingungen.
- **Medien, Podcasts und Veranstalter:** Gemeinsame Beiträge, Verlosungen oder Hinweise auf Wettkämpfe.

Knopf: Idee schicken

### Den Score kann niemand kaufen

Partner zahlen für Darstellung, Sichtbarkeit und Zusatzleistungen. Punkte und Rang entstehen für alle nach denselben veröffentlichten Kriterien.

Bezahlte Flächen und hervorgehobene Einträge sind als „Anzeige“ gekennzeichnet. Den Platz im Ranking ändern sie nicht. Bewertungen von Gästen löschen wir nicht gegen Bezahlung.

Link: So entsteht der TriScore

### Häufige Fragen

**Wie viele Besucher hat das Portal?** Es ist noch jung. Sie erhalten unsere aktuellen Besucher- und Klickzahlen, bevor Sie sich entscheiden. Buchungen garantieren wir nicht.

**Verbessert eine Partnerschaft meinen Score?** Nein. Der Score ändert sich nur, wenn sich an Ihrem Haus etwas ändert oder neue Bewertungen dazukommen.

**Wie viel Arbeit macht ein Partnerprofil?** Etwa 20 Minuten. Sie schicken Bilder und Texte, wir bereiten das Profil vor, und Sie geben es frei.

### Unverbindlich anfragen

Daniel Reuland antwortet Ihnen persönlich innerhalb von zwei Werktagen. Oder direkt: [E-MAIL], [TELEFON]

- **Häkchen:** Ich handle als Unternehmer für den genannten Betrieb.
- **Hinweis:** Wir verwenden Ihre Angaben, um Ihre Anfrage zu beantworten. Mehr dazu in der [Datenschutzerklärung].
- **Knopf:** Anfrage senden
- **Danach:** Danke für Ihre Anfrage. Sie erhalten innerhalb von zwei Werktagen eine persönliche Antwort.

**Fußzeile:** Alle Angebote richten sich ausschließlich an Unternehmer (§ 14 BGB). {Steuerhinweis} Kein Angebot beeinflusst Score, Ranking oder Bewertungen.

---

## F. Mailtexte

### P1 Eingang (an den Partner)

**Betreff:** Ihre Anfrage bei tri-hotel.de

Guten Tag {Name},

vielen Dank für Ihre Anfrage für {Unternehmen}. Ich melde mich innerhalb von zwei Werktagen persönlich bei Ihnen, mit einem Vorschlag, der zu Ihnen passt.

{Falls gewählt: Ihr Interesse: Angebot}

Möchten Sie noch etwas ergänzen? Dann antworten Sie einfach auf diese E-Mail.

Freundliche Grüße
Daniel Reuland, tri-hotel.de

### P2 Benachrichtigung (an Daniel)

**Betreff:** Partneranfrage: {Unternehmen} ({Gruppe})

Name, E-Mail, Telefon, Unternehmen mit Ort, Website, Gruppe, Angebot, Herkunft, Nachricht, Link zur Anfrage im Admin. `Reply-To` ist die Adresse des Partners.

---

## G. Abnahme

1. Alle vier Adressen sind erreichbar und zeigen die richtige Auswahl.
2. Von einer Hotelseite aus ist das Hotel im Formular eingetragen, von einem Camp-Profil aus der Anbieter.
3. Eine Testanfrage steht im Admin, und beide Mails kommen an der Testadresse an.
4. In Rangliste, am Score und auf `/triscore` steht kein Partnerhinweis.
5. Seite bei 360 px und am Desktop ohne Querscroll, Formular komplett per Tastatur bedienbar.
6. Alle Preise stimmen mit Abschnitt E überein.
7. `npm test` grün. Deploy erst nach „veröffentlichen“.

---

## H. Offen bei Daniel

**Vor der Veröffentlichung**
- [ ] Texte in E und F freigeben
- [ ] E-Mail-Adresse und Telefonnummer für die Seite
- [ ] Datenschutztext und Löschfrist (12 Monate) prüfen lassen
- [x] Hinweis zur Umsatzsteuer: Kleinunternehmerregelung (28.12.2026)

**Vor dem ersten Angebot an einen Partner**
- [ ] Partner-AGB (`claude/Partner-AGB-Checkliste.md`)
- [ ] Gewerbeanmeldung abgeschlossen (beantragt)
- [ ] Reihenfolge klären: Gruppenanfragen für 20 € gibt es erst, wenn die Vereinsseite live ist und das Hotel eine Vereinbarung hat. Bis dahin das Angebot auf der Partnerseite ausblenden oder als „in Vorbereitung“ zeigen.
