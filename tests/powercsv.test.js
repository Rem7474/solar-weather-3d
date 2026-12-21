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
