import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEnergyCsv, isEnergyCsv } from '../core/powercsv.js';

const CSV = '﻿date;heure;datetime;energie_kWh\r\n2026-12-20;7;2026-12-20 07:00;0,000000\r\n2026-12-20;10;2026-12-20 10:00;0,796124\r\n2026-07-01;14;2026-07-01 14:00;1,250000\r\nnimportequoi\r\n';

test('export APsystems : heure locale → UTC, kWh → W moyens', () => {
  assert.ok(isEnergyCsv(CSV));
  const r = parseEnergyCsv(CSV);
  assert.equal(r.length, 3);
  const dec = r.find(x => x.t === Date.UTC(2026, 11, 20, 9)); // 10 h Paris (hiver) = 09 h UTC
  assert.equal(dec.p_w, 796.124);
  const jul = r.find(x => x.t === Date.UTC(2026, 6, 1, 12)); // 14 h Paris (été) = 12 h UTC
  assert.equal(jul.p_w, 1250);
});

import { alignToReference } from '../core/powercsv.js';
test('recalage horaire : un export en heure d’hiver fixe est remis à l’heure en été', () => {
  const ref = [], bad = [];
  for (let d = 1; d <= 6; d++) for (let h = 6; h <= 18; h++) {
    const p = Math.max(0, 900 * Math.sin(Math.PI * (h - 6) / 12)) + (d % 2) * 40, t = Date.UTC(2026, 6, d, h);
    ref.push({ t, p_w: p }); bad.push({ t: t + 3600e3, p_w: p }); // l'export lit une heure trop tard
  }
  const { rows, shifts } = alignToReference(bad, ref);
  assert.deepEqual(shifts, { '2026-07': 1 });
  const m = new Map(rows.map(x => [x.t, x.p_w]));
  assert.ok(ref.every(x => m.get(x.t) === x.p_w));
  assert.deepEqual(alignToReference(ref, ref).shifts, {});
});

import { isPowerCsv, parsePowerCsv, hourlyFromPoints, fineFromPoints } from '../core/powercsv.js';
test('export à 5 min : points, moyennes horaires, lignes fines avec trous écartés', () => {
  const rows = ['datetime;puissance_W;energie_kWh'];
  for (let m = 0; m < 60; m += 5) rows.push(`2026-12-20 10:${String(m).padStart(2, '0')}:00;${m < 30 ? 800 : 400};0,0`);
  for (let m = 0; m < 60; m += 5) if (m !== 15 && m !== 20) rows.push(`2026-12-20 11:${String(m).padStart(2, '0')}:00;500;0,0`); // trou de 15 min
  const text = rows.join('\r\n');
  assert.ok(isPowerCsv(text) && !isEnergyCsv(text));
  const pts = parsePowerCsv(text);
  assert.equal(pts[0][0], Date.UTC(2026, 11, 20, 9, 0)); // 10 h Paris = 09 h UTC
  const h = hourlyFromPoints(pts);
  assert.equal(h[0].p_w, 600);
  const f = fineFromPoints(pts);
  assert.ok(f.dropped >= 1, 'le trou du capteur est détecté');
  assert.ok(f.rows.every(r => r.p_w === 800 || r.p_w === 400 || r.p_w === 500));
});
