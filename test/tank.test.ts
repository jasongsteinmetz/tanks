import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Btn, DT, Part, SPECS, TankClass } from '../src/shared/config.ts';
import { applyRecoil, type Body, gunRay, newBody, overlap, stepTank } from '../src/shared/tank.ts';
import { RIVER } from '../src/shared/city.ts';
import { Kind, World } from '../src/shared/world.ts';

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

/** A road with everything on it removed, for measuring how the tank handles. */
function openRoad(): World {
  const w = new World(1);
  for (const s of w.solids) if (Math.abs(s.x + 70) < 14 && s.kind !== Kind.Parapet && s.kind !== Kind.Edge) w.state[s.id] = 1;
  return w;
}

test('a tank gathers speed slowly, brakes harder and stops', () => {
  const w = openRoad();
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
  const w = openRoad();
  const b = newBody(TankClass.Player, -70, 0, -150, 0);
  drive(w, b, 7, Btn.Forward | Btn.Surge);
  assert.ok(b.v > 16, `${b.v}`);
  drive(w, b, 2, Btn.Forward | Btn.Surge);
  assert.ok(b.hot);
});

test('the turret follows the aim at its limited speed', () => {
  const w = openRoad();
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
  const w = openRoad();
  const b = newBody(TankClass.Player, -70, 0, -100, 0);
  b.parts = Part.TrackL;
  drive(w, b, 2, Btn.Forward);
  assert.ok(b.yaw > 0.2 && b.v < 4.5, `yaw ${b.yaw} speed ${b.v}`);
  b.parts |= Part.TrackR;
  drive(w, b, 3, Btn.Forward | Btn.Left);
  assert.ok(Math.abs(b.v) < 0.01 && Math.abs(b.w) < 0.01);
});

test('firing rocks the hull back and it settles again', () => {
  const w = openRoad();
  const b = newBody(TankClass.Player, -70, 0, -100, 0);
  drive(w, b, 1, 0);
  applyRecoil(b, 0.9);
  let peak = 0;
  drive(w, b, 2, 0, 0, () => (peak = Math.max(peak, b.pitch)));
  assert.ok(peak > 0.03 && peak < 0.2, `peak ${peak}`);
  assert.ok(Math.abs(b.pitch) < 0.01, `rest ${b.pitch}`);
});

test('tanks break weak walls but never enter solid buildings or the river', () => {
  for (const seed of [1, 2, 3]) {
    const w = new World(seed);
    let crushed = 0;
    // Wander from many places with changing controls.
    for (let n = 0; n < 40; n++) {
      const b = newBody(n % 2 ? TankClass.Player : TankClass.Hound, w.roads[n % 7]!.at, 0, -80 + n * 3, n);
      b.y = w.ground(b.x, b.z, 3);
      for (let k = 0; k < 8; k++) {
        crushed += drive(w, b, 1.5, Btn.Forward | (k % 3 === 0 ? Btn.Left : k % 3 === 1 ? Btn.Right : 0) | (k % 4 === 0 ? Btn.Surge : 0));
        assert.ok(Number.isFinite(b.x + b.y + b.z + b.yaw + b.pitch + b.roll));
        if (b.z > RIVER.z0 + 1 && b.z < RIVER.z1 - 1) assert.ok(b.y > -0.5, `in the river at ${b.x},${b.y},${b.z}`);
        w.near(b.x, b.z, 1, (s) => {
          if (s.kind !== Kind.Mass || s.y1 < b.y + 1) return;
          assert.ok(Math.abs(b.x - s.x) > s.hx || Math.abs(b.z - s.z) > s.hz, `inside building ${s.building}`);
        });
      }
    }
    assert.ok(crushed > 20, `${crushed} things broken`);
  }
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
