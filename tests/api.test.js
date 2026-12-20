import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.location = { search: '' };
const { parisOffsetMin, localToUtc } = await import('../app/api.js');

test('décalage Paris : hiver +60, été +120', () => {
  assert.equal(parisOffsetMin(Date.UTC(2026, 11, 20, 12)), 60);
  assert.equal(parisOffsetMin(Date.UTC(2026, 5, 21, 12)), 120);
});
test('heure locale → UTC (20 déc. 12:00 → 11:00Z ; 21 juin 12:00 → 10:00Z)', () => {
  assert.equal(localToUtc(2026, 354, 720), Date.UTC(2026, 11, 20, 11));
  assert.equal(localToUtc(2026, 172, 720), Date.UTC(2026, 5, 21, 10));
});
