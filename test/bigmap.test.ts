import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hold, zoomed } from '../src/client/bigmap.ts';

const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-6, `${a} and ${b}`);

test('the large map never shows ground beyond its edge', () => {
  assert.deepEqual(hold({ zoom: 0.5, x: 90, z: -40 }, 700, 6), { zoom: 1, x: 0, z: 0 });
  assert.deepEqual(hold({ zoom: 2, x: 900, z: -900 }, 700, 6), { zoom: 2, x: 350, z: -350 });
  assert.deepEqual(hold({ zoom: 40, x: 0, z: 0 }, 700, 6), { zoom: 6, x: 0, z: 0 });
});

test('the ground between two fingers stays between them', () => {
  const from = { zoom: 2, x: 50, z: -80 };
  const ground = (s: typeof from, at: readonly [number, number]): [number, number] => [s.x + (at[0] * 700) / s.zoom, s.z + (at[1] * 700) / s.zoom];
  const [a, b] = [[0.3, -0.2], [0.1, 0.25]] as const;
  const next = zoomed(from, 3.5, 700, 6, a, b);
  assert.equal(next.zoom, 3.5);
  ground(next, b).forEach((v, i) => near(v, ground(from, a)[i]!));
  const moved = zoomed(from, 2, 700, 6, [0, 0], [0.1, 0]);
  near(moved.x, 50 - 35);
  near(moved.z, -80);
  assert.deepEqual(zoomed(next, 0.2, 700, 6), { zoom: 1, x: 0, z: 0 });
});
