import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MapId, Mode, Team } from '../src/shared/config.ts';
import { mapOf } from '../src/shared/maps.ts';
import { Match } from '../src/shared/match.ts';
import { EXIT, maze, MAZES, mazeId, mazeNo, mazePlan, mazeSize, middle, sight, stars, starTimes, walls } from '../src/shared/maze.ts';
import { Nav } from '../src/shared/nav.ts';
import { World } from '../src/shared/world.ts';
import { mazeNext, mazeOpen } from '../src/client/settings.ts';
import { Kind } from '../src/shared/things.ts';
import { order, three } from '../tools/maze-order.ts';

const every = Array.from({ length: MAZES }, (_, i) => maze(i + 1));

test('a hundred mazes from 800 to 1,400 m, and no two are alike', () => {
  assert.deepEqual([Math.min(...every.map((m) => m.size)), Math.max(...every.map((m) => m.size))], [800, 1400]);
  assert.equal(new Set(every.map((m) => m.id)).size, MAZES);
  for (const [i, m] of every.entries()) assert.deepEqual([m.no, m.size], [i + 1, mazeSize(i + 1)]);
  assert.equal(new Set(every.map((m) => `${m.n} ${m.east.join('')} ${m.south.join('')}`)).size, MAZES);
  assert.deepEqual([mazeNo('7'), mazeNo('x'), mazeNo(900), mazeNo(-3)], [7, 1, 100, 1]);
});

test('mazes stand in the order of their difficulty', () => {
  assert.deepEqual(every.map((m) => m.id), order());
  assert.deepEqual(every.map((m) => starTimes(m.no)[0]), every.map((m) => three(m.id, m.no)));
});

test('a faster time earns more stars, and every tank can earn all three', () => {
  for (const m of every) {
    const [a, b] = starTimes(m.no);
    assert.deepEqual([undefined, 1, a, a + 0.1, b, b + 0.1, 9999].map((t) => stars(m.no, t)), [0, 3, 3, 2, 2, 1, 1]);
    assert.ok(((m.way.length - 1) * m.cell) / a < 8.1, `maze ${m.no}`);
  }
});

test('no light poles stand in the mazes', () => {
  for (const no of [1, 50, 100]) assert.ok(!new World(3, mazePlan(no)).solids.some((s) => s.kind === Kind.Lamp));
});

test('finishing a maze opens the next, and finished ones stay open', () => {
  const of = (...list: number[]) => Object.fromEntries(list.map((no) => [mazeId(no), 100]));
  const open = (times: Record<string, number>): number[] => every.map((m) => m.no).filter((no) => mazeOpen(no, times));
  assert.deepEqual(open({}), [1]);
  assert.deepEqual(open(of(1, 2)), [1, 2, 3]);
  // Finished before the mazes had an order.
  assert.deepEqual(open(of(7)), [1, 7]);
  assert.deepEqual(open(of(1, 7)), [1, 2, 7]);
  assert.equal(open(of(...every.map((m) => m.no))).length, MAZES);
  assert.equal(mazeNext(of(...every.map((m) => m.no))), MAZES);
});

test('every cell can be reached, and the way out is neither short nor endless', () => {
  for (const m of every) {
    const seen = new Set([m.start]);
    for (const c of seen) {
      const [i, j] = [c % m.n, (c / m.n) | 0];
      if (i < m.n - 1 && !m.east[c]) seen.add(c + 1);
      if (i > 0 && !m.east[c - 1]) seen.add(c - 1);
      if (j < m.n - 1 && !m.south[c]) seen.add(c + m.n);
      if (j > 0 && !m.south[c - m.n]) seen.add(c - m.n);
    }
    assert.equal(seen.size, m.n * m.n, `maze ${m.no}`);
    const metres = (m.way.length - 1) * m.cell;
    assert.ok(metres > 1100 && metres < 5400, `maze ${m.no}: ${Math.round(metres)} m`);
    assert.ok(m.cell > 29 && m.cell < 37);
  }
});

test('nobody sees through a wall, and tanks can drive the whole way', () => {
  for (const no of [1, 37, 100]) {
    const plan = mazePlan(no);
    const m = plan.maze;
    const w = new World(3, plan);
    let [open, shut, all, ends] = [0, 0, 0, 0];
    for (const c of [m.start, ...m.way.filter((_, i) => i % 9 === 4)]) {
      const [x, z] = middle(m, c);
      // The walls of the world stand where the plan has them.
      for (const [px, pz] of sight(m, x, z, 70, 48)) {
        const d = Math.hypot(px - x, pz - z);
        const [ux, uz] = [(px - x) / d, (pz - z) / d];
        // A ray along a wall touches it far too early to say anything.
        if (Math.max(Math.abs(ux), Math.abs(uz)) < 0.95) continue;
        all++;
        if (w.clear(x, 9, z, x + ux * (d - 8), 9, z + uz * (d - 8))) open++;
        if (d > 69) continue;
        ends++;
        if (!w.clear(x, 9, z, x + ux * (d + 4), 9, z + uz * (d + 4))) shut++;
      }
    }
    // The end of a thick wall now and then stops a ray that the plan lets by.
    assert.ok(open > all * 0.93 && shut === ends, `maze ${no}: ${open} of ${all} open, ${shut} of ${ends} shut`);
    const [ax, az] = middle(m, m.start);
    const path = new Nav(w).path(ax, az, w.exit!.x, w.exit!.z);
    assert.ok(path.length && Math.hypot(path.at(-1)!.x - w.exit!.x, path.at(-1)!.z - w.exit!.z) < 5);
    assert.ok(walls(m).length > 60);
    assert.ok(w.supplies.length > 5);
  }
});

test('whoever reaches the exit has won', () => {
  const g = new Match({ seed: 4, map: mazePlan(2), mode: Mode.Solo });
  const seat = g.addSeat(1, 'A', Team.A, true);
  for (let i = 0; i < 40; i++) g.step();
  assert.equal(g.over, false);
  assert.ok(g.tanks.length > 8);
  const { exit } = g.world;
  seat.tank!.body.x = exit!.x + EXIT - 1;
  seat.tank!.body.z = exit!.z;
  g.step();
  assert.equal(g.over, true);
  assert.equal(g.winner, Team.A);
});

test('lobbies do not take a maze', () => {
  for (const v of [MapId.Maze, 'maze']) assert.equal(mapOf(v), MapId.Village);
});
