import test from 'node:test';
import assert from 'node:assert/strict';
import { sunPosition, clearSky, simulate, RAD } from '../core/solar.js';

const LAT = 45.9000, LON = 6.1300;
const home = { lat: LAT, lon: LON, arrays: [{ kwc: 1.6, tilt: 45, az: 130 }], inverterW: 1460 };

test('midi solaire au solstice d\'été : élévation ≈ 90 - lat + 23,44', () => {
  // ~11:35 UTC le 21 juin (midi solaire à lon 6,3°)
  const sp = sunPosition(Date.UTC(2026, 5, 21, 11, 35), LAT, LON);
  assert.ok(Math.abs(sp.el / RAD - (90 - LAT + 23.44)) < 1.5, sp.el / RAD);
  assert.ok(Math.abs(sp.az / RAD - 180) < 5);
});

test('le matin le soleil est à l\'est, le soir à l\'ouest', () => {
  assert.ok(sunPosition(Date.UTC(2026, 11, 20, 7, 30), LAT, LON).az / RAD < 150);
  assert.ok(sunPosition(Date.UTC(2026, 11, 20, 14, 0), LAT, LON).az / RAD > 200);
});

test('ciel clair nul la nuit, ~1000 W/m² DNI en été', () => {
  assert.equal(clearSky(-0.1).ghi, 0);
  assert.ok(clearSky(60 * RAD).dni > 800);
});

test('production nulle la nuit et écrêtée à 1460 W', () => {
  assert.equal(simulate(home, { t: Date.UTC(2026, 5, 21, 0, 0), ghi: 0, temp: 10 }).p_w, 0);
  const r = simulate(home, { t: Date.UTC(2026, 5, 21, 10, 0), ghi: 1000, temp: 20 });
  assert.ok(r.p_w <= 1460 && r.p_w > 1000, r.p_w);
});

test('un horizon haut à l\'est annule le direct du matin', () => {
  const t = Date.UTC(2026, 11, 15, 8, 0);
  const wx = { t, ghi: 250, temp: 0 };
  const open = simulate(home, wx).p_w;
  const shaded = simulate({ ...home, horizonFn: () => 30 * RAD }, wx).p_w;
  assert.ok(shaded < open);
});
