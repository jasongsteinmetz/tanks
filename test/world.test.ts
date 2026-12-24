import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HIGHWAY } from '../src/shared/city.ts';
import { MapId } from '../src/shared/config.ts';
import { mapOf, MAPS } from '../src/shared/maps.ts';
import { Nav, type Point } from '../src/shared/nav.ts';
import { isPlace } from '../src/shared/place.ts';
import { BRIDGE, FORDS, STREAM } from '../src/shared/village.ts';
import { Kind, World } from '../src/shared/world.ts';

const seeds = [1, 2, 3, 77, 4096];
const worlds = seeds.map((s) => new World(s));
/** Every map with several seeds. */
const all = MAPS.map((m) => ({ name: m.name, list: seeds.map((s) => new World(s, m.id)) }));

test('maps are found by id or name, and nonsense means the city', () => {
  MAPS.forEach((m, i) => assert.equal(m.id, i, 'maps are listed in the order of their ids'));
  assert.equal(mapOf('village'), MapId.Village);
  assert.equal(mapOf(1), MapId.Village);
  for (const v of [undefined, null, -1, 99, 'x', {}, NaN]) assert.equal(mapOf(v), MapId.City);
  assert.equal(new World(5).map, MapId.City);
});

for (const { name, list } of all) {
  test(`${name}: the same seed always builds the same map`, () => {
    const first = list[3]!;
    const again = new World(77, first.map);
    assert.deepEqual(again.solids, first.solids);
    assert.deepEqual(again.mounds, first.mounds);
    assert.deepEqual(again.commandSites, first.commandSites);
    assert.notDeepEqual(list[0]!.solids, first.solids);
  });

  test(`${name}: every spawn, command site and supply point can be reached from both sides`, () => {
    for (const w of list) {
      const nav = new Nav(w);
      const length = (p: Point[]): number => p.reduce((sum, q, i) => (i ? sum + Math.hypot(q.x - p[i - 1]!.x, q.z - p[i - 1]!.z) : 0), 0);
      for (const p of [...w.commandSites, ...w.supplies]) {
        const ways = w.spawns.map((team) => nav.path(team[0]!.x, team[0]!.z, p.x, p.z));
        for (const way of ways) {
          const end = way.at(-1);
          assert.ok(end && Math.hypot(end.x - p.x, end.z - p.z) < 6, `seed ${w.seed}: no way to ${p.x},${p.z}`);
        }
      }
      // Neither team has much farther to go for the command tanks.
      const [a, b] = w.spawns.map((team) => w.commandSites.reduce((sum, p) => sum + length(nav.path(team[0]!.x, team[0]!.z, p.x, p.z)), 0)) as [number, number];
      if (w.map !== MapId.City) assert.ok(Math.abs(a / b - 1) < 0.12, `seed ${w.seed}: ${a} against ${b} m`);
    }
  });

  test(`${name}: every spawn, command site and supply point has room for a tank`, () => {
    for (const w of list) {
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
      for (const p of w.commandSites) for (const o of w.commandSites) assert.ok(p === o || Math.hypot(p.x - o.x, p.z - o.z) > 45, 'command sites are spread out');
    }
  });

  test(`${name}: stays small enough for the server`, () => {
    for (const w of list) {
      assert.ok(w.solids.length < 20 * w.half + 200, `${w.solids.length} solids`);
      for (const s of w.solids) assert.ok(Math.abs(s.x) <= w.half + 6 && Math.abs(s.z) <= w.half + 6);
      assert.ok(w.solids.every((s, i) => s.id === i) && w.buildings.every((b, i) => b.id === i));
      // Rays do not look for ground above 18 m.
      for (let x = -w.half; x < w.half; x += 7) for (let z = -w.half; z < w.half; z += 7) assert.ok(w.plan.height(x, z) < 15);
    }
  });
}

test('the village stream can be crossed on the bridge and waded elsewhere', () => {
  const w = all[MapId.Village]!.list[0]!;
  let y = w.ground(BRIDGE.x, -20, 0);
  for (let z = -20; z < 20; z += 0.5) {
    const next = w.ground(BRIDGE.x, z, y);
    assert.ok(Math.abs(next - y) < 0.3, `step of ${next - y} at z ${z}`);
    y = next;
  }
  assert.ok(w.ground(0, 0, 1) > 0.9);
  for (const [x, z] of FORDS) assert.ok(w.terrain(x, z) > STREAM.water - 0.5 && w.plan.wet(x, w.terrain(x, z), z));
  const nav = new Nav(w);
  for (const x of [-200, -130, 130, 200]) assert.ok(nav.path(x, -120, x, 120).length > 0);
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


test('Tampa: Plant Hall stands where OpenStreetMap has it, and its porches stop tanks', () => {
  const plan = MAPS[MapId.Tampa]!;
  assert.ok(isPlace(plan));
  const mark = plan.land().data.marks!.find((m) => m.key === 'plant-hall')!;
  assert.ok(Math.hypot(mark.at[0]! / 10 + 379, mark.at[1]! / 10 - 249) < 2);
  const w = new World(1, plan);
  for (const [x, z] of mark.decks) {
    let found = false;
    w.near(x! / 10, z! / 10, 1, (s) => void (found ||= s.kind === Kind.Parapet && Math.abs(s.x - x! / 10) < 0.01));
    assert.ok(found, `${x},${z}`);
  }
});
