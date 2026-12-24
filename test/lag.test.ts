import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NetGame } from '../src/client/netgame.ts';
import { Btn, DT, MapId, Mode, TankClass, Team } from '../src/shared/config.ts';
import { MAPS } from '../src/shared/maps.ts';
import type { Tank } from '../src/shared/match.ts';
import { Rng } from '../src/shared/math.ts';
import { decodeInput, type ServerMessage } from '../src/shared/protocol.ts';
import { Session } from '../src/shared/session.ts';

// Runs both ends of a connection on a made-up clock, so results never depend on this computer.
let clock = 0;
performance.now = () => clock;

interface Result {
  worst: number;
  /** Share of updates that moved the tank by more than 20 cm. */
  rough: number;
  notes: string[];
  travelled: number;
  /** Things that stand in one world and lie broken in the other after everything has arrived. */
  apart: string[];
  /** How far wrecks were pushed altogether. */
  pushed: number;
}

function drive(seed: number, delay: number, loss: number, seconds: number, jolts = false, endAt = Infinity, map: MapId = MapId.Village, wrecks = false): Result {
  const rng = new Rng(seed);
  const session = new Session({ seed, map, mode: Mode.Coop });
  const m = session.match;
  const seat = m.addSeat(1, 'Lag', Team.A, true);
  if (wrecks) {
    // Killed tanks lie in a ring around the player, who can go nowhere without pushing them.
    const me = seat.tank!.body;
    for (let i = 0; i < 7; i++) {
      const t = m.addMachine(([TankClass.Drifter, TankClass.Hound, TankClass.Sleeper] as const)[i % 3]!, 0, 0, 0);
      const a = (i / 7) * 6.283;
      Object.assign(t.body, { x: me.x + Math.sin(a) * 10, z: me.z + Math.cos(a) * 10, yaw: i * 1.9 });
      t.body.y = m.world.terrain(t.body.x, t.body.z);
      (m as unknown as { destroy(t: Tank, rack: boolean): void }).destroy(t, false);
    }
    m.events.length = 0;
  }
  const from = m.wrecks.map((w) => ({ ...w }));
  const pipes: { at: number; run: () => void }[][] = [[], []];
  const pass = (way: 0 | 1, run: () => void): void => {
    const lost = rng.chance(loss) ? 150 : 0;
    const last = pipes[way]!.at(-1)?.at ?? 0;
    pipes[way]!.push({ at: Math.max(last, clock + delay / 2 + rng.range(0, 15) + lost), run });
  };
  let game: NetGame | null = null;
  const out: Result = { worst: 0, rough: 0, notes: [], travelled: 0, apart: [], pushed: 0 };
  let updates = 0;
  session.watch(seat, (data) =>
    pass(0, () => {
      if (typeof data !== 'string') {
        const before = game!.own ? { ...game!.own.body } : null;
        game!.receiveState(data);
        if (!before || !game!.own || clock < 1500) return;
        updates++;
        const c = game!.correction;
        if (c > 0.2) out.rough++;
        if (c > 0.5) {
          const b = game!.own.body;
          out.notes.push(`t ${(clock / 1000).toFixed(2)} moved ${c.toFixed(2)} at ${b.x.toFixed(1)},${b.z.toFixed(1)} v ${before.v.toFixed(2)}>${b.v.toFixed(2)} press ${before.press.toFixed(2)}>${b.press.toFixed(2)} y ${before.y.toFixed(2)}>${b.y.toFixed(2)} waiting ${(game as unknown as { pending: unknown[] }).pending.length}`);
        }
        out.worst = Math.max(out.worst, c);
        return;
      }
      const msg = JSON.parse(data) as ServerMessage;
      if (msg.t === 'start') game = new NetGame(msg);
      else if (msg.t === 'ev') game!.receiveEvents(msg.e);
    }),
  );
  const flush = (): void => {
    for (const p of pipes) while (p.length && p[0]!.at <= clock) p.shift()!.run();
  };
  let held = 0;
  let buttons = 0;
  const calm = 4;
  for (let i = 0; i < Math.min(seconds + calm, endAt + 0.7) / DT; i++) {
    clock += DT * 1000;
    flush();
    if (--held <= 0) {
      held = 10 + rng.int(60);
      buttons = (rng.chance(0.85) ? Btn.Forward : Btn.Back) | [0, 0, Btn.Left, Btn.Right][rng.int(4)]! | (rng.chance(0.2) ? Btn.Surge : 0) | (rng.chance(0.3) ? Btn.Fire : 0);
    }
    if (i > seconds / DT) buttons = 0;
    if (game) {
      (game as NetGame).updateRemotes();
      const f = (game as NetGame).tick(buttons, i * 0.003, 0);
      if (f) pass(1, () => session.input(seat, decodeInput(f)!));
      out.travelled += Math.abs((game as NetGame).own?.body.v ?? 0) * DT;
    }
    // A push that the browser could not foresee, as when another player rams the tank.
    if (jolts && i % 37 === 0 && i < seconds / DT && seat.tank) {
      seat.tank.body.v += rng.range(-5, 9);
      seat.tank.body.yaw += rng.range(-0.5, 0.5);
    }
    if (i * DT >= endAt && !m.over) (m as unknown as { finish(team: Team, why: string): void }).finish(Team.A, 'The test is over');
    session.step();
  }
  // What the server sent last is still on its way.
  clock += 1000;
  flush();
  out.rough /= updates;
  for (const s of m.world.solids) if (m.world.state[s.id] !== game!.world.state[s.id]) out.apart.push(`${s.id} of kind ${s.kind}: ${m.world.state[s.id]} on the server`);
  for (const w of m.wrecks) {
    const there = game!.wrecks.find((x) => x.id === w.id);
    if (!there || Math.hypot(there.x - w.x, there.z - w.z) > 0.002 || Math.abs(there.yaw - w.yaw) > 0.002) out.apart.push(`wreck ${w.id}: ${w.x},${w.z} on the server, ${there?.x},${there?.z} for the player`);
    const was = from.find((x) => x.id === w.id);
    if (was) out.pushed += Math.hypot(was.x - w.x, was.z - w.z);
  }
  return out;
}

for (const { id: map, name } of MAPS) test(`wrecks can be pushed aside at 150 ms, and lie in the same place for everyone: ${name}`, () => {
  let pushed = 0;
  for (const seed of [1, 2, 3, 4]) {
    clock = 0;
    const r = drive(seed, 150, 0.02, 30, false, Infinity, map, true);
    console.log(`seed ${seed}: worst ${r.worst.toFixed(2)} m, ${(r.rough * 100).toFixed(2)}% rough, drove ${r.travelled.toFixed(0)} m, pushed ${r.pushed.toFixed(1)} m`);
    for (const n of r.notes.slice(0, 4)) console.log(`   ${n}`);
    assert.deepEqual(r.apart, []);
    assert.ok(r.rough < 0.02, `${(r.rough * 100).toFixed(1)}% of updates were rough`);
    pushed += r.pushed;
  }
  assert.ok(pushed > 10, `only ${pushed.toFixed(1)} m`);
});

for (const { id: map, name } of MAPS) test(`the player keeps exact control at 150 ms with late messages: ${name}`, () => {
  clock = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    clock = 0;
    const r = drive(seed, 150, 0.02, 60, false, Infinity, map);
    console.log(`seed ${seed}: worst ${r.worst.toFixed(2)} m, ${(r.rough * 100).toFixed(2)}% rough, drove ${r.travelled.toFixed(0)} m`);
    for (const n of r.notes.slice(0, 6)) console.log(`   ${n}`);
    // Whoever steers at random in narrow streets does not get far.
    assert.ok(r.travelled > 40, 'the tank drives');
    assert.deepEqual(r.apart, [], 'the same things are broken for everyone');
    assert.ok(r.rough < 0.02, `${(r.rough * 100).toFixed(1)}% of updates were rough`);
  }
});

for (const { id: map, name } of MAPS) test(`after unforeseen pushes both sides still agree on what is broken: ${name}`, () => {
  for (let seed = 1; seed <= 10; seed++) {
    clock = 0;
    assert.deepEqual(drive(seed, 250, 0.02, 40, true, Infinity, map).apart, [], `seed ${seed}`);
  }
});

test('nothing breaks for one player alone when the match ends in the middle of a drive', () => {
  for (let seed = 1; seed <= 24; seed++) {
    clock = 0;
    // The browser hears of the end late, and is compared soon after.
    assert.deepEqual(drive(seed, 250, 0.02, 12, seed % 2 === 0, 8 + seed * 0.13).apart, [], `seed ${seed}`);
  }
});

test('nothing needs correcting on a perfect connection', () => {
  clock = 0;
  const r = drive(3, 0, 0, 40);
  assert.ok(r.worst < 0.25, `${r.worst} ${r.notes.join('\n')}`);
});
