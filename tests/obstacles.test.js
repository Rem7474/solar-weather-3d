import test from 'node:test';
import assert from 'node:assert/strict';
import { raiseHorizon, cleanObstacles, cleanCalibration } from '../core/obstacles.js';
import { buildHorizon } from '../core/horizon.js';
import { autoCalibrate } from '../core/autocal.js';
import { simulateSeries, hourPower } from '../core/project.js';
import { clearSky, sunPosition, RAD } from '../core/solar.js';

test('secteur : relève l\'horizon, passe par le nord, bords adoucis', () => {
  const out = raiseHorizon(new Float32Array(360), [{ az_from: 350, az_to: 10, el: 20 }]);
  assert.ok(out[0] > 19 * RAD && out[355] > 19 * RAD && out[10] > 19 * RAD);
  assert.ok(out[11] > 0 && out[11] < out[10]);
  assert.equal(out[100], 0);
});

test('validation : valeurs absurdes écartées ou bornées', () => {
  assert.deepEqual(cleanObstacles([{ az_from: 'x', az_to: 10, el: 5 }, { az_from: 10, az_to: 20, el: 0 }]), []);
  const c = cleanCalibration({ obstacles: [{ az_from: -10, az_to: 30, el: 200 }], scale: 99 });
  assert.equal(c.obstacles[0].az_from, 350); assert.equal(c.obstacles[0].el, 80); assert.equal(c.scale, 3);
});

test('buildHorizon intègre les obstacles', () => {
  const h = buildHorizon({ obstacles: [{ az_from: 140, az_to: 150, el: 15 }] });
  assert.ok(Math.abs(h.fn(145 * RAD) / RAD - 15) < 0.5);
  assert.equal(h.fn(200 * RAD), 0);
});

// Série synthétique : installation SE, facteur 1,25, obstacle 135–155° à 14°, ciel clair en alternance
function synth() {
  const lat = 45.9, lon = 6.13, truth = { lat, lon, arrays: [{ kwc: 1.6, tilt: 45, az: 143.75 }], inverterW: 3000, scale: 1.25,
    horizonFn: buildHorizon({ obstacles: [{ az_from: 135, az_to: 155, el: 14 }] }).fn };
  const weather = [];
  for (const [m, d0] of [[2, 1], [5, 1], [8, 1], [11, 1]]) for (let d = d0; d < d0 + 12; d++) for (let h = 5; h <= 17; h++) {
    const t = Date.UTC(2026, m, d, h), sp = sunPosition(t + 1800e3, lat, lon), cs = clearSky(sp.el);
    const f = d % 3 === 0 ? 0.3 : 1; // un jour sur trois couvert
    weather.push({ t, ghi: cs.ghi * f, dni: cs.dni * (f === 1 ? 1 : 0.1), dhi: cs.dhi + (1 - f) * 100, temp: 8 });
  }
  const measured = simulateSeries(truth, weather).map(r => ({ t: r.t, p_w: r.p_w }));
  return { lat, lon, weather, measured, install: { lat, lon, arrays: truth.arrays, inverterW: 3000, horizonFn: () => 0 } };
}

test('auto-calibration : retrouve le facteur et l\'obstacle', () => {
  const { install, weather, measured } = synth();
  const r = autoCalibrate({ install, measured, weather });
  assert.ok(Math.abs(r.scale - 1.25) < 0.1, 'scale ' + r.scale);
  assert.ok(r.obstacles.length >= 1, JSON.stringify(r));
  const o = r.obstacles.find(x => x.az_from < 155 && x.az_to > 135);
  assert.ok(o, JSON.stringify(r.obstacles));
  assert.ok(o.el > 8 && o.el < 22, 'el ' + o.el);
  // les secteurs sans obstacle ne sont pas inventés
  assert.ok(r.obstacles.every(x => x.az_to > 125 && x.az_from < 165), JSON.stringify(r.obstacles));
});

test('auto-calibration : pas assez de données → rien d\'inventé', () => {
  const { install, weather, measured } = synth();
  const r = autoCalibrate({ install, measured: measured.slice(0, 3), weather });
  assert.equal(r.obstacles.length, 0); assert.equal(r.scale, 1);
});

test('cleanObstacles conserve le facteur et les heures observées', () => {
  const [o] = cleanObstacles([{ az_from: 10, az_to: 20, el: 12, label: 'auto', factor: 0.4567, hours: 7.4 }]);
  assert.equal(o.factor, 0.46);
  assert.equal(o.hours, 7);
});
