import test from 'node:test';
import assert from 'node:assert/strict';
import { sunPosition, clearSky, RAD } from '../core/solar.js';
import { buildHorizon } from '../core/horizon.js';
import { simulateSeries, hourPower } from '../core/project.js';
import { fitSunMap, sunFactor, cleanMap } from '../core/sunmap.js';

// installation SE réelle un peu moins bonne que le modèle (×0,9) avec une ombre au sud-est que le modèle ignore
function synth() {
  const lat = 45.9, lon = 6.13, arrays = [{ kwc: 1.6, tilt: 45, az: 143.75 }];
  const truth = { lat, lon, arrays, inverterW: 3000, scale: 0.9, horizonFn: buildHorizon({ obstacles: [{ az_from: 120, az_to: 150, el: 20 }] }).fn };
  const weather = [];
  for (let d = 0; d < 365; d++) for (let h = 4; h <= 20; h++) {
    const t = Date.UTC(2026, 0, 1 + d, h), cs = clearSky(sunPosition(t + 1800e3, lat, lon).el), f = d % 3 === 0 ? 0.35 : 1;
    weather.push({ t, ghi: cs.ghi * f, dni: cs.dni * (f === 1 ? 1 : 0.1), dhi: cs.dhi + (1 - f) * 60, temp: 10 });
  }
  return { weather, measured: simulateSeries(truth, weather).map(r => ({ t: r.t, p_w: r.p_w })), install: { lat, lon, arrays, inverterW: 3000 } };
}

test('la carte retrouve une ombre fixe et un rendement plus faible', () => {
  const { weather, measured, install } = synth();
  const r = fitSunMap({ install, measured, weather });
  assert.ok(r.error.after < r.error.before / 2, JSON.stringify(r.error));
  assert.ok(sunFactor(r.map, 135, 12) < 0.6, 'ombre ' + sunFactor(r.map, 135, 12));
  assert.ok(sunFactor(r.map, 200, 30) > 0.85);
  // appliquée au modèle, elle reproduit la mesure à midi
  const w = weather.find(w => w.t === Date.UTC(2026, 5, 2, 11)), m = measured.find(m => m.t === w.t);
  assert.ok(Math.abs(hourPower({ ...install, map: r.map }, w).p_w - m.p_w) < 0.08 * m.p_w);
});

test('trop peu de mesures : aucune carte', () => {
  const { weather, measured, install } = synth();
  const r = fitSunMap({ install, measured: measured.slice(0, 30), weather });
  assert.ok(r.reason);
  assert.equal(r.map, undefined);
});

test('carte enregistrée : valeurs bornées, clés étrangères écartées', () => {
  assert.deepEqual(cleanMap({ kb: 9, cells: { '3_2': 0.5, '__proto__x': 1 } }), { kb: 2, kd: 1, cells: { '3_2': 0.5 } });
  assert.equal(cleanMap(null), null);
});
