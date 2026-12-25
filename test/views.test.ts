import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three/webgpu';
import { CameraView, Rig } from '../src/client/rig.ts';
import { tankParts } from '../src/client/gfx/tankmodel.ts';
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
  assert.ok(camera.position.y > b.y + 1.2 && camera.position.y < b.y + 2.2);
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

/** Points all over a model, at most 5 cm apart. */
function points(g: THREE.BufferGeometry): [number, number, number][] {
  const [p, ix] = [g.getAttribute('position'), g.index];
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
  const out: [number, number, number][] = [];
  for (let i = 0; i < (ix ?? p).count; i += 3) {
    v.forEach((q, k) => q.fromBufferAttribute(p, ix ? ix.getX(i + k) : i + k));
    const n = Math.min(160, Math.ceil(Math.max(v[0].distanceTo(v[1]), v[1].distanceTo(v[2]), v[2].distanceTo(v[0])) / 0.05));
    for (let a = 0; a <= n; a++) for (let c = 0; c <= n - a; c++) {
      const q = v[0].clone().multiplyScalar((n - a - c) / n).addScaledVector(v[1], a / n).addScaledVector(v[2], c / n);
      out.push([q.x, q.y, q.z]);
    }
  }
  return out;
}

for (const cls of DRIVABLE) test(`the driver never looks into the turret or the gun: ${SPECS[cls]!.name}`, () => {
  const rig = new Rig();
  rig.view = CameraView.Driver;
  const spec = SPECS[cls]!;
  const own = { ...b, cls, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  const parts = tankParts(cls, Team.A);
  const turret = points(parts.turret).filter((p) => Math.hypot(p[0], p[2]) > 0.8);
  const gun = points(parts.gun).filter((p) => p[2] > 1.2);
  const eye = new THREE.Vector3();
  // Nothing may come between the eyes and the place where the picture begins, 12 cm ahead.
  const cut = (x: number, y: number, z: number): boolean => z > eye.z - 0.02 && z < eye.z + 0.13 && Math.abs(x - eye.x) < 0.2 && Math.abs(y - eye.y) < 0.095;
  for (own.gun of [spec.gunMin, -0.1, -0.05, 0, spec.gunMax]) for (let d = -180; d < 180; d += 3) {
    own.turret = (d * Math.PI) / 180;
    rig.update(1 / 60, own, m.world, camera);
    eye.copy(camera.position);
    const [s, c, gs, gc] = [Math.sin(own.turret), Math.cos(own.turret), Math.sin(own.gun), Math.cos(own.gun)];
    const where = `turret ${d}°, gun ${own.gun}`;
    // The turret stays out of the picture altogether.
    for (const [x, , z] of turret) assert.ok(z * c - x * s + spec.turretZ < eye.z, `turret beside the eyes at ${where}`);
    for (const [x, y, z] of gun) {
      const f = z * gc - y * gs;
      assert.ok(!cut(x * c + f * s, spec.gunY + y * gc + z * gs, spec.turretZ + f * c - x * s), `gun in the eyes at ${where}`);
    }
  }
  for (const [x, y, z] of points(parts.hull)) assert.ok(!cut(x, y, z), 'hull in the eyes');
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
