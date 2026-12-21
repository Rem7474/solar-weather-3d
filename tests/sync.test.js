import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('custom_components/.../www est synchronisé avec app/ et core/ (lancer scripts/sync_www.sh)', () => {
  const W = 'custom_components/solar_weather_3d/www/';
  for (const f of ['index.html', 'api.js', 'favicon.svg', 'vendor/three.min.js']) assert.equal(fs.readFileSync(W + f, 'utf8'), fs.readFileSync('app/' + f, 'utf8'), f);
  for (const f of fs.readdirSync('core')) assert.equal(fs.readFileSync(W + 'core/' + f, 'utf8'), fs.readFileSync('core/' + f, 'utf8'), f);
  assert.equal(fs.readFileSync('custom_components/solar_weather_3d/terrain_gen.py', 'utf8'), fs.readFileSync('terrain/generate.py', 'utf8'));
});
