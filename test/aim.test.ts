import assert from 'node:assert/strict';
import { test } from 'node:test';
import { luckOf, scatter, spreadOf } from '../src/shared/aim.ts';
import { Btn, Mode, Part, TankClass, Team } from '../src/shared/config.ts';
import { Match } from '../src/shared/match.ts';
import { applyRecoil, type Body, gunRay, newBody, stepTank } from '../src/shared/tank.ts';
import { World } from '../src/shared/world.ts';
import { FIELD } from './field.ts';

const world = new World(1, FIELD);
const run = (b: Body, seconds: number, buttons: number, aimYaw = b.yaw + b.turret): void => {
  for (let i = 0; i < seconds * 40; i++) stepTank(world, b, { buttons, aimYaw, aimPitch: 0 }, [], () => {});
};
const tank = (): Body => newBody(TankClass.Player, -100, 0, -100, 0);

test('the circle grows with driving, turning, swinging and firing, and shrinks at rest', () => {
  const b = tank();
  run(b, 1, 0);
  const rest = spreadOf(b);
  run(b, 3, Btn.Forward);
  assert.ok(spreadOf(b) > rest * 4, 'driving fast');
  run(b, 9, 0);
  assert.ok(Math.abs(spreadOf(b) - rest) < rest * 0.05, 'small again');
  run(b, 0.6, Btn.Left);
  assert.ok(spreadOf(b) > rest * 2, 'turning');
  run(b, 9, 0);
  run(b, 0.6, 0, b.yaw + b.turret + 2);
  assert.ok(spreadOf(b) > rest * 2, 'swinging the turret');
  run(b, 12, 0);
  applyRecoil(b, 0.1);
  assert.ok(spreadOf(b) > rest * 3, 'firing');
  run(b, 9, 0);
  b.parts = Part.Gun;
  assert.ok(spreadOf(b) > rest * 1.9, 'a broken gun');
});

test('every shell stays inside the circle, and most land near the middle', () => {
  const b = tank();
  b.gun = 0.2;
  b.turret = 1;
  const g = { ...gunRay(b, { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 }) };
  let inner = 0;
  const mean = [0, 0, 0];
  for (let i = 0; i < 4000; i++) {
    const r = scatter({ ...g }, 0.02, luckOf(i));
    assert.ok(Math.abs(Math.hypot(r.dx, r.dy, r.dz) - 1) < 1e-9);
    const off = Math.acos(Math.min(1, r.dx * g.dx + r.dy * g.dy + r.dz * g.dz));
    assert.ok(off <= 0.02001);
    if (off < 0.01) inner++;
    mean[0]! += r.dx - g.dx;
    mean[1]! += r.dy - g.dy;
    mean[2]! += r.dz - g.dz;
  }
  assert.ok(inner > 1700 && inner < 1950, `${inner} of 4000 in the inner half`);
  for (const v of mean) assert.ok(Math.abs(v / 4000) < 0.0006, 'no drift to one side');
});

test('the browser can tell where its own shell goes', () => {
  const m = new Match({ seed: 2, mode: Mode.Solo });
  const seat = m.addSeat(1, 'Me', Team.A, true);
  for (let seq = 1; seq < 200; seq++) {
    const b = seat.tank!.body;
    m.pushInput(seat, { seq, seen: m.tick, buttons: seq > 100 ? Btn.Fire : Btn.Forward, aimYaw: b.yaw, aimPitch: 0.02 });
    m.step();
    const shot = m.events.find((e) => e.k === 'shell' && e.owner === seat.tank!.id);
    m.events.length = 0;
    if (!shot || shot.k !== 'shell') continue;
    assert.equal(shot.seq, seq);
    return;
  }
  assert.fail('no shot');
});
