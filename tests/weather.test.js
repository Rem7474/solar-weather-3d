import test from 'node:test';
import assert from 'node:assert/strict';
import { fromOpenMeteo, fromNasa, monthChunks, withSatellite, getWeather, memoryCache, RateLimited } from '../core/weather.js';

const om = { hourly: { time: ['2026-12-14T08:00', '2026-12-14T09:00', '2026-12-14T10:00'], shortwave_radiation: [10, 120, null],
  direct_normal_irradiance: [0, 200, null], diffuse_radiation: [10, 40, null], temperature_2m: [-1, 0, 1],
  cloud_cover_low: [0, 0, 0], cloud_cover_mid: [0, 0, 0], cloud_cover_high: [0, 0, 0], precipitation: [0, 0, 0], snowfall: [0, 0, 0] } };

test('Open-Meteo : étiquette de fin d\'heure → début d\'heure, futurs ignorés', () => {
  const r = fromOpenMeteo(om);
  assert.equal(r.length, 2);
  assert.equal(r[0].t, Date.UTC(2026, 11, 14, 7));
  assert.equal(r[1].ghi, 120);
});

test('NASA POWER : -999 ignoré', () => {
  const r = fromNasa({ properties: { parameter: { ALLSKY_SFC_SW_DWN: { '2026060108': 100, '2026060109': -999 }, T2M: { '2026060108': 12 } } } });
  assert.equal(r.length, 1); assert.equal(r[0].temp, 12);
});

test('découpage par mois', () => {
  const c = monthChunks(Date.UTC(2026, 4, 30), Date.UTC(2026, 6, 2));
  assert.deepEqual(c.map(x => x.key), ['2026-05', '2026-06', '2026-07']);
});

test('cache : second appel sans réseau ; 429 quotidien → cache périmé servi', async () => {
  let calls = 0;
  const ok = async () => { calls++; return { ok: true, status: 200, json: async () => om }; };
  const cache = memoryCache(), now = Date.UTC(2027, 0, 1);
  const args = { lat: 45.90, lon: 6.13, startMs: Date.UTC(2026, 11, 14), endMs: Date.UTC(2026, 11, 14), cache, now };
  const a = await getWeather({ ...args, fetchFn: ok });
  await getWeather({ ...args, fetchFn: ok });
  assert.equal(calls, 2); assert.equal(a.length, 2); // archive + satellite, rien au second appel
  const limited = async () => ({ ok: false, status: 429, text: async () => 'Daily API request limit exceeded', headers: new Headers() });
  const b = await getWeather({ ...args, now: now + 40 * 864e5, fetchFn: limited, ttlMs: 0 });
  assert.equal(b.length, 2);
  await assert.rejects(getWeather({ ...args, cache: memoryCache(), fetchFn: limited }), RateLimited);
});

test('erreur 503 passagère : nouvel essai', async () => {
  let n = 0;
  const f = async url => (!url.includes('satellite') && ++n < 3 ? { ok: false, status: 503, text: async () => '' } : { ok: true, status: 200, json: async () => om });
  const r = await getWeather({ lat: 45.9, lon: 6.13, startMs: Date.UTC(2026, 11, 14), endMs: Date.UTC(2026, 11, 14), cache: memoryCache(), now: Date.UTC(2027, 0, 1), fetchFn: f, sleep: async () => {} });
  assert.equal(n, 3); assert.equal(r.length, 2);
});

const sat = { hourly: { time: ['2026-12-14T08:00', '2026-12-14T09:00'], shortwave_radiation: [30, null],
  direct_normal_irradiance: [90, null], diffuse_radiation: [15, null] } };

test('satellite : rayonnement remplacé là où il est mesuré et écoulé', () => {
  const rows = fromOpenMeteo(om);
  const r = withSatellite(rows, sat, Date.UTC(2027, 0, 1));
  assert.deepEqual([r[0].ghi, r[0].dni, r[0].dhi, r[0].temp], [30, 90, 15, -1]);
  assert.equal(r[1].ghi, 120);
  assert.equal(withSatellite(rows, sat, Date.UTC(2026, 11, 14, 7, 30))[0].ghi, 10); // heure en cours
});

test('satellite indisponible : archive seule, puis redemandé', async () => {
  let up = false;
  const f = async url => (url.includes('satellite') && !up ? { ok: false, status: 400 }
    : { ok: true, status: 200, json: async () => (url.includes('satellite') ? sat : om) });
  const args = { lat: 45.9, lon: 6.13, startMs: Date.UTC(2026, 11, 14), endMs: Date.UTC(2026, 11, 14), cache: memoryCache(), fetchFn: f };
  assert.equal((await getWeather({ ...args, now: Date.UTC(2027, 0, 1) }))[0].ghi, 10);
  up = true;
  assert.equal((await getWeather({ ...args, now: Date.UTC(2027, 0, 2) }))[0].ghi, 30);
});

test('mois lu avant sa fin : redemandé une fois terminé, puis gardé', async () => {
  let calls = 0;
  const f = async url => { calls++; return { ok: true, status: 200, json: async () => (url.includes('satellite') ? sat : om) }; };
  const args = { lat: 45.9, lon: 6.13, startMs: Date.UTC(2026, 11, 14), endMs: Date.UTC(2026, 11, 14), cache: memoryCache(), fetchFn: f };
  for (const now of [Date.UTC(2026, 11, 20), Date.UTC(2027, 1, 1), Date.UTC(2027, 2, 1)]) await getWeather({ ...args, now });
  assert.equal(calls, 4); // deux lectures (archive + satellite), rien à la troisième
});
