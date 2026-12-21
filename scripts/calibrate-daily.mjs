// Étalonnage sur moyennes journalières : node scripts/calibrate-daily.mjs <daily.json> --lat --lon [--terrain f --map f]
// daily.json : { segments:[{start:'YYYY-MM-DD', mean_w:[...]}] } = puissance moyenne d'UN canal (W) ; --channels N (défaut 4), --cap W par canal (défaut 365)
import fs from 'node:fs';
import { getWeather } from '../core/weather.js';
import { hourPower } from '../core/project.js';
import { buildHorizon } from '../core/horizon.js';

const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const lat = +arg('lat'), lon = +arg('lon'), cap = +arg('cap', 365), kwcCh = +arg('kwc', 0.4);
const daily = JSON.parse(fs.readFileSync(process.argv[2]));
const horizon = arg('terrain') ? buildHorizon({ terrain: JSON.parse(fs.readFileSync(arg('terrain'))), map: arg('map') ? JSON.parse(fs.readFileSync(arg('map'))) : null }) : null;

const cacheDir = arg('cache', 'local/wxcache'); fs.mkdirSync(cacheDir, { recursive: true });
const cache = { get: k => { try { return JSON.parse(fs.readFileSync(`${cacheDir}/${k.replace(/[^\w.-]/g, '_')}.json`)); } catch {} }, set: (k, v) => fs.writeFileSync(`${cacheDir}/${k.replace(/[^\w.-]/g, '_')}.json`, JSON.stringify(v)) };

// jours locaux Europe/Paris → intervalle UTC
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
const localDay = t => fmt.format(new Date(t));
const days = [];
for (const s of daily.segments) { let d = Date.parse(s.start + 'T12:00:00Z'); for (const m of s.mean_w) { days.push({ date: new Date(d).toISOString().slice(0, 10), mean: m }); d += 864e5; } }
const wx = await getWeather({ lat, lon, startMs: Date.parse(days[0].date) - 864e5, endMs: Date.parse(days.at(-1).date) + 864e5, cache });
const byDay = new Map();
for (const w of wx) { const k = localDay(w.t + 1800e3); (byDay.get(k) || byDay.set(k, []).get(k)).push(w); }

function model(tilt, az, { shade = true, eff = 0.82 } = {}) {
  const inst = { lat, lon, arrays: [{ kwc: kwcCh, tilt, az }], inverterW: cap, eff, horizonFn: shade && horizon ? horizon.fn : null };
  return d => (byDay.get(d) || []).reduce((s, w) => s + hourPower(inst, w).p_w, 0) / 24; // W moyens sur 24 h
}
const valid = days.filter(d => d.mean > 1 && d.mean < 200 && byDay.get(d.date)?.length >= 22); // hors jours hors-ligne ou capteur figé
const stats = (f, set = valid) => {
  const x = set.map(d => f(d.date)), y = set.map(d => d.mean), n = x.length;
  const mx = x.reduce((a, b) => a + b) / n, my = y.reduce((a, b) => a + b) / n;
  let sxy = 0, sxx = 0, syy = 0, se = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; se += (x[i] - y[i]) ** 2; }
  return { n, r: sxy / Math.sqrt(sxx * syy), bias: x.reduce((a, b) => a + b) / y.reduce((a, b) => a + b) - 1, rmse: Math.sqrt(se / n) };
};
const pct = v => (v * 100).toFixed(1) + ' %';
const show = (name, s) => console.log(`${name.padEnd(34)} n=${s.n}  r=${s.r.toFixed(3)}  biais=${pct(s.bias)}  RMSE=${s.rmse.toFixed(1)} W`);

const tilt = +arg('tilt', 45), az = +arg('az', 130);
console.log(`Jours retenus : ${valid.length}/${days.length} (exclus : hors ligne, capteur figé, météo incomplète)`);
show(`${tilt}°/${az}° sans masque`, stats(model(tilt, az, { shade: false })));
if (horizon) show(`${tilt}°/${az}° avec masque d'horizon`, stats(model(tilt, az)));
const seasons = { 'été (juin-août)': d => /^2026-0[6-8]/.test(d.date), 'automne (sept-nov)': d => /^2026-(09|10|11)/.test(d.date), 'décembre': d => d.date.startsWith('2026-12') };
for (const [n, f] of Object.entries(seasons)) { const set = valid.filter(f); if (set.length > 3) show('  ' + n, stats(model(tilt, az), set)); }

console.log('\nGrille orientation/inclinaison (avec masque, rendement ajustable) — classement par RMSE journalier');
const rows = [];
for (let t = 20; t <= 70; t += 5) for (let a = 90; a <= 220; a += 10) {
  const m = model(t, a); // échelle optimale (moindres carrés sur jours non écrêtés)
  let sxy = 0, sxx = 0; for (const d of valid) { const x = m(d.date); if (d.mean < 0.9 * cap / 3) { sxy += x * d.mean; sxx += x * x; } }
  const k = sxx ? sxy / sxx : 1, set = valid, se = set.reduce((s, d) => s + (Math.min(k * m(d.date) * 1, cap) - d.mean) ** 2, 0);
  rows.push({ t, a, k, rmse: Math.sqrt(se / set.length), ...stats(m) });
}
rows.sort((p, q) => p.rmse - q.rmse);
for (const r of rows.slice(0, 8)) console.log(`${String(r.t).padStart(3)}° / ${String(r.a).padStart(3)}°  échelle=${r.k.toFixed(2)}  RMSE=${r.rmse.toFixed(1)} W  r=${r.r.toFixed(3)}`);
