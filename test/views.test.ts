import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three/webgpu';
import { CameraView, Rig } from '../src/client/rig.ts';
import { DRIVABLE, MapId, Mode, SPECS, Team } from '../src/shared/config.ts';
import { Match } from '../src/shared/match.ts';
import { hullToWorld } from '../src/shared/tank.ts';

const m = new Match({ seed: 5, mode: Mode.Coop, map: MapId.Desert });
const b = m.addSeat(1, 'Caleb', Team.A, true).tank!.body;
const camera = new THREE.PerspectiveCamera(62, 1.6, 0.12, 1000);
const settle = (rig: Rig): void => {
  for (let i = 0; i < 240; i++) rig.update(1 / 60, b, m.world, camera);
  rig.aim(b, m.world, () => 0, (_o, _d, max) => max);
};

test('the wide view is further away, and the driver sits in the front of the hull', () => {
  const rig = new Rig();
  rig.face(b.yaw);
  settle(rig);
  const far = (): number => camera.position.distanceTo(new THREE.Vector3(b.x, b.y, b.z));
  const near = far();
  rig.setView(CameraView.Wide, b);
  settle(rig);
  assert.ok(far() > near * 1.6, `${far()} against ${near}`);
  rig.setView(CameraView.Driver, b);
  settle(rig);
  const ahead = (camera.position.x - b.x) * Math.sin(b.yaw) + (camera.position.z - b.z) * Math.cos(b.yaw);
  assert.ok(ahead > 1 && ahead < SPECS[b.cls]!.hz);
  assert.ok(camera.position.y > b.y + 1.4 && camera.position.y < b.y + 2.2);
});

test('changing the view keeps the spot that the player aims at', () => {
  const rig = new Rig();
  rig.face(b.yaw + 0.4);
  rig.pitch = -0.05;
  settle(rig);
  for (const view of [CameraView.Driver, CameraView.Chase, CameraView.Wide, CameraView.Driver]) {
    const before = rig.look.clone();
    rig.setView(view, b);
    settle(rig);
    const turn = Math.abs(Math.atan2(rig.look.x - b.x, rig.look.z - b.z) - Math.atan2(before.x - b.x, before.z - b.z));
    assert.ok(turn < 0.03, `view ${view} turned the gun by ${turn}`);
  }
});

for (const cls of DRIVABLE) test(`the gun never swings through the head of the driver: ${SPECS[cls]!.name}`, () => {
  const rig = new Rig();
  rig.view = CameraView.Driver;
  const own = { ...b, cls, pitch: 0, roll: 0 };
  const spec = SPECS[own.cls]!;
  const at = { x: 0, y: 0, z: 0 };
  for (own.gun of [-0.1, 0, 0.2]) for (own.turret = -0.8; own.turret < 0.8; own.turret += 0.02) {
    rig.update(1 / 60, own, m.world, camera);
    for (let s = 1.4; s < spec.gunLen; s += 0.1) {
      const flat = Math.cos(own.gun) * s;
      hullToWorld(own, Math.sin(own.turret) * flat, spec.gunY + Math.sin(own.gun) * s, spec.turretZ + Math.cos(own.turret) * flat, at);
      const gap = Math.hypot(at.x + own.x - camera.position.x, at.y + own.y - camera.position.y, at.z + own.z - camera.position.z);
      assert.ok(gap > 0.2, `${gap.toFixed(2)} m at turret ${own.turret.toFixed(2)}, gun ${own.gun}`);
    }
  }
});

test("the driver looks ahead along the hull and leans with it, while the gun aims elsewhere", () => {
  const rig = new Rig();
  rig.view = CameraView.Driver;
  const own = { ...b, yaw: 0.7, pitch: 0.12, roll: 0.08, turret: 1.4 };
  rig.yaw = own.yaw + 1.4;
  rig.pitch = 0.02;
  rig.update(1 / 60, own, m.world, camera);
  rig.aim(own, m.world, () => 0, (_o, _d, max) => max);
  const [ahead, up, at] = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, new THREE.Vector3()];
  hullToWorld(own, 0, 0, 1, ahead);
  hullToWorld(own, 0, 1, 0, up);
  assert.ok(camera.getWorldDirection(at).dot(new THREE.Vector3(ahead.x, ahead.y, ahead.z)) > 0.999);
  assert.ok(new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion).dot(new THREE.Vector3(up.x, up.y, up.z)) > 0.998);
  assert.ok(Math.abs(rig.heading - own.yaw) < 0.03, `${rig.heading}`);
  assert.ok(Math.abs(Math.atan2(rig.look.x - camera.position.x, rig.look.z - camera.position.z) - rig.yaw) < 0.01, 'the aim stays free');
  // In the sight, the picture follows the gun again.
  rig.setSight(true, own);
  rig.update(1 / 60, own, m.world, camera);
  assert.equal(rig.heading, rig.yaw);
});
