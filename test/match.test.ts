import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Btn, COMMAND_TANKS, MapId, Mode, SPECS, TankClass, Team, teamSize, TICK_RATE } from '../src/shared/config.ts';
import type { GameEvent } from '../src/shared/events.ts';
import { MAPS } from '../src/shared/maps.ts';
import { isPlace } from '../src/shared/place.ts';
import { Match, type Tank } from '../src/shared/match.ts';
import { fillTeams } from '../src/shared/session.ts';
import { Kind } from '../src/shared/world.ts';

function run(m: Match, seconds: number, each?: () => void): GameEvent[] {
  const log: GameEvent[] = [];
  for (let i = 0; i < seconds * TICK_RATE && !m.over; i++) {
    each?.();
    m.step();
    log.push(...m.events);
    m.events.length = 0;
  }
  return log;
}

/** Stands a tank somewhere else, facing a direction. */
function put(m: Match, t: Tank, x: number, z: number, yaw: number): void {
  Object.assign(t.body, { x, z, yaw, y: m.world.ground(x, z, 20), v: 0, w: 0, slip: 0, turret: 0, gun: 0 });
  t.history.length = 0;
}

/** Removes every machine, so that a test controls who is there. */
function quiet(m: Match): void {
  m.tanks = m.tanks.filter((t) => t.seat);
  (m as unknown as { reinforce: () => void }).reinforce = () => {};
}

function clearStreet(m: Match): void {
  for (const s of m.world.solids) if (Math.abs(s.x + 70) < 13 && s.kind !== Kind.Parapet && s.kind !== Kind.Edge) m.world.state[s.id] = 1;
}

test('a player destroys a drifter with shells and gets the credit', () => {
  const m = new Match({ seed: 5, mode: Mode.Coop });
  const seat = m.addSeat(1, 'Caleb', Team.A, true);
  quiet(m);
  clearStreet(m);
  const me = seat.tank!;
  put(m, me, -70, -60, 0);
  const foe = m.addMachine(TankClass.Drifter, -70, 0, Math.PI);
  put(m, foe, -70, 0, Math.PI);
  foe.brain = null;
  let seq = 1;
  const log = run(m, 30, () => m.pushInput(seat, { seq: seq++, seen: m.tick, buttons: foe.dead ? 0 : Btn.Fire, aimYaw: 0, aimPitch: -0.008 }));
  assert.ok(foe.dead, `the drifter still has ${foe.hp}`);
  assert.equal(seat.kills, 1);
  assert.ok(seat.hits >= 1 && seat.shots >= seat.hits);
  assert.ok(log.some((e) => e.k === 'wreck') && log.some((e) => e.k === 'kill' && e.by === 'Caleb'));
  assert.equal(m.wrecks.length, 1);
});

test('team mates cannot hurt each other and protection works', () => {
  const m = new Match({ seed: 5, mode: Mode.Versus });
  const a = m.addSeat(1, 'A', Team.A, true);
  const b = m.addSeat(2, 'B', Team.A, true);
  const c = m.addSeat(3, 'C', Team.B, true);
  quiet(m);
  m.hurt(c.tank!, 100, a.tank, Team.A, false);
  assert.equal(c.tank!.hp, 1000, 'protected after appearing');
  clearStreet(m);
  put(m, a.tank!, -70, -60, 0);
  put(m, b.tank!, -70, -20, 0);
  let seq = 1;
  run(m, 12, () => m.pushInput(a, { seq: seq++, seen: m.tick, buttons: Btn.Fire, aimYaw: 0, aimPitch: -0.005 }));
  assert.ok(a.shots >= 2);
  assert.equal(b.tank!.hp, 1000);
});

test('the team that did most of the damage gets the command tank', () => {
  const m = new Match({ seed: 8, mode: Mode.Versus });
  const a = m.addSeat(1, 'A', Team.A, true);
  const b = m.addSeat(2, 'B', Team.B, true);
  const bosses = m.tanks.filter((t) => t.site >= 0);
  assert.equal(bosses.length, COMMAND_TANKS);
  for (const boss of bosses.slice(0, 3)) {
    m.hurt(boss, 1600, b.tank, Team.B, false);
    m.hurt(boss, 9999, a.tank, Team.A, false);
  }
  assert.deepEqual(m.score, [0, 3]);
  assert.ok(m.over && m.winner === Team.B);
});

test('modes end the way the rules say', () => {
  const solo = new Match({ seed: 2, mode: Mode.Solo });
  const s = solo.addSeat(1, 'Solo', Team.A, true);
  s.tank!.protect = 0;
  solo.hurt(s.tank!, 5000, null, Team.Machines, false);
  assert.ok(solo.over && solo.winner === Team.Machines);

  const coop = new Match({ seed: 2, mode: Mode.Coop, seconds: 2 });
  coop.addSeat(1, 'A', Team.A, true);
  run(coop, 3);
  assert.ok(coop.over && coop.winner === Team.Machines);

  const won = new Match({ seed: 2, mode: Mode.Coop });
  const w = won.addSeat(1, 'A', Team.A, true);
  for (const boss of won.tanks.filter((t) => t.site >= 0)) won.hurt(boss, 9999, w.tank, Team.A, false);
  assert.ok(won.over && won.winner === Team.A);

  const level = new Match({ seed: 2, mode: Mode.Versus, seconds: 20 });
  const x = level.addSeat(1, 'A', Team.A, true);
  const y = level.addSeat(2, 'B', Team.B, true);
  run(level, 18);
  assert.ok(level.sudden && !level.over, 'a level score goes to sudden death');
  y.tank!.protect = 0;
  level.hurt(y.tank!, 5000, x.tank, Team.A, false);
  assert.ok(level.over && level.winner === Team.A);

  // Without a kill in the extra time, the damage to command tanks decides. No match runs past its limit.
  for (const [damage, winner] of [[0, -1], [300, Team.B]] as const) {
    const m = new Match({ seed: 2, mode: Mode.Versus, seconds: 20 });
    m.addSeat(1, 'A', Team.A, true);
    m.addSeat(2, 'B', Team.B, true).command = damage;
    quiet(m);
    run(m, 25);
    assert.ok(m.over && m.time < 20.1);
    assert.equal(m.winner, winner);
  }
});

test('a destroyed player returns after ten seconds, and a lost connection gets a driver', () => {
  const m = new Match({ seed: 3, mode: Mode.Coop });
  const s = m.addSeat(1, 'A', Team.A, true);
  quiet(m);
  s.tank!.protect = 0;
  m.hurt(s.tank!, 5000, null, Team.Machines, false);
  assert.equal(s.tank, null);
  run(m, 9);
  assert.equal(s.tank, null);
  run(m, 2);
  assert.ok(s.tank);
  const same = s.tank as Tank | null;
  m.dropSeat(s);
  assert.ok(same!.brain);
  run(m, 10);
  m.returnSeat(s);
  assert.equal(s.tank, same);
  assert.equal(same!.brain, null);
  m.dropSeat(s);
  run(m, 31);
  assert.equal(s.human, false);
});

test('a browser cannot move faster by sending more commands', () => {
  const distance = (perTick: number): number => {
    const m = new Match({ seed: 5, mode: Mode.Coop });
    const s = m.addSeat(1, 'A', Team.A, true);
    quiet(m);
    clearStreet(m);
    put(m, s.tank!, -70, -150, 0);
    let seq = 1;
    run(m, 5, () => {
      for (let i = 0; i < perTick; i++) m.pushInput(s, { seq: seq++, seen: m.tick, buttons: Btn.Forward, aimYaw: 0, aimPitch: 0 });
    });
    return s.tank!.body.z + 150;
  };
  const fair = distance(1);
  assert.ok(fair > 20);
  assert.ok(distance(5) < fair + 5, `${distance(5)} against ${fair}`);
});

for (const { id: map, name } of MAPS) test(`breaking enough walls brings a building down and opens the way: ${name}`, () => {
  const m = new Match({ seed: 5, map, mode: Mode.Coop });
  m.addSeat(1, 'A', Team.A, true);
  // Maps made from city data have no buildings to drive through, only ones that fall as a whole.
  const shop = m.world.buildings.find((b) => b.hollow && b.count > 8);
  assert.equal(!shop, isPlace(m.world.plan));
  if (shop) {
    const before = m.world.terrain(shop.x, shop.z);
    for (let i = shop.first; i < shop.first + shop.count; i++) m.hurtSolid(m.world.solids[i]!, 9999, 0, 1, 1, null);
    run(m, 4);
    assert.equal(m.world.buildingState[shop.id], 3);
    assert.ok(m.world.terrain(shop.x, shop.z) > before + 0.3, 'rubble is left behind');
  }

  const tall = m.world.buildings.find((b) => !b.hollow && m.world.solids[b.first]!.kind === Kind.Collapse)!;
  const solid = m.world.solids[tall.first]!;
  const stages: number[] = [];
  for (let i = 0; i < 4; i++) {
    m.hurtSolid(solid, 320, 0, 1, 1, null);
    stages.push(m.world.buildingState[tall.id]!);
  }
  assert.deepEqual(stages, [1, 2, 3, 3]);
  assert.ok(m.nav.open(tall.x, tall.z));
});

for (const { id: map, name } of MAPS) test(`computer drivers fight whole matches without breaking the rules: ${name}`, () => {
  const m = new Match({ seed: 21, map, mode: Mode.Versus });
  for (let i = 0; i < 8; i++) m.addSeat(i + 1, `Bot ${i}`, i % 2 ? Team.B : Team.A, false);
  let slowest = 0;
  let total = 0;
  let ticks = 0;
  const moved = new Map<number, number>();
  // On a wide map it can take more than five minutes to reach the first command tank.
  const log = run(m, m.world.half > 600 ? 600 : 300, () => {
    const t0 = performance.now();
    if (ticks++ % 40 === 0) {
      for (const t of m.tanks) {
        const b = t.body;
        assert.ok(Number.isFinite(b.x + b.y + b.z + b.yaw + b.turret + b.gun), `${SPECS[b.cls]!.name} has a broken position`);
        assert.ok(Math.abs(b.x) < m.world.half + 8 && Math.abs(b.z) < m.world.half + 8 && b.y > Math.min(0, m.world.terrain(b.x, b.z)) - 5, `${SPECS[b.cls]!.name} left the map at ${b.x},${b.y},${b.z}`);
        if (Math.abs(b.v) > 0.5) moved.set(t.id, (moved.get(t.id) ?? 0) + 1);
      }
    }
    total += performance.now() - t0;
    slowest = Math.max(slowest, performance.now() - t0);
  });
  const kinds = new Map<string, number>();
  for (const e of log) kinds.set(e.k, (kinds.get(e.k) ?? 0) + 1);
  const names = log.flatMap((e) => (e.k === 'kill' ? [`${e.by}>${e.victim}`] : []));
  console.log(`played ${m.time.toFixed(0)} s, score ${m.score}, ${[...kinds].map(([k, v]) => `${k} ${v}`).join(', ')}`);
  console.log(`kills: ${names.join(' ')}`);
  assert.ok(names.length > 5, 'tanks destroy each other');
  assert.ok(moved.size > 15, `${moved.size} tanks moved`);
  assert.ok(m.destroyed > 0, 'bots go for the command tanks');
});

test('wider maps get larger teams and more machines, and nobody starts inside another tank', () => {
  assert.deepEqual([292, 403, 570, 700, 806, 3000].map(teamSize), [4, 4, 6, 7, 8, 8]);
  const start = (id: MapId): Match => {
    const m = new Match({ seed: 5, map: id, mode: Mode.Versus });
    fillTeams(m, teamSize(m.world.half), ((n) => () => n++)(1));
    return m;
  };
  const [small, wide] = [start(MapId.Rothenburg), start(MapId.Tampa)];
  const machines = (m: Match): Tank[] => m.tanks.filter((t) => t.team === Team.Machines);
  assert.equal(wide.seats.length, 14);
  assert.ok(machines(wide).length > machines(small).length + 5);
  assert.ok(machines(wide).some((t) => Math.max(Math.abs(t.body.x), Math.abs(t.body.z)) > 420), 'machines also stand near the edge');
  const seated = wide.tanks.filter((t) => t.seat);
  for (const a of seated) for (const b of seated) if (a !== b) assert.ok(Math.hypot(a.body.x - b.body.x, a.body.z - b.body.z) > 8);
});

test('the extra tanks of a large team never start in a closed yard', () => {
  const m = new Match({ seed: 4, mode: Mode.Versus, map: MapId.Tampa });
  const nav = m.nav as unknown as { cost: Uint8Array; n: number; cell(v: number): number };
  // Walls around the ground beside every starting place, where the first extra tank would go.
  const yards = m.world.spawns[0].map((s) => m.nav.snap(s.x, s.z + 10)).filter((y) => m.world.spawns[0].every((s) => Math.hypot(s.x - y.x, s.z - y.z) > 8));
  for (const y of yards) for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) if (Math.max(Math.abs(i), Math.abs(j)) === 2) nav.cost[(nav.cell(y.z) + j) * nav.n + nav.cell(y.x) + i] = 255;
  const home = m.world.spawns[0][0]!;
  for (let i = 0; i < 7; i++) {
    const { body: b } = m.addSeat(i + 1, `Driver ${i + 1}`, Team.A, false).tank!;
    const end = m.nav.path(b.x, b.z, home.x, home.z).at(-1) ?? b;
    assert.ok(Math.hypot(end.x - home.x, end.z - home.z) < 7, `tank ${i + 1} is shut in at ${b.x.toFixed(0)},${b.z.toFixed(0)}`);
  }
});
