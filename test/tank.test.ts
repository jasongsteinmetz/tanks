import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Btn, DT, MapId, Part, SPECS, TankClass, Team } from '../src/shared/config.ts';
import { wreckObstacle } from '../src/shared/match.ts';
import { applyRecoil, type Body, gunRay, newBody, overlap, stepTank } from '../src/shared/tank.ts';
import { MAPS } from '../src/shared/maps.ts';
import { Kind, RULES, World } from '../src/shared/world.ts';
import { FIELD } from './field.ts';

function drive(w: World, b: Body, seconds: number, buttons: number, aimYaw = b.yaw, each?: () => void): number {
  let crushed = 0;
  for (let i = 0; i < seconds / DT; i++) {
    stepTank(w, b, { buttons, aimYaw, aimPitch: 0 }, [], (s) => {
      w.state[s.id] = 1;
      crushed++;
    });
    each?.();
  }
  return crushed;
}

test('a tank gathers speed slowly, brakes harder and stops', () => {
  const w = new World(1, FIELD);
  const b = newBody(TankClass.Player, -70, 0, -100, 0);
  drive(w, b, 1, Btn.Forward);
  assert.ok(b.v > 2.5 && b.v < 6, `after 1 s: ${b.v}`);
  drive(w, b, 6, Btn.Forward);
  assert.ok(b.v > 12.5 && b.v <= 14.1, `top speed: ${b.v}`);
  drive(w, b, 1.6, Btn.Back);
  assert.ok(b.v < 1.5, `after braking: ${b.v}`);
  assert.ok(Math.abs(b.x + 70) < 0.05);
});

test('surge is faster, then overheats and must cool down', () => {
  const w = new World(1, FIELD);
  const b = newBody(TankClass.Player, -70, 0, -150, 0);
  drive(w, b, 7, Btn.Forward | Btn.Surge);
  assert.ok(b.v > 16, `${b.v}`);
  drive(w, b, 2, Btn.Forward | Btn.Surge);
  assert.ok(b.hot);
});

test('the turret follows the aim at its limited speed', () => {
  const w = new World(1, FIELD);
  const b = newBody(TankClass.Player, -70, 0, -100, 0);
  drive(w, b, 1, 0, 1.5);
  assert.ok(b.turret > 0.4 && b.turret < 0.75, `${b.turret}`);
  drive(w, b, 2, 0, 1.5);
  assert.ok(Math.abs(b.turret - 1.5) < 0.01, `${b.turret}`);
  const g = gunRay(b, { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 });
  assert.ok(g.dx > 0.99, 'a positive yaw points towards +x');
  assert.ok(Math.abs(Math.hypot(g.dx, g.dy, g.dz) - 1) < 1e-9);
});

test('a broken track slews the tank and two stop it', () => {
  const w = new World(1, FIELD);
  const b = newBody(TankClass.Player, -70, 0, -100, 0);
  b.parts = Part.TrackL;
  drive(w, b, 2, Btn.Forward);
  assert.ok(b.yaw > 0.2 && b.v < 4.5, `yaw ${b.yaw} speed ${b.v}`);
  b.parts |= Part.TrackR;
  drive(w, b, 3, Btn.Forward | Btn.Left);
  assert.ok(Math.abs(b.v) < 0.01 && Math.abs(b.w) < 0.01);
});

test('firing rocks the hull back and it settles again', () => {
  const w = new World(1, FIELD);
  const b = newBody(TankClass.Player, -70, 0, -100, 0);
  drive(w, b, 1, 0);
  applyRecoil(b, 0.9);
  let peak = 0;
  drive(w, b, 2, 0, 0, () => (peak = Math.max(peak, b.pitch)));
  assert.ok(peak > 0.03 && peak < 0.2, `peak ${peak}`);
  assert.ok(Math.abs(b.pitch) < 0.01, `rest ${b.pitch}`);
});

test('tanks break weak walls but never enter solid buildings or drown in a river', () => {
  for (const seed of [1, 2, 3]) {
    const w = new World(seed, MAPS[MapId.Tampa]!);
    const streets = w.paths.filter((p) => p.points.length > 40);
    let crushed = 0;
    // Wander from many places with changing controls.
    for (let n = 0; n < 40; n++) {
      const street = streets[(n * 7) % streets.length]!.points;
      const at = street[(n * 11) % street.length]!;
      const b = newBody(n % 2 ? TankClass.Player : TankClass.Hound, at[0], 0, at[1], n);
      b.y = w.ground(b.x, b.z, 3);
      for (let k = 0; k < 8; k++) {
        crushed += drive(w, b, 1.5, Btn.Forward | (k % 3 === 0 ? Btn.Left : k % 3 === 1 ? Btn.Right : 0) | (k % 4 === 0 ? Btn.Surge : 0));
        assert.ok(Number.isFinite(b.x + b.y + b.z + b.yaw + b.pitch + b.roll));
        assert.ok(!w.plan.deep(b.x, b.z, b.y), `in the river at ${b.x},${b.y},${b.z}`);
        w.near(b.x, b.z, 1, (s) => {
          if (s.kind !== Kind.Mass || s.y1 < b.y + 1) return;
          const [dx, dz] = [b.x - s.x, b.z - s.z];
          assert.ok(Math.abs(dx * s.cos - dz * s.sin) > s.hx || Math.abs(dx * s.sin + dz * s.cos) > s.hz, `inside building ${s.building}`);
        });
      }
    }
    assert.ok(crushed > 20, `${crushed} things broken`);
  }
});

test('a tank pushes a wreck along, slower than it drives, and never into a wall', () => {
  const w = new World(1, FIELD);
  const b = newBody(TankClass.Player, -70, 0, -100, 0);
  const wreck = { id: 1, tank: 1, cls: TankClass.Drifter, team: Team.Machines, x: -69.4, y: 0, z: -88, yaw: 0.7, pitch: 0, roll: 0, turret: 0, blown: false };
  const others = [wreckObstacle(wreck)];
  const go = (seconds: number, buttons: number): void => {
    for (let i = 0; i < seconds / DT; i++) stepTank(w, b, { buttons, aimYaw: 0, aimPitch: 0 }, others, () => {});
  };
  go(8, Btn.Forward);
  assert.ok(wreck.z > -70, `pushed to ${wreck.z}`);
  assert.ok(b.v > 2 && b.v < 7, `speed ${b.v}`);
  go(2, Btn.Back);
  const { x, z } = wreck;
  go(3, Btn.Back);
  assert.ok(wreck.x === x && wreck.z === z, 'it stays where it was pushed to');

  // Against a building it stops, and so does the tank.
  const full = new World(1);
  const house = full.solids.find((s) => RULES[s.kind]!.crush === Infinity && s.y0 < 0.5 && s.y1 > 4 && Math.min(s.hx, s.hz) > 5)!;
  const yaw = Math.atan2(house.sin, house.cos);
  for (const s of full.solids) if (s !== house) full.state[s.id] = 1;
  const at = (d: number) => ({ x: house.x - Math.sin(yaw) * (house.hz + d), z: house.z - Math.cos(yaw) * (house.hz + d) });
  const c = newBody(TankClass.Player, at(20).x, 0, at(20).z, yaw);
  const dead = { ...wreck, ...at(9), yaw: yaw + 0.6 };
  const near = [wreckObstacle(dead)];
  const press = (seconds: number): void => {
    for (let i = 0; i < seconds / DT; i++) stepTank(full, c, { buttons: Btn.Forward, aimYaw: 0, aimPitch: 0 }, near, () => {});
  };
  press(9);
  const held = { x: c.x, z: c.z };
  press(1);
  const o = near[0]!;
  const inside = overlap(o.x, o.z, o.hx, o.hz, Math.sin(o.yaw), Math.cos(o.yaw), house.x, house.z, house.hx - 0.05, house.hz - 0.05, house.sin, house.cos);
  assert.ok(!inside, 'the wreck stays out of the building');
  assert.ok(Math.hypot(c.x - held.x, c.z - held.z) < 0.15, `the tank is held up at ${held.x},${held.z}, but moved to ${c.x},${c.z}`);
});

test('overlap finds the shortest way out', () => {
  assert.equal(overlap(0, 0, 1, 1, 0, 1, 3, 0, 1, 1, 0, 1), false);
  assert.equal(overlap(0, 0, 1, 1, 0, 1, 1.5, 0.2, 1, 1, 0, 1), true);
  // Turned by 45 degrees the corner reaches further.
  const s = Math.SQRT1_2;
  assert.equal(overlap(0, 0, 1, 1, s, s, 2.3, 0, 1, 1, 0, 1), true);
  assert.equal(overlap(0, 0, 1, 1, s, s, 2.5, 0, 1, 1, 0, 1), false);
});

test('the movement step is cheap', () => {
  const w = new World(1);
  const tanks = Array.from({ length: 40 }, (_, i) => newBody(TankClass.Drifter, -200 + i * 10, 0, -90, 1.57));
  const start = performance.now();
  for (let t = 0; t < 400; t++) for (const b of tanks) stepTank(w, b, { buttons: Btn.Forward, aimYaw: 0, aimPitch: 0 }, [], (s) => (w.state[s.id] = 1));
  const each = (performance.now() - start) / 400;
  assert.ok(each < 6, `40 tanks took ${each.toFixed(2)} ms per tick, ${SPECS.length} classes`);
});

/** Two tanks on open ground, each run by its own controls, as in a match. */
function duel(a: Body, b: Body, seconds: number, ka: number, kb: number): void {
  const w = new World(1, FIELD);
  const as = (o: Body) => {
    const s = SPECS[o.cls]!;
    return { x: o.x, y: o.y, z: o.z, yaw: o.yaw, hx: s.hx, hz: s.hz, cls: o.cls, vx: Math.sin(o.yaw) * o.v + Math.cos(o.yaw) * o.slip, vz: Math.cos(o.yaw) * o.v - Math.sin(o.yaw) * o.slip };
  };
  for (let i = 0; i < seconds / DT; i++) {
    stepTank(w, a, { buttons: ka, aimYaw: a.yaw, aimPitch: 0 }, [as(b)], () => {});
    stepTank(w, b, { buttons: kb, aimYaw: b.yaw, aimPitch: 0 }, [as(a)], () => {});
    const sa = SPECS[a.cls]!;
    const sb = SPECS[b.cls]!;
    assert.ok(!overlap(a.x, a.z, sa.hx - 0.3, sa.hz - 0.3, Math.sin(a.yaw), Math.cos(a.yaw), b.x, b.z, sb.hx, sb.hz, Math.sin(b.yaw), Math.cos(b.yaw)), `they drove into each other in tick ${i}`);
  }
}

test('a heavy tank shoves a light one along, and hardly the other way round', () => {
  const run = (first: TankClass, second: TankClass): number => {
    const a = newBody(first, -70, 0, -100, 0);
    const b = newBody(second, -70, 0, -80, 0);
    a.v = 8;
    duel(a, b, 5, Btn.Forward, 0);
    return b.z + 80;
  };
  const light = run(TankClass.Command, TankClass.Hound);
  const heavy = run(TankClass.Hound, TankClass.Command);
  assert.ok(light > 8, `the light one was moved ${light}`);
  assert.ok(heavy < light / 2, `the heavy one was moved ${heavy}`);
});

/** A map on which only one thing of a kind still stands. */
function lonely(kind: Kind): { w: World; s: World['solids'][number]; level: number } {
  const w = new World(1, MAPS[MapId.Tampa]!);
  const s = w.solids.find((o) => o.kind === kind && !w.mounds.some((m) => Math.hypot(m.x - o.x, m.z - o.z) < 45))!;
  for (const o of w.solids) if (o !== s) w.state[o.id] = 1;
  return { w, s, level: w.ground(s.x, s.z, s.y0) };
}

test('crushing a car costs a slow or light tank more, and the hull climbs over what is left', () => {
  const kept = (cls: TankClass, v: number): { share: number; rise: number } => {
    const { w, s, level } = lonely(Kind.Car);
    for (const o of w.solids) if (o !== s && o.kind !== Kind.Car) o.y0 = -90;
    const b = newBody(cls, s.x - s.cos * 9, level, s.z + s.sin * 9, s.yaw + Math.PI / 2);
    b.v = v;
    let share = 1;
    let rise = 0;
    for (let i = 0; i < 2 / DT; i++) {
      const before = b.v;
      let hit = false;
      stepTank(w, b, { buttons: Btn.Forward, aimYaw: b.yaw, aimPitch: 0 }, [], (o) => {
        w.state[o.id] = 1;
        hit ||= o === s;
      });
      if (hit) share = b.v / before;
      rise = Math.max(rise, b.y - w.ground(b.x, b.z, b.y));
    }
    return { share, rise };
  };
  const fast = kept(TankClass.Player, 13);
  const slow = kept(TankClass.Player, 4);
  const light = kept(TankClass.Hound, 13);
  assert.ok(fast.share > 0.8 && fast.share < 1, `fast ${fast.share}`);
  assert.ok(slow.share < fast.share - 0.08, `slow ${slow.share}`);
  assert.ok(light.share < fast.share - 0.015, `light ${light.share}`);
  assert.ok(fast.rise > 0.1 && fast.rise < 1.2, `rise ${fast.rise}`);
});

test('a post that catches one corner turns the hull, and a flat wall does not', () => {
  const { w, s, level } = lonely(Kind.Mass);
  // Head-on into a wide face, then with only the left corner of the hull.
  const go = (side: number): Body => {
    const b = newBody(TankClass.Player, 0, level, 0, s.yaw);
    b.x = s.x - s.sin * (s.hz + 8) + s.cos * side;
    b.z = s.z - s.cos * (s.hz + 8) - s.sin * side;
    b.y = w.ground(b.x, b.z, 3);
    b.v = 9;
    for (let i = 0; i < 1.2 / DT; i++) stepTank(w, b, { buttons: Btn.Forward, aimYaw: b.yaw, aimPitch: 0 }, [], (o) => (w.state[o.id] = 1));
    return b;
  };
  const flat = go(0);
  const edge = go(-(s.hx + 1.1));
  assert.ok(Math.abs(flat.yaw - s.yaw) < 0.02, `flat ${flat.yaw - s.yaw}`);
  assert.ok(Math.abs(edge.yaw - s.yaw) > 0.04, `edge ${edge.yaw - s.yaw}`);
});

test('tracks in the air neither drive nor steer', () => {
  const w = new World(1, FIELD);
  const b = newBody(TankClass.Player, -70, 6, -100, 0);
  b.v = 5;
  drive(w, b, DT * 2, Btn.Forward | Btn.Left);
  const { v, w: turn } = b;
  drive(w, b, 0.4, Btn.Forward | Btn.Left);
  assert.ok(b.y > 1 && b.v === v && b.w === turn, `${b.y} ${b.v} ${b.w}`);
  drive(w, b, 1.5, Btn.Forward);
  assert.ok(b.v > v && b.y < 0.2);
});

test('softened steering turns slower, step by step, and keys turn as before', () => {
  const rate = (part: number): number => {
    const b = newBody(TankClass.Player, -70, 0, -100, 0);
    drive(new World(1, FIELD), b, 1.5, Btn.Left | part * Btn.Ease);
    return b.w;
  };
  const full = rate(0);
  assert.ok(Math.abs(full - SPECS[TankClass.Player].turn * 1.12) < 1e-6, `${full}`);
  for (const part of [1, 8, 16, 24, 31]) assert.ok(Math.abs(rate(part) - (full * part) / 32) < 1e-6, `${part}`);
});
