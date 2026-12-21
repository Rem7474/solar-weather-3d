// node scripts/compare-day.mjs <hourly.json> --lat --lon [--terrain --map] [--tilt --az]
// hourly.json : { "<ISO début d'heure UTC>": W_mesurés_par_canal, ... } ; compare à la simulation par canal (0,4 kWc, écrêtage 365 W)
import fs from 'node:fs';
import { getWeather } from '../core/weather.js';
import { hourPower } from '../core/project.js';
import { buildHorizon } from '../core/horizon.js';
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
const lat = +arg('lat'), lon = +arg('lon'), tilt = +arg('tilt', 45), az = +arg('az', 130), cap = +arg('cap', 365);
const meas = JSON.parse(fs.readFileSync(process.argv[2]));
const ts = Object.keys(meas).map(k => Date.parse(k)).sort((a, b) => a - b);
const horizon = arg('terrain') ? buildHorizon({ terrain: JSON.parse(fs.readFileSync(arg('terrain'))), map: arg('map') ? JSON.parse(fs.readFileSync(arg('map'))) : null }) : null;
const cache = { get: () => undefined, set: () => {} };
const wx = await getWeather({ lat, lon, startMs: ts[0] - 864e5, endMs: ts.at(-1), cache });
const by = new Map(wx.map(w => [w.t, w]));
const inst = shade => ({ lat, lon, arrays: [{ kwc: 0.4, tilt, az }], inverterW: cap, horizonFn: shade ? horizon.fn : null });
console.log('heure UTC   mesuré  sans masque  avec masque   GHI   élév.');
for (const t of ts) {
  const w = by.get(t); if (!w) continue;
  const a = hourPower(inst(false), w), b = horizon ? hourPower(inst(true), w) : a;
  const m = meas[new Date(t).toISOString().slice(0, 16)] ?? meas[new Date(t).toISOString()];
  console.log(`${new Date(t).toISOString().slice(5, 16)}  ${String(Math.round(m)).padStart(6)}  ${String(Math.round(a.p_w)).padStart(10)}  ${String(Math.round(b.p_w)).padStart(11)}  ${String(Math.round(w.ghi)).padStart(5)}  ${(a.el / Math.PI * 180).toFixed(0).padStart(5)}°`);
}
