import test from 'node:test';
import assert from 'node:assert/strict';
import { simulateSeries, energySummary, compareConfigs } from '../core/project.js';
import { invertHour } from '../core/inversion.js';
import { fitOrientation } from '../core/fit.js';
import { clearSky, sunPosition } from '../core/solar.js';

const base = { lat: 45.9000, lon: 6.1300, arrays: [{ kwc: 1.6, tilt: 45, az: 130 }], inverterW: 1460 };
// météo synthétique : une semaine de décembre + une de juin, ciel clair en alternance avec du couvert
function wx() {
  const out = [];
  for (const m of [5, 11]) for (let d = 10; d < 17; d++) for (let h = 0; h < 24; h++) {
    const t = Date.UTC(2026, m, d, h), sp = sunPosition(t + 1800e3, base.lat, base.lon), cs = clearSky(sp.el);
    const f = d % 2 ? 1 : 0.35;
    out.push({ t, ghi: cs.ghi * f, dni: cs.dni * f * f, dhi: cs.ghi * f - cs.dni * f * f * Math.sin(Math.max(sp.el, 0)), temp: m === 5 ? 20 : 0 });
  }
  return out;
}

test('énergie : été > hiver, jour type nul la nuit', () => {
  const s = energySummary(simulateSeries(base, wx()));
  assert.ok(s.monthly['2026-06'] > 2 * s.monthly['2026-12']);
  assert.equal(s.typical_day_w[0], 0);
});

test('comparaison : un pan plat produit moins en hiver qu\'un pan à 45°', () => {
  const r = compareConfigs([{ name: '45', install: base }, { name: 'plat', install: { ...base, arrays: [{ kwc: 1.6, tilt: 0, az: 180 }] } }],
    wx().filter(w => new Date(w.t).getUTCMonth() === 11));
  assert.ok(r[0].total_kwh > r[1].total_kwh);
});

test('inversion : ciel clair → kt ≈ 1 ; moitié de puissance → nuages', () => {
  const t = Date.UTC(2026, 11, 14, 11);
  const sp = sunPosition(t + 1800e3, base.lat, base.lon);
  assert.ok(sp.el > 0.1);
  const full = invertHour({ ...base, inverterW: 0 }, t, 0, 0);
  assert.equal(full.reliable, true);
  const sim = simulateSeries({ ...base, inverterW: 0 }, [{ t, ghi: clearSky(sp.el).ghi, dni: clearSky(sp.el).dni, dhi: clearSky(sp.el).dhi, temp: 0 }])[0].p_w;
  const a = invertHour({ ...base, inverterW: 0 }, t, sim, 0), b = invertHour({ ...base, inverterW: 0 }, t, sim / 2, 0);
  assert.ok(Math.abs(a.kt - 1) < 0.01); assert.ok(b.cloud > a.cloud);
  assert.equal(invertHour(base, Date.UTC(2026, 11, 14, 1), 0).reason, 'nuit');
});

test('ajustement : retrouve 45° / 130° sur données synthétiques écrêtées', () => {
  const w = wx(), truth = { ...base };
  const measured = simulateSeries(truth, w).map(r => ({ t: r.t, p_w: r.p_w }));
  const fit = fitOrientation({ install: base, measured, weather: w, tilts: [25, 35, 45, 55], azs: [110, 130, 150, 180] });
  assert.equal(fit.best.tilt, 45); assert.equal(fit.best.az, 130);
  // décalage d'une heure détecté
  const shifted = measured.map(m => ({ t: m.t + 3600e3, p_w: m.p_w }));
  const f2 = fitOrientation({ install: base, measured: shifted, weather: w, tilts: [45], azs: [130], shifts: [-1, 0, 1] });
  assert.equal(f2.best.shift, -1);
});
