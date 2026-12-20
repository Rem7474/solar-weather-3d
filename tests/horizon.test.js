import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHorizon, groundAt } from '../core/horizon.js';
import { RAD } from '../core/solar.js';

const flat = { r0: 3, g: 1.08, nr: 99, na: 120, h: new Array(99 * 120).fill(0) };

test('terrain plat, aucun obstacle : horizon nul', () => {
  const h = buildHorizon({ terrain: flat, map: { bld: [], veg: [] } });
  assert.ok(Math.max(...h.deg) <= 0);
});

test('un bâtiment de 12 m à 20 m à l\'est relève l\'horizon est ≈ atan(7,5/20)', () => {
  const map = { bld: [[12, [19, -2, 21, -2, 21, 2, 19, 2]]], veg: [] };
  const h = buildHorizon({ terrain: flat, map });
  const el = h.fn(90 * RAD) / RAD;
  assert.ok(Math.abs(el - Math.atan2(7.5, 20) / RAD) < 1.5, el);
  assert.ok(h.fn(270 * RAD) <= 0);
});

test('groundAt : lit la grille polaire', () => {
  const t = { ...flat, h: flat.h.slice() };
  const i = Math.round(Math.log(30 / 3) / Math.log(1.08)); // anneau ≈ 30 m
  t.h[i * 120 + 30] = 100; // azimut 90° (30/120*360)
  assert.equal(groundAt(t, 30, 0), 10);
});
