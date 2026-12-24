import test from 'node:test';
import assert from 'node:assert/strict';
import { binPower, medianInterval } from '../core/powerbins.js';

const T0 = 1_800_000_000_000 - (1_800_000_000_000 % 300e3);
const pts = (step, vals, t0 = T0) => vals.map((v, i) => [t0 + i * step, v]);

test('intervalle médian et moyenne pondérée par le temps', () => {
  const s = pts(60e3, [100, 100, 100, 100, 100, 200, 200, 200, 200, 200]); // 1 point/min
  assert.equal(medianInterval(s), 60e3);
  const r = binPower({ a: s }, { start: T0, end: T0 + 600e3, step: 300e3 });
  assert.equal(r.intervals.a, 60);
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0].p_w, 100);
  assert.equal(r.rows[1].p_w, 200);
});

test('un trou plus long que la durée de validité écarte le pas (pas de valeur répétée)', () => {
  const s = [...pts(60e3, [100, 100, 100, 100, 100]), [T0 + 1500e3, 100]]; // silence de 20 min
  const r = binPower({ a: s }, { start: T0, end: T0 + 1500e3, step: 300e3 });
  assert.ok(r.rows.length <= 2, 'seuls les pas couverts sont gardés');
  assert.ok(r.rows.every(x => x.t < T0 + 600e3));
});

test('somme des capteurs, et un capteur indisponible écarte le pas', () => {
  const a = pts(300e3, [100, 100, 100]), b = pts(300e3, [50, null, 50]);
  const r = binPower({ a, b }, { start: T0, end: T0 + 900e3, step: 300e3 });
  assert.deepEqual(r.rows.map(x => x.p_w), [150, 150]);
  assert.equal(r.dropped, 1);
});

test('un capteur remplacé (aucune valeur dans la journée) n’empêche pas les mesures fines', () => {
  const a = pts(300e3, [100, 100, 100]), ancien = [[T0, null]];
  const r = binPower({ a, ancien }, { start: T0, end: T0 + 900e3, step: 300e3 });
  assert.deepEqual(r.rows.map(x => x.p_w), [100, 100, 100]);
});
