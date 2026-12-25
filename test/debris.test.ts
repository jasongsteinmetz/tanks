import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Debris, fetchEngine, Form } from '../src/client/debris.ts';
import { MapId, TankClass } from '../src/shared/config.ts';
import { MAPS } from '../src/shared/maps.ts';
import { Kind, World } from '../src/shared/world.ts';
import { FIELD, HOUSE } from './field.ts';

const engine = await fetchEngine();
const run = (d: Debris, seconds: number, each?: (t: number) => void): void => {
  for (let i = 0; i < seconds * 60; i++) {
    each?.(i / 60);
    d.update(1 / 60);
  }
};

test('bricks fall, pile up and come to rest on the ground', () => {
  const d = new Debris(engine, new World(1, FIELD), 300);
  for (let i = 0; i < 80; i++) d.add(Form.Box, -70 + (i % 3) * 0.2, 1 + i * 0.25, -100, 0, 0, 0, 0.2, 0.11, 0.1, 0);
  run(d, 12);
  assert.equal(d.pieces.length, 80);
  assert.ok(d.pieces.every((p) => p.y > 0.05), 'none sank into the ground');
  assert.ok(Math.max(...d.pieces.map((p) => p.y)) > 0.3, 'they lie on top of each other');
  assert.ok(d.pieces.filter((p) => p.asleep).length > 60, 'they rest');
  d.dispose();
});

test('pieces follow hills and stop at walls, and a tank shoves them aside', () => {
  const w = new World(3, MAPS[MapId.Rothenburg]!);
  const d = new Debris(engine, w, 300);
  const slope = w.paths.flatMap((p) => p.points).filter(([x, z]) => Math.abs(w.terrain(x + 4, z) - w.terrain(x - 4, z)) > 0.5).slice(0, 30);
  assert.ok(slope.length > 5);
  for (const [x, z] of slope) d.add(Form.Rock, x, w.terrain(x, z) + 2, z, 0, 0, 0, 0.2, 0.2, 0.2, 0);
  run(d, 4);
  for (const p of d.pieces) assert.ok(Math.abs(p.y - w.ground(p.x, p.z, p.y + 0.5)) < 0.7, `${p.y} over ${w.ground(p.x, p.z, p.y)}`);
  d.dispose();

  const e = new Debris(engine, new World(1, FIELD), 300);
  // Thrown at the house, which stands from z 14 to 26.
  for (let i = 0; i < 20; i++) e.add(Form.Rock, HOUSE.x - 4 + i * 0.4, 1.5, HOUSE.z - HOUSE.hz - 4, 0, 1, 14, 0.15, 0.15, 0.15, 0);
  run(e, 3);
  assert.ok(e.pieces.every((p) => p.z < HOUSE.z - HOUSE.hz + 0.05), 'the wall held them');
  for (let i = 0; i < 12; i++) e.add(Form.Box, -70 + (i % 4) * 0.6 - 0.9, 0.5, -90 + Math.floor(i / 4) * 0.5, 0, 0, 0, 0.25, 0.3, 0.25, 0);
  run(e, 1);
  run(e, 3, (t) => e.place([{ id: 1, cls: TankClass.Player, x: -70, y: 0, z: -100 + t * 6, yaw: 0, pitch: 0, roll: 0 }]));
  // Some slip under the belly, and the rest is ploughed forwards or to the sides.
  const met = e.pieces.slice(20);
  assert.ok(met.filter((p) => p.z > -86).length >= 3, `pushed along: ${met.map((p) => p.z.toFixed(1)).join()}`);
  assert.ok(met.every((p) => p.y < 0.75 || Math.abs(p.x + 70) > 1.7 || Math.abs(p.z + 82) > 3.6), 'none is inside the hull');
  e.dispose();
});

test('old pieces make room, a broken wall lets go of what lies on it, and the cost stays low', () => {
  const w = new World(1, MAPS[MapId.Tampa]!);
  const d = new Debris(engine, w, 300);
  const car = w.solids.find((s) => s.kind === Kind.Car)!;
  for (let i = 0; i < 8; i++) d.add(Form.Box, car.x, car.y1 + 0.4 + i * 0.3, car.z, 0, 0, 0, 0.15, 0.1, 0.15, 0);
  run(d, 3);
  const top = Math.max(...d.pieces.map((p) => p.y));
  assert.ok(top > car.y1, 'some lie on the roof');
  w.state[car.id] = 1;
  run(d, 3);
  assert.ok(Math.max(...d.pieces.map((p) => p.y)) < car.y1 - 0.3, 'they fell down');
  for (let i = 0; i < 700; i++) d.add(Form.Rock, car.x + (i % 20) * 0.6, car.y1 + 2 + (i % 7), car.z + (i % 17) * 0.7, 0, 0, 0, 0.15, 0.15, 0.15, 0);
  assert.ok(d.pieces.length <= 300);
  const start = performance.now();
  run(d, 3);
  const ms = (performance.now() - start) / 180;
  assert.ok(ms < 8, `${ms.toFixed(2)} ms for a step`);
  console.log(`300 stones: ${ms.toFixed(2)} ms for each step`);
  d.dispose();
});
