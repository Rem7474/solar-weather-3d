import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'sw3d-'));
const { server } = await import('../webapp/server.js');
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/api/calibration?lat=45.9&lon=6.13`;
test.after(() => server.close());

test('calibration : vide par défaut, PUT nettoyé puis relu', async () => {
  assert.deepEqual(await (await fetch(base)).json(), { obstacles: [], scale: 1 });
  const r = await fetch(base, { method: 'PUT', body: JSON.stringify({ obstacles: [{ az_from: 135, az_to: 155, el: 14, label: 'auto' }, { az_from: 1, az_to: 2, el: 99 }], scale: 9 }) });
  assert.equal(r.status, 200);
  const c = await (await fetch(base)).json();
  assert.equal(c.scale, 3);
  assert.equal(c.obstacles[0].el, 14);
  assert.ok(c.obstacles.every(o => o.el <= 80));
});
test('calibration : corps trop gros refusé', async () => {
  const r = await fetch(base, { method: 'PUT', body: 'x'.repeat(70000) });
  assert.equal(r.status, 413);
});
