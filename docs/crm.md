# CRM in tri-hotel

Entscheidung Daniel, 23.12.2026: Das CRM zieht aus dem Hub danielreuland.com nach tri-hotel um. Gründe: getrennte
Datenverarbeitung und ein möglicher späterer Verkauf. Vorlage für die Oberfläche: `docs/mockup-crm-pipeline.html`.

## Aufbau

- **Betrieb** (`crm_companies`) ist die Hauptseite: eine Betriebsart, beliebig viele Kontakte, ein Pipeline-Status.
  Betriebe zu Objekten und Camp-Anbietern entstehen und ändern sich per Datenbank-Trigger mit „Inhalte“.
- **Betriebsarten** (`crm_kinds`) sind im Admin erweiterbar. Nur Arten mit `source` haben eine Pipeline, alle anderen ein
  Feld „Nächster Schritt“.
- **Kontakte** (`crm_contacts`) gehören zu genau einem Betrieb. Wer eine Anfrage beantwortet oder per Mail schreibt, wird
  automatisch eingetragen. Vorhandene Angaben überschreibt das nie, eine Einwilligung schon gar nicht.
- **Pipelines** sind nur Ansichten. Regeln: `src/lib/crm-pipelines.js` (reine Funktionen, `test/crm-pipelines.test.js`).

## Stufen

Vorrang: Partner, Abgemeldet, dann die höchste erreichte Stufe. Ein Partner bleibt auch nach einer Abmeldung Partner, die
E-Mail-Sperre bleibt sichtbar.

| Pipeline Hotel | Bedingung | Nächster Schritt |
|---|---|---|
| Qualifiziert | live, nichts bestätigt | je nach Lage: Adresse suchen/prüfen, Anfrage entwerfen, Entwurf freigeben, Antwort abwarten, Antworten übernehmen, Mail bearbeiten |
| Verifiziert | mindestens eine Angabe mit Vertrauensstufe 1 | Fotos anfragen |
| Bilder | mindestens ein freigegebenes, gültiges Foto des Betriebs | Kooperation ansprechen (nur mit Einwilligung) |
| Partner | Vereinbarung mit Datum und Nachweis | betreuen, Wiedervorlage nach 12 Monaten |
| Ohne Rückmeldung | Anfrage abgelaufen, keine Antwort, nicht unzustellbar | nach 6 Monaten einmal neu anfragen |
| Abgemeldet | Abmeldelink oder Eintrag im Admin | keiner |

| Pipeline Camp-Anbieter | Bedingung | Nächster Schritt |
|---|---|---|
| Gelistet | Profil aktiv | Angaben prüfen lassen oder Adresse suchen |
| Kontaktiert | Kontakt eingetragen | nach 7 Tagen nachfassen |
| Verifiziert | Bestätigung eingetragen | Anfrageformular anbieten |
| Testphase | Anfrageformular aktiv, keine Vergütungsvereinbarung | nach 3 Anfragen Bilanz ziehen |
| Partner | Vereinbarung mit Datum und Nachweis | abrechnen, Wiedervorlage nach 12 Monaten |
| Ohne Rückmeldung | 30 Tage nach dem letzten Kontakt keine Antwort | nach 6 Monaten neu ansprechen |
| Abgemeldet | Eintrag im Admin | keiner |

Die Werbemail zu Kooperationen ist gesperrt, bis die Rechtsprüfung (B-50/B-56) abgeschlossen ist. Danach
`CRM_MARKETING_RELEASED=true` in der `.env` setzen. Das ändert nur die Anzeige, verschickt wird dadurch nichts.

## Datenschutz

- Abmeldung gilt für den ganzen Betrieb: alle bekannten Adressen gesperrt, alle Werbe-Einwilligungen beendet.
- Widerspruch einer Person sperrt ihre Adresse dauerhaft, auch wenn der Betrieb seine Abmeldung aufhebt.
- Sperrliste `crm_suppressions` enthält nur den SHA-256 der Adresse und wird bei jedem Versand geprüft (`mailer.optedOut`).
- Auskunft (Art. 15) und Löschen (Art. 17) auf der Seite des Kontakts. Mails, Anfragen und Einwilligungsnachweise haben
  eigene Löschfristen (`services/retention.js`) und bleiben beim Löschen des Kontakts bestehen.
- Löschprüfung: Kontakte → „Löschen prüfen“ (12 Monate nach Ausscheiden, 24 Monate ohne Kontakt und Vereinbarung).

## Umzug (jeder Schritt mit Daniels ausdrücklicher Freigabe)

1. ✅ 23.12.2026: Deploy von tri-hotel mit Migration 147. Der Hub läuft weiter und bekommt weiter Ereignisse.
2. ✅ 23.12.2026 (26 Kontakte, 12 mit Einwilligung, ohne Abweichung): Import auf dem Server: erst Probelauf, dann speichern. Liest den Hub nur, gibt keine Namen oder Adressen aus.
   `HUB_DATABASE_URL=… node scripts/import-hub-crm.js`, danach mit `--apply`.
3. Prüfen: Zahlen im CRM gegen den Hub (Stand 23.12.2026: 26 Kontakte, davon 12 mit Einwilligung, 1 Sperre).
4. ✅ 23.12.2026: Verbindung trennen: `HUB_EVENTS_URL` und `HUB_EVENTS_SECRET` leeren, Schlüssel `hub` aus `INTERNAL_API_KEYS` entfernen.
   Der Hinweis auf danielreuland.com in der Datenschutzerklärung verschwindet dann von selbst.
5. danielreuland.com wieder als einfache Seite ausliefern, Hub-Datenbank verschlüsselt sichern, dann löschen.
6. Danach im Code entfernen: Zustellung in `hub-events.js`, `routes/internal.js`, `docs/internal-api*`.

### Hub abschalten (Plan 27.12.2026)

Befund 27.12.: 26 Kontakte, 12 Einwilligungen und 1 Sperre sind hier; seit 23.12. kommt im Hub nichts mehr an. Nur dort liegen noch
290 automatische Vermerke, 12 automatisch angelegte „Interessiert“-Einträge und das Änderungsprotokoll, nichts von Hand Gepflegtes.
Jeder Schritt mit eigener Freigabe von Daniel:

1. ✅ 27.12.2026: **Statische Seite live** (`static-sites/danielreuland.com/`), Hub-App aus PM2 entfernt, Sicherung der nginx-Datei
   `/root/danielreuland.com.nginx.bak-202612272108`. So ging es:
   Dateien hochladen (`static-sites/README.md`), vorhandene nginx-Datei nach `/root/` sichern, `nginx.conf` nach
   `/etc/nginx/sites-available/danielreuland.com` kopieren, `nginx -t && systemctl reload nginx`. Prüfen: `/`, `/impressum`, `/datenschutz` 200,
   `/admin` und `/internal/v1/events` 404, www → ohne www. Erst danach `pm2 stop danielreuland-com && pm2 delete danielreuland-com && pm2 save`
   (nur stoppen reicht nicht: der Server-Wächter meldet gestoppte Apps).
   Zurück: gesicherte nginx-Datei einspielen, App wie in `docs/deploy.md` des Hub-Repos mit PM2 starten.
2. **Eine Woche beobachten** (bis 03.01.2027), Datenbank `danielreuland` bleibt unverändert.
3. **Sichern:** Dump verschlüsseln (Passwort nur bei Daniel), Wiederherstellung testen. Vorschlag: bis 31.03.2027 aufbewahren.
4. **Löschen:** Datenbank und Rolle `danielreuland`, `/var/www/danielreuland-com`, `/root/danielreuland-com.env.bak-…`. Die täglichen
   Server-Backups enthalten die Datenbank noch etwa 14 Tage, Kopien außer Haus gesondert prüfen. In der Google Cloud Console nur die
   Weiterleitungsadresse von danielreuland.com entfernen – der OAuth-Client wird von tri-hotel mitbenutzt.
5. **Code aufräumen** (Schritt 6 oben); `hub-events.js` bleibt teilweise, weil das CRM seine Ereignisse darüber bekommt.

Für einen Verkauf außerdem offen: eigener Google-OAuth-Client (heute mit dem Hub geteilt), gemeinsamer Server mit triprep,
fitnessracing-hotel.de in derselben Datenbank, Übergang von Kontakten und Einwilligungen (Kanzlei).

### Postanschriften (29.12.2026)

Anlass: Briefe an Hotels (B-50). Jeder Betrieb hat Straße, Postleitzahl, Ort der Anschrift, Fundstelle und Prüfdatum. Zustände: fehlt, unvollständig,
ungeprüft, geprüft; Filter in der Liste „Betriebe“. Recherchierte Vorschläge für 51 veröffentlichte Hotels stehen in
`db/seeds/postal-addresses-2026-12-29.tsv`, je mit Fundstelle (überwiegend Hotelwebsite, sonst Reiseportal). Einspielen nach Migration 153:

1. Probelauf: `node scripts/import-postal-addresses.js db/seeds/postal-addresses-2026-12-29.tsv`
2. Speichern: dasselbe mit `--apply`. Geprüfte Anschriften bleiben unberührt, die Vorschläge gelten als ungeprüft.
