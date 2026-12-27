const test = require('node:test');
const assert = require('node:assert/strict');
const stations = require('../src/services/stations');
const regionGuide = require('../src/services/region-guide');

test('stations.isdWindKmh: METAR/SYNOP mit gültiger Qualität, Sondermeldungen und Fehlwerte nicht', () => {
  assert.equal(stations.isdWindKmh({ REPORT_TYPE: 'FM-15', WND: '040,1,N,0050,1' }), 18);
  assert.equal(stations.isdWindKmh({ REPORT_TYPE: 'FM-12', WND: '999,9,C,0000,1' }), 0, 'Windstille zählt');
  assert.equal(stations.isdWindKmh({ REPORT_TYPE: 'FM-16', WND: '040,1,N,0050,1' }), null, 'SPECI nicht');
  assert.equal(stations.isdWindKmh({ REPORT_TYPE: 'FM-15', WND: '040,1,N,9999,9' }), null);
  assert.equal(stations.isdWindKmh({ REPORT_TYPE: 'FM-15', WND: '040,1,N,0050,3' }), null, 'fragliche Qualität nicht');
});

// n Tage im Monat (Jahr 2024), je Tag 24 Meldungen mit speed m/s
function hourly(month, days, speed, windyDays = 0) {
  const rows = [];
  for (let d = 1; d <= days; d++) {
    for (let h = 0; h < 24; h++) {
      const v = d <= windyDays && h === 12 ? 12 : speed; // 12 m/s = 43,2 km/h
      rows.push({ REPORT_TYPE: 'FM-15', DATE: `2024-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00`, WND: `090,1,N,${String(v * 10).padStart(4, '0')},1` });
    }
  }
  return rows;
}

test('stations.aggregateWind: Mittel der Tagesmittel, Starkwindtage auf den Monat hochgerechnet, zu wenige Tage -> null', () => {
  const rows = [...hourly(7, 31, 5, 0), ...hourly(7, 31, 5, 0).map((r) => ({ ...r, DATE: r.DATE.replace('2024', '2023') })), ...hourly(1, 20, 5)];
  const m = stations.aggregateWind(rows);
  assert.equal(m[6].wind_kmh, 18);
  assert.equal(m[6].windy_days, 0);
  assert.equal(m[6].days, 62);
  assert.equal(m[0].wind_kmh, null, 'nur 20 Tage im Januar');
  const windy = stations.aggregateWind([...hourly(8, 31, 5, 10), ...hourly(8, 31, 5, 10).map((r) => ({ ...r, DATE: r.DATE.replace('2024', '2023') }))]);
  assert.equal(windy[7].windy_days, 10, '10 von 31 Tagen mit Stundenmittel ≥ 40 km/h');
  const sparse = stations.aggregateWind(hourly(3, 31, 5).filter((r, i) => i % 6 === 0).concat(hourly(3, 31, 5).filter((r, i) => i % 6 === 0).map((r) => ({ ...r, DATE: r.DATE.replace('2024', '2023') }))));
  assert.equal(sparse[2].wind_kmh, null, 'nur 4 Meldungen je Tag -> kein Tagesmittel');
});

test('stations.aggregateRain: Anteil der Tage mit ≥ 1 mm × Tage des Monats; fehlende Werte zählen nicht', () => {
  const rows = [];
  for (const y of [2023, 2024]) for (let d = 1; d <= 30; d++) rows.push({ DATE: `${y}-11-${String(d).padStart(2, '0')}`, PRCP: d <= 6 ? '2.5' : d === 7 ? '0.8' : '0' });
  rows.push({ DATE: '2024-11-30', PRCP: '' });
  const m = stations.aggregateRain(rows);
  assert.equal(m[10].rain_days, 6, '0,8 mm zählt nicht');
  assert.equal(m[10].days, 60);
  assert.equal(m[0].rain_days, null);
});

test('stations: Zeitraum wie beim Modellklima, Stationsname lesbar, Quellenhinweis', () => {
  assert.deepEqual(stations.period(new Date('2026-11-03')), { start: '2023-01-01', end: '2025-12-31', label: '2023–2025' });
  assert.equal(stations.titleCase('LAS PALMAS DE GRAN CANARIA GAN, SP'), 'Las Palmas De Gran Canaria Gan');
  assert.equal(stations.titleCase('TENERIFE SUR, SP'), 'Tenerife Sur');
  assert.equal(stations.stationText({ name: 'Tenerife Sur', distance_km: 12.5, period: '2023–2025' }), 'Messstation Tenerife Sur (12,5 km, 2023–2025)');
  assert.equal(stations.stationText(null), null);
});

test('region-guide.climatePointNote: nennt die Messstationen für Wind und Regen', () => {
  const st = { name: 'Lanzarote', distance_km: 3.2, period: '2023–2025' };
  const both = regionGuide.climatePointNote({ climate_point: { source: 'hotels', place: 'Costa Teguise', elevation_m: 20 }, wind_station: st, rain_station: st });
  assert.match(both, /Wind und Regentage gemessen an der Wetterstation Lanzarote \(3,2 km, 2023–2025\)/);
  const none = regionGuide.climatePointNote({ climate_point: { source: 'hotels' } });
  assert.ok(!/Wetterstation/.test(none));
});

test('stations.withWind: Starkwind der Region zählt für die beste Reisezeit in Liste und Vergleich wie auf der Objektseite', () => {
  const seo = require('../src/lib/seo');
  const formula = { best_time: { metric: 'avg_high_c', min: 16, max: 28, limits: [{ metric: 'windy_days', max: 12 }] } };
  const climate = [6, 7, 8].map((month) => ({ month, avg_high_c: 27 }));
  const wind = [{ month: 6, wind_kmh: 24, windy_days: 9 }, { month: 7, wind_kmh: 30, windy_days: 19 }];
  assert.deepEqual(seo.bestMonths(formula, stations.withWind(climate, wind)), [6, 8], 'Juli zu windig, August ohne Messwert bleibt');
  assert.deepEqual(seo.bestMonths(formula, stations.withWind(climate, null)), [6, 7, 8], 'ohne Station wie bisher');
  assert.equal(climate[0].windy_days, undefined, 'Eingabe bleibt unverändert');
});

// Datenbank und NOAA ersetzen: gewählte Station bleibt bei der Neuberechnung, zu wenige Messwerte ändern nichts
test('stations: von Hand gewählte Station bleibt bei der Aktualisierung (B-34)', async (t) => {
  const db = require('../src/db');
  const ref = { id: 'isd:1', name: 'Hafen', distance_km: 9, period: '2020–2022', manual: true };
  const saved = [];
  t.mock.method(db, 'one', async (sql) => {
    if (/FROM regions/.test(sql)) return { wind_station: ref, rain_station: null };
    return { id: 'isd:1', source: 'isd', code: '1', name: 'HAFEN, SP', lat: 39.5, lng: 2.7, period: '2023–2025' };
  });
  t.mock.method(db, 'many', async () => []);
  t.mock.method(db, 'query', async (sql, params) => { if (/UPDATE regions/.test(sql)) saved.push(params); return { rows: [] }; });
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ results: [] }) }));
  const region = { id: 'r1', lat: 39.6, lng: 2.7, radius_km: 50 };
  const text = await stations.updateRegion(region);
  const wind = JSON.parse(saved[0][1]);
  assert.equal(wind.id, 'isd:1');
  assert.equal(wind.manual, true);
  assert.equal(wind.period, '2023–2025');
  assert.ok(wind.distance_km > 10 && wind.distance_km < 12, 'Entfernung zum Klimapunkt neu berechnet');
  assert.match(text, /Hafen/);
  await assert.rejects(stations.setRegionStation(region, 'wind', 'isd:99'), /nicht im Umkreis/);
  assert.equal(saved.length, 1, 'Fehler ändert die Zuordnung nicht');
});
