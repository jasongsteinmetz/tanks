import assert from 'node:assert/strict';
import { test } from 'node:test';
import { steer } from '../src/client/touch.ts';

test('the stick drives in quarters, turns, and asks for extra power past its rim', () => {
  assert.deepEqual(steer(0, 0), { gear: 0, turn: 0, surge: false });
  assert.deepEqual(steer(0.1, 0.15), { gear: 0, turn: 0, surge: false }, 'a resting thumb does nothing');
  assert.equal(steer(0, 1).gear, 4);
  assert.equal(steer(0, -1).gear, -4);
  const gears = Array.from({ length: 101 }, (_, i) => steer(0, i / 100).gear);
  assert.deepEqual([...new Set(gears)], [0, 1, 2, 3, 4], 'every quarter can be reached, in order');
  assert.deepEqual(steer(0.9, 0), { gear: 0, turn: 1, surge: false }, 'turns on the spot');
  assert.equal(steer(-0.6, 0.7).turn, -1);
  assert.equal(steer(0.2, 0.9).turn, 0, 'a thumb that is a little off still drives straight');
  assert.equal(steer(0, 1.6).surge, true);
  assert.equal(steer(1.6, 0).surge, false);
});
