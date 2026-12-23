# Anfragen zu Live-Preisen und Reisedaten im Link (KI-Suche)

Entwürfe vom 23.12.2026, noch nicht verschickt. Absender: Daniel Reuland, `daniel@tri-hotel.de`.

**Vor dem Versand:** `[Besucher/Monat]` aus Plausible ersetzen oder den Satz streichen.

| Reihenfolge | Anbieter | Weg | Sprache |
|---|---|---|---|
| 1 | trivago | mcp.support@trivago.com, zusätzlich über Awin an das Programm 105923 | Englisch |
| 2 | CHECK24 | affiliates@check24.net | Deutsch |
| 3 | KAYAK | Formular auf https://affiliates.kayak.com/apis | Englisch |
| 4 | Stay22 | Warteliste bzw. Antragsformular, verlinkt auf https://dev.stay22.com/docs/api | Englisch |
| 5 | Expedia und Hotels.com | Programm-Team über CJ (Advertiser 5289015 und 5275606) | Englisch |
| 6 | Booking.com | Programm-Team über CJ | Englisch |

## 1. trivago

Betreff: Using trivago MCP on a hotel website – permission and Awin tracking

```
Hello,

my name is Daniel Reuland. I run tri-hotel.de, an independent German website that ranks hotels for triathlon training camps. We list around 110 hotels and are already a trivago affiliate through Awin (programme 105923, publisher ID 3127993). We have about [Besucher/Monat] visitors per month.

We are planning a search where visitors describe their trip in their own words, for example "Canary Islands or Mallorca, with a pool, April 2027". Our own database selects the matching hotels. We would then like to show current prices for those hotels and link to trivago.

Your trivago MCP looks like a good fit. Before we build anything, could you please tell us:

1. May we call trivago MCP from our server and show the results on our public, commercial website?
2. May we display specific prices, and if so, with what attribution, date or disclaimer? We understand that you may not want AI services to quote trivago prices. Does that apply here?
3. Can clicks be tracked through our existing Awin account, so that they are eligible for commission?
4. Can we query a specific hotel by its trivago ID, with travel dates and number of guests?
5. Are there rate limits or caching rules?
6. If MCP is not intended for this, is there another API for affiliates?

Separately: may we add travel dates and guest numbers to our existing Awin deep links?

Our ranking is based only on verified hotel facts. Affiliate links never influence it and are always labelled as advertising.

Kind regards
Daniel Reuland
Founder, tri-hotel.de
```

## 2. CHECK24

Betreff: Partner-ID 1179734: Reisedaten im Link und Preise für Pauschalreisen

```
Guten Tag,

ich bin Daniel Reuland und betreibe tri-hotel.de, ein unabhängiges Ranking von Hotels für Triathlon-Trainingslager. Wir verlinken bereits über Ihr Partnerprogramm auf Pauschalreisen (Partner-ID 1179734). Im Monat haben wir etwa [Besucher/Monat] Besucher.

Wir planen eine Suche, in der Besucher ihre Reise frei beschreiben, zum Beispiel „Kanaren oder Mallorca, mit Pool, im April 2027“. Unsere Datenbank wählt die passenden Hotels aus, gebucht wird bei Ihnen.

Dazu habe ich vier Fragen:

1. Dürfen wir Reisezeitraum, Reisedauer, Personenzahl und Abflughafen an unsere Links zu einem Hotel anhängen? Welche Parameter sind dafür vorgesehen?
2. Gibt es für Partner eine Schnittstelle oder einen Datenfeed mit aktuellen Preisen und Verfügbarkeiten je Hotel?
3. Falls ja: Dürfen wir den Preis („ab … €“) in unserer Trefferliste zeigen, auch neben Links zu anderen Anbietern? Welche Angaben müssen dabei stehen?
4. Falls nein: Lässt sich Ihr Vergleichsrechner für Pauschalreisen mit einem bestimmten Hotel und Reisedaten vorbelegen?

Unsere Reihenfolge beruht nur auf geprüften Fakten zum Hotel. Partnerlinks haben darauf keinen Einfluss und sind als Werbung gekennzeichnet.

Viele Grüße
Daniel Reuland
Gründer, tri-hotel.de
```

## 3. KAYAK

Text für das Formularfeld zum Projekt:

```
tri-hotel.de is an independent German website that ranks around 110 hotels for triathlon training camps, mainly in Europe. We have about [Besucher/Monat] visitors per month.

We are planning a search where visitors describe their trip in their own words. An AI model turns the request into filters, and our own database selects the hotels. We would like to use your Hotels API to show current prices and availability for these hotels and send visitors to KAYAK to book.

Our questions:
1. Is the Hotels API open to a specialised site of our size, and is there a minimum traffic requirement?
2. Can we query specific hotels by ID, with travel dates and number of guests?
3. May we show KAYAK prices next to affiliate links to other booking sites?
4. Are there restrictions on using the API together with an AI-based search? The AI would not need to process your prices.
5. What are the commission model, any fees, the rate limits and the caching rules?
6. Do you cover the German market with prices in euros?

We would be glad to start with sandbox access.
```

## 4. Stay22

Betreff bzw. Text für das Antragsformular: Travel API access for tri-hotel.de

```
Hello,

my name is Daniel Reuland. I run tri-hotel.de, an independent German website that ranks around 110 hotels for triathlon training camps. We have about [Besucher/Monat] visitors per month.

We would like to use your Travel API to show live prices for hotels selected by our own database. The integration would run on our server, without scripts on our pages. Your documentation says that new sign-ups are paused, so please add us to the waitlist.

In the meantime, could you please tell us:

1. When do you expect to accept new partners, and what are the approval criteria?
2. Which suppliers would be available to us for the German market, with prices in euros?
3. May we show prices from several suppliers for the same hotel side by side?
4. We already work with Booking.com, Expedia and Hotels.com through CJ. Can we use Stay22 in parallel?
5. What commission would we receive?
6. Do you offer a data processing agreement under the GDPR, and where is data processed?

Kind regards
Daniel Reuland
Founder, tri-hotel.de
```

## 5. Expedia und Hotels.com (über CJ)

Betreff: Adding travel dates to the destination URL of our CJ deep links

```
Hello,

my name is Daniel Reuland. I run tri-hotel.de, an independent German website that ranks hotels for triathlon training camps. We promote Expedia (advertiser 5289015) and Hotels.com (advertiser 5275606) through CJ. Our CJ website ID is 101907930.

We currently use CJ deep links to individual hotel pages. We would like to pass on the travel dates and number of guests that a visitor has entered on our site, so that your hotel page opens with them already filled in.

Only the destination URL inside the CJ link would change. The CJ click URL, our IDs and the SID format would stay the same. Example of a destination URL:

https://www.expedia.de/h1786689.Hotel-Information?chkin=2027-04-17&chkout=2027-04-24&rm1=a2

Could you please confirm:

1. Is this allowed under your programme terms?
2. Are chkin, chkout and rm1 the correct parameters for both Expedia and Hotels.com?
3. Will tracking and commission work as before?

Kind regards
Daniel Reuland
Founder, tri-hotel.de
```

## 6. Booking.com (über CJ)

Betreff: Adding travel dates to the destination URL of our CJ deep links

```
Hello,

my name is Daniel Reuland. I run tri-hotel.de, an independent German website that ranks hotels for triathlon training camps. We promote Booking.com (DACH) through CJ. Our CJ website ID is 101907930.

We currently use CJ deep links to individual hotel pages. We would like to pass on the travel dates and number of guests that a visitor has entered on our site, so that your hotel page opens with them already filled in.

Only the destination URL inside the CJ link would change. The CJ click URL, our IDs and the SID format would stay the same. Example of a destination URL:

https://www.booking.com/hotel/es/zafiro-palace-alcudia.de.html?checkin=2027-04-17&checkout=2027-04-24&group_adults=2&no_rooms=1

Could you please confirm:

1. Is this allowed under your programme terms?
2. Are these the correct parameters?
3. Will tracking and commission work as before?

Kind regards
Daniel Reuland
Founder, tri-hotel.de
```

## Test: Reisedaten in der Zieladresse (23.12.2026)

17.–24. April 2027, 2 Personen. Das Muster gilt je Anbieter, nicht je Hotel.

| Anbieter | Parameter | Ergebnis |
|---|---|---|
| Expedia | `chkin`, `chkout`, `rm1=a2` | übernommen, direkt und über den CJ-Link (Daniel, 1 Hotel) |
| Booking.com | `checkin`, `checkout`, `group_adults`, `no_rooms` | übernommen (2 Hotels, nur Zieladresse) |
| hotel.de | `startDateDay/Month/Year`, `endDateDay/Month/Year`, `rooms`, `numberOfAdults[0]`, `type[0]` | Daten übernommen (2 Hotels, nur Zieladresse) |
| CHECK24 | `c24pp_departure_date`, `c24pp_return_date` | Daten übernommen, aber allgemeine Suche statt Hotel – auch ohne Reisedaten; im normalen Browser nachprüfen |
| trivago | `;dr-JJJJMMTT-JJJJMMTT` | ignoriert (1 Hotel, 2 Zeiträume) |
| Hotels.com, FeWo-direkt | – | nicht getestet |

## Antworten

| Anbieter | Verschickt am | Antwort | Ergebnis |
|---|---|---|---|
| trivago | | | |
| CHECK24 | | | |
| KAYAK | | | |
| Stay22 | | | |
| Expedia und Hotels.com | | | |
| Booking.com | | | |
