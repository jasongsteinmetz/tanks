import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NetGame } from '../src/client/netgame.ts';
import { DT, MapId, Mode, Team, TICK_RATE } from '../src/shared/config.ts';
import type { GameEvent } from '../src/shared/events.ts';
import { MAPS } from '../src/shared/maps.ts';
import { Match } from '../src/shared/match.ts';
import { isPlace, points } from '../src/shared/place.ts';
import type { MatchStart, ServerMessage } from '../src/shared/protocol.ts';
import { Session } from '../src/shared/session.ts';
import { follow, type Run } from '../src/shared/tram.ts';
import { Kind, World } from '../src/shared/world.ts';

/** A match in Tampa with one player who stands far from the tracks, and no machines. */
function tampa(): { m: Match; place: (x: number, z: number, yaw: number) => void } {
  const m = new Match({ seed: 5, mode: Mode.Coop, map: MapId.Tampa });
  const seat = m.addSeat(1, 'Caleb', Team.A, true);
  m.tanks = m.tanks.filter((t) => t.seat);
  (m as unknown as { reinforce: () => void }).reinforce = () => {};
  const place = (x: number, z: number, yaw: number): void => {
    Object.assign(seat.tank!.body, { x, z, yaw, y: m.world.ground(x, z, 20), v: 0, w: 0, slip: 0 });
  };
  return { m, place };
}

const step = (m: Match): GameEvent[] => {
  m.step();
  return m.events.splice(0);
};

test('a run gets faster, holds its goal and stops exactly', () => {
  const r: Run = { t: 100, u: 50, v: 2, goal: 6, a: 1 };
  assert.deepEqual(follow(r, 100), { u: 50, v: 2 });
  const end = follow(r, 100 + 6 * TICK_RATE);
  assert.equal(end.v, 6);
  assert.ok(Math.abs(end.u - (50 + 16 + 12)) < 1e-9);
  const halt = follow({ t: 0, u: 0, v: 6, goal: 0, a: 2 }, 1000);
  assert.deepEqual([halt.u, halt.v], [9, 0]);
});

test('streetcars call at every stop, never meet on a single track and come back', () => {
  const { m } = tampa();
  const line = m.world.line!;
  const called = new Set<number>();
  const laps = [0, 0];
  const last = [0, 0];
  let news = 0;
  for (let i = 0; i < 12 * 60 * TICK_RATE; i++) {
    m.motormen!.runs.forEach((_, n) => {
      const run = m.motormen!.step(n, i, m.world.trams.flatMap((o, k) => (k === n ? [] : [-5, 0, 5].map((d) => ({ x: o.x + o.sin * d, z: o.z + o.cos * d, r: 0.4 })))));
      if (run) news++;
      const { u, v } = follow(m.motormen!.runs[n]!, i);
      m.world.moveTram(n, u);
      if (v === 0) for (const s of line.stops) if (Math.abs(s - u) < 0.75) called.add(s);
      assert.ok(v < 7.6 && v > -0.01, `speed ${v}`);
      if (u < last[n]! - 50) laps[n]!++;
      last[n] = u;
    });
    const [a, b] = m.world.trams;
    if (a!.y0 > -20 && b!.y0 > -20) {
      // Neither body reaches into the other.
      for (const k of [-6.5, -3, 0, 3, 6.5]) {
        const [x, z] = [a!.x + a!.sin * k - b!.x, a!.z + a!.cos * k - b!.z];
        const inside = Math.abs(x * b!.sin + z * b!.cos) < 7 && Math.abs(x * b!.cos - z * b!.sin) < 2.4;
        assert.ok(!inside, `they touch after ${i * DT} s at ${last}`);
      }
    }
  }
  assert.deepEqual([...called].sort((p, q) => p - q), line.stops);
  assert.ok(laps.every((n) => n >= 1), `rounds ${laps}`);
  assert.ok(news < 12 * 30, `${news} messages`);
});

test('nothing stands on the tracks, and tanks can pass where the line is', () => {
  const { m } = tampa();
  const line = m.world.line!;
  for (const s of m.world.solids) {
    if (s.kind === Kind.Tram || s.kind === Kind.Edge || s.y1 < -5 || s.y0 > m.world.plan.height(s.x, s.z) + 3) continue;
    if (s.building < 0) assert.ok(line.gap(s.x, s.z) > 1.4 + Math.min(s.hx, s.hz), `kind ${s.kind} at ${s.x | 0},${s.z | 0}`);
  }
  for (const p of [...m.world.commandSites, ...m.world.spawns.flat()]) assert.ok(line.gap(p.x, p.z) > 6);
});

test('a streetcar brakes for a tank on the tracks, waits, and goes on when it leaves', () => {
  const { m, place } = tampa();
  const line = m.world.line!;
  const p = line.at(line.turn + 90);
  place(p.x, p.z, p.yaw + Math.PI / 2);
  let bell = false;
  const u = (): number => follow(m.motormen!.runs[0]!, m.tick).u - line.turn;
  for (let i = 0; i < 50 * TICK_RATE; i++) for (const e of step(m)) bell ||= e.k === 'tram' && e.n === 0 && e.run.goal === 0 && e.run.bell === 1;
  const waited = u();
  assert.ok(waited > 70 && waited < 82, `it waits ${waited} m along`);
  assert.ok(bell);
  const me = m.tanks[0]!.body;
  assert.ok(Math.hypot(me.x - p.x, me.z - p.z) < 0.5, 'the tank was not touched');
  place(m.world.spawns[0]![0]!.x, m.world.spawns[0]![0]!.z, 0);
  for (let i = 0; i < 15 * TICK_RATE; i++) step(m);
  assert.ok(u() > waited + 30);
});

test('a tank that cuts in is shoved and not swallowed', () => {
  const { m, place } = tampa();
  const line = m.world.line!;
  while (follow(m.motormen!.runs[0]!, m.tick).v < 7) step(m);
  const s = m.world.trams[0]!;
  const p = line.at(follow(m.motormen!.runs[0]!, m.tick).u + 12);
  place(p.x, p.z, p.yaw + Math.PI / 2);
  for (let i = 0; i < 6 * TICK_RATE; i++) step(m);
  const b = m.tanks[0]!.body;
  const [x, z] = [b.x - s.x, b.z - s.z];
  assert.ok(Math.abs(x * s.sin + z * s.cos) > s.hz + 1 || Math.abs(x * s.cos - z * s.sin) > s.hx + 1, 'clear of the streetcar');
  assert.ok(Number.isFinite(b.x) && Math.abs(b.y - m.world.ground(b.x, b.z, b.y + 1)) < 1.5);
});

test('shells and rays meet a streetcar where it is, and its wreck stays there', () => {
  const { m } = tampa();
  while (follow(m.motormen!.runs[0]!, m.tick).u < m.world.line!.turn + 60) step(m);
  const s = m.world.trams[0]!;
  const ray = (): number | undefined => m.world.raycast(s.x + s.cos * 8, s.y0 + 1.5, s.z - s.sin * 8, -s.cos, 0, s.sin, 12)?.id;
  assert.equal(ray(), s.id);
  m.hurtSolid(s, 200, 1, 0, 1, null);
  assert.equal(m.world.state[s.id], 0, 'one shell is not enough');
  m.hurtSolid(s, 300, 1, 0, 1, null);
  assert.equal(m.world.state[s.id], 1);
  assert.notEqual(ray(), s.id);
  const at = [s.x, s.z];
  assert.ok(m.world.tread(s.x, s.z, s.y0 + 1) > m.world.plan.height(s.x, s.z) + 0.2, 'tanks climb over it');
  for (let i = 0; i < 200; i++) step(m);
  assert.deepEqual([s.x, s.z], at);
  assert.equal(follow(m.motormen!.runs[0]!, m.tick).v, 0);
});

test('players see the streetcars where the server has them, also when they join late', () => {
  const s = new Session({ seed: 5, mode: Mode.Coop, map: MapId.Tampa });
  const { match } = s;
  const seat = match.addSeat(1, 'Caleb', Team.A, true);
  const watch = (): { game: () => NetGame } => {
    let game: NetGame | null = null;
    s.watch(seat, (data) => {
      if (typeof data !== 'string') return;
      const msg = JSON.parse(data) as ServerMessage;
      if (msg.t === 'start') game = new NetGame(msg as MatchStart & { t: 'start' });
      else if (msg.t === 'ev') game?.receiveEvents(msg.e);
    });
    return { game: () => game! };
  };
  const agree = (g: NetGame): void => {
    Object.assign(g, { offset: null, latest: match.tick });
    g.moveTrams();
    g.world.trams.forEach((t, i) => {
      const own = match.world.trams[i]!;
      assert.ok(Math.hypot(t.x - own.x, t.z - own.z) < 0.02 && Math.abs(t.y0 - own.y0) < 0.01, `streetcar ${i} is ${Math.hypot(t.x - own.x, t.z - own.z)} m off`);
    });
  };
  const early = watch().game();
  for (let i = 0; i < 40 * TICK_RATE; i++) {
    match.pushInput(seat, { seq: i + 1, seen: match.tick, buttons: 0, aimYaw: 0, aimPitch: 0 });
    s.step();
    if (i % 97 === 0) agree(early);
  }
  match.hurtSolid(match.world.trams[1]!, 9999, 1, 0, 1, null);
  for (let i = 0; i < 5 * TICK_RATE; i++) s.step();
  agree(early);
  const late = watch().game();
  agree(late);
  assert.equal(late.world.state[late.world.trams[1]!.id], 1);
});

test('nothing that is put on a map stands on any track, of trains or of streetcars', () => {
  const plan = MAPS[MapId.Tampa]!;
  assert.ok(isPlace(plan));
  const land = plan.land();
  assert.ok(land.data.tracks.length > 0, 'Tampa has a freight line as well');
  const [x, z] = points(land.data.tracks[0]!)[4]!;
  assert.ok(land.railGap(x, z) < 0.01);
  assert.equal(land.railGap(x + 300, z + 90) === 0, false);
  for (const seed of [1, 5, 9]) for (const s of new World(seed, plan).solids) {
    if (s.building >= 0 || s.kind === Kind.Tram || s.kind === Kind.Edge || s.kind === Kind.Parapet || s.y1 < -5) continue;
    assert.ok(land.railGap(s.x, s.z) > 1.4 + Math.min(s.hx, s.hz), `kind ${s.kind} at ${s.x | 0},${s.z | 0}`);
  }
});
