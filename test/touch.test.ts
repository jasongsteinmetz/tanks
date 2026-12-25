import assert from 'node:assert/strict';
import { test } from 'node:test';
import { steer, swing } from '../src/client/touch.ts';

test('the stick drives in quarters, turns, and asks for extra power past its rim', () => {
  assert.deepEqual(steer(0, 0), { gear: 0, turn: 0, surge: false });
  assert.deepEqual(steer(0.1, 0.15), { gear: 0, turn: 0, surge: false }, 'a resting thumb does nothing');
  assert.equal(steer(0, 1).gear, 4);
  assert.equal(steer(0, -1).gear, -4);
  const gears = Array.from({ length: 101 }, (_, i) => steer(0, i / 100).gear);
  assert.deepEqual([...new Set(gears)], [0, 1, 2, 3, 4], 'every quarter can be reached, in order');
  assert.deepEqual(steer(1, 0), { gear: 0, turn: 1, surge: false }, 'turns on the spot');
  assert.ok(steer(-0.6, 0.7).turn < 0);
  assert.equal(steer(0.12, 0.9).turn, 0, 'a thumb that is a little off still drives straight');
  assert.equal(steer(0, 1.6).surge, true);
  assert.equal(steer(1.6, 0).surge, false);
});

test('the further the stick is pulled sideways, the faster the tank turns', () => {
  const turns = Array.from({ length: 101 }, (_, i) => steer(i / 100, 0.8).turn);
  turns.forEach((t, i) => i && assert.ok(t >= turns[i - 1]!, 'never less for more'));
  assert.ok(new Set(turns.map((t) => Math.round(t * 32))).size > 28, 'in many small steps');
  assert.ok(steer(0.35, 0.9).turn < 0.25, 'a small pull is a gentle bend');
  for (const x of [0.2, 0.5, 0.9]) assert.equal(steer(-x, 0.5).turn, -steer(x, 0.5).turn);
});

test('the aiming stick is slow near the middle and rests when nearly centred', () => {
  assert.deepEqual(swing(0.05, 0.05), [0, 0]);
  assert.equal(swing(1, 0)[0], 1);
  assert.ok(swing(0.3, 0)[0] < 0.08);
  assert.ok(swing(-0.5, 0)[0] < 0);
});
