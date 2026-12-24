import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HIGHWAY } from '../src/shared/city.ts';
import { HALF, Kind, World } from '../src/shared/world.ts';

const seeds = [1, 2, 3, 77, 4096];
const worlds = seeds.map((s) => new World(s));

test('the same seed always builds the same city', () => {
  const again = new World(77);
  const first = worlds[3]!;
  assert.deepEqual(again.solids, first.solids);
  assert.deepEqual(again.mounds, first.mounds);
  assert.deepEqual(again.commandSites, first.commandSites);
  assert.notDeepEqual(worlds[0]!.solids, first.solids);
});

test('every spawn, command site and supply point has room for a tank', () => {
  for (const w of worlds) {
    const spots = [...w.spawns[0], ...w.spawns[1], ...w.commandSites, ...w.supplies];
    for (const p of spots) {
      const y = w.ground(p.x, p.z, 3);
      const blocked: string[] = [];
      w.near(p.x, p.z, 4, (s) => {
        if (s.y1 < y + 0.4 || s.y0 > y + 2.5) return;
        const dx = p.x - s.x;
        const dz = p.z - s.z;
        const lx = Math.abs(dx * s.cos - dz * s.sin) - s.hx;
        const lz = Math.abs(dx * s.sin + dz * s.cos) - s.hz;
        // Breakable things on a supply point are fine, because a tank drives over them.
        if (lx < 2.4 && lz < 2.4 && [Kind.Mass, Kind.Collapse, Kind.Parapet, Kind.Pillar, Kind.Freight, Kind.Container, Kind.Edge].includes(s.kind as never)) blocked.push(`kind ${s.kind}`);
      });
      assert.deepEqual(blocked, [], `seed ${w.seed} at ${p.x},${p.z}`);
    }
    assert.equal(w.commandSites.length, 5);
    assert.equal(new Set(w.commandSites).size, 5);
  }
});

test('the highway carries a tank above the street without lifting one below it', () => {
  const w = worlds[0]!;
  assert.ok(Math.abs(w.ground(HIGHWAY.x, 0, 7) - 7) < 0.1);
  assert.ok(Math.abs(w.ground(HIGHWAY.x, 0, 0)) < 0.1);
  // Climbing the ramp in small steps never drops through it.
  let y = w.ground(HIGHWAY.x, -270, 0);
  for (let z = -270; z < 270; z += 0.5) {
    const next = w.ground(HIGHWAY.x, z, y);
    assert.ok(Math.abs(next - y) < 0.35, `step of ${next - y} at z ${z}`);
    y = next;
  }
});

test('rays stop at walls and at the ground', () => {
  const w = worlds[0]!;
  const b = w.buildings.find((x) => !x.hollow)!;
  const hit = w.raycast(b.x, b.y + 2, b.z - b.hz - 3, 0, 0, 1, 50);
  assert.ok(hit && Math.abs(hit.t - 3) < 0.3 && hit.nz === -1);
  const down = w.raycast(-70, 10, -90, 0, -1, 0, 50);
  assert.ok(down && Math.abs(down.t - (10 - w.terrain(-70, -90))) < 0.2);
  assert.equal(w.raycast(0, 100, 0, 0, 1, 0, 50), null);
});

test('the city stays small enough for the server', () => {
  for (const w of worlds) {
    assert.ok(w.solids.length < 6000, `${w.solids.length} solids`);
    for (const s of w.solids) assert.ok(Math.abs(s.x) <= HALF + 6 && Math.abs(s.z) <= HALF + 6);
  }
});
