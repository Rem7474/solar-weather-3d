import test from 'node:test';
import assert from 'node:assert/strict';
import { raiseHorizon, cleanObstacles, cleanCalibration } from '../core/obstacles.js';
import { buildHorizon } from '../core/horizon.js';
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
