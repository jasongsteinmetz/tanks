import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AIR_LEAD, AIR_SECONDS, callAir } from '../src/shared/airstrike.ts';
import { MapId, Mode, SPECS, TankClass, Team, TICK_RATE } from '../src/shared/config.ts';
import { Match, type Tank } from '../src/shared/match.ts';
import { Session } from '../src/shared/session.ts';

function put(m: Match, t: Tank, x: number, z: number): void {
  Object.assign(t.body, { x, z, y: m.world.ground(x, z, 2), yaw: 0, v: 0 });
}

/** An open stretch of the desert with two tanks on it and nobody else. */
function field(mode: Mode): { m: Match; a: ReturnType<Match['addSeat']>; b: ReturnType<Match['addSeat']>; x: number; z: number } {
  const m = new Match({ seed: 5, mode, map: MapId.Desert });
  const a = m.addSeat(1, 'A', Team.A, true);
  const b = m.addSeat(2, 'B', mode === Mode.Versus ? Team.B : Team.A, true);
  m.tanks = m.tanks.filter((t) => t.seat || t.site === 0);
  for (let x = -200; x <= 200; x += 10) for (let z = -200; z <= 200; z += 10) {
    if (m.world.solids.some((s) => Math.abs(s.x - x) < s.hx + s.hz + 5 && s.z > z - 45 && s.z < z + 115)) continue;
    put(m, a.tank!, x, z);
    return { m, a, b, x, z };
  }
  throw new Error('no open ground');
}

function fly(m: Match): void {
  for (let i = 0; i < (AIR_LEAD + AIR_SECONDS + 0.5) * TICK_RATE; i++) {
    for (const t of m.tanks) if (t.brain) t.brain = null;
    m.tick++;
    const due = (m as unknown as { timers: { at: number; run: () => void }[] }).timers;
    for (let k = due.length - 1; k >= 0; k--) if (due[k]!.at <= m.tick) due.splice(k, 1)[0]!.run();
  }
}

test('each driver can call one plane in a match, even with a new tank', () => {
  const { m, a, b, x, z } = field(Mode.Coop);
  assert.ok(!callAir(m, a, x + 900, z), 'too far away');
  assert.ok(!callAir(m, a, Number.NaN, z));
  assert.ok(a.air, 'a refused call costs nothing');
  assert.ok(callAir(m, a, x, z + 70));
  assert.ok(!callAir(m, a, x, z + 70));
  assert.ok(b.air, 'the others keep theirs');
  a.tank!.protect = 0;
  m.hurt(a.tank!, 9999, null, Team.Machines, false);
  for (let i = 0; i < 12 * TICK_RATE; i++) m.step();
  assert.ok(a.tank);
  assert.ok(!callAir(m, a, a.tank.body.x, a.tank.body.z + 30));
});

test('a gun run destroys a machine, hurts a command tank and spares the own team', () => {
  const { m, a, b, x, z } = field(Mode.Coop);
  const boss = m.tanks.find((t) => t.site === 0)!;
  const drifter = m.addMachine(TankClass.Drifter, x, z + 70, 0);
  put(m, boss, x, z + 84);
  put(m, b.tank!, x, z + 56);
  b.tank!.protect = 0;
  const full = boss.hp;
  assert.ok(callAir(m, a, x, z + 70));
  fly(m);
  assert.ok(drifter.dead);
  assert.equal(a.kills, 1);
  assert.equal(b.tank!.hp, SPECS[TankClass.Player]!.hp);
  assert.ok(boss.hp < full * 0.85 && boss.hp >= full * 0.59, `command tank kept ${boss.hp} of ${full}`);
});

test('another player survives a gun run, and one who drives away is not hurt', () => {
  const { m, a, b, x, z } = field(Mode.Versus);
  const full = SPECS[TankClass.Player]!.hp;
  put(m, b.tank!, x, z + 70);
  b.tank!.protect = 0;
  assert.ok(callAir(m, a, x, z + 70));
  fly(m);
  assert.ok(b.tank && b.tank.hp >= full * 0.39 && b.tank.hp < full * 0.8, `kept ${b.tank?.hp}`);
  const hp = b.tank.hp;
  put(m, a.tank!, x, z);
  b.air = true;
  a.tank!.protect = 0;
  assert.ok(callAir(m, b, x, z));
  // Five seconds are enough to drive sideways out of the strip.
  put(m, a.tank!, x + 14, z);
  fly(m);
  assert.equal(a.tank!.hp, full);
  assert.equal(b.tank.hp, hp);
});

test('all players hear about the plane and its shells', () => {
  const s = new Session({ seed: 5, mode: Mode.Versus, map: MapId.Desert });
  const seats = [s.match.addSeat(1, 'A', Team.A, true), s.match.addSeat(2, 'B', Team.B, true)];
  const got = seats.map(() => ({ air: 0, rounds: 0, left: true }));
  seats.forEach((seat, i) => s.watch(seat, (d) => {
    if (typeof d !== 'string') return;
    const msg = JSON.parse(d);
    if (msg.t !== 'ev') return;
    for (const e of msg.e) {
      if (e.k === 'air') got[i]!.air++;
      if (e.k === 'round') got[i]!.rounds++;
      if (e.k === 'seats') got[i]!.left = e.seats.find((o: { id: number }) => o.id === 1).air;
    }
  }));
  const at = seats[0]!.tank!.body;
  s.air(seats[0]!, at.x * 0.8, at.z * 0.8);
  for (let i = 0; i < 7.5 * TICK_RATE; i++) s.step();
  assert.equal(got[0]!.air, 1);
  assert.equal(got[1]!.air, 1);
  assert.equal(got[0]!.rounds, 36);
  assert.equal(got[0]!.left, false);
});

test('an airstrike reaches the outer parts of a large map, but not the ground beyond it', () => {
  const m = new Match({ seed: 5, mode: Mode.Coop, map: MapId.Tampa });
  const a = m.addSeat(1, 'A', Team.A, true);
  const { x, z } = a.tank!.body;
  assert.ok(Math.max(Math.abs(x), Math.abs(z)) > 400, 'the team starts far from the middle');
  assert.equal(callAir(m, a, x, -m.world.half - 5), false);
  assert.equal(callAir(m, a, x + 40, z + 40), true);
});
