import { DRIVABLE, TankClass, Team } from '../shared/config.ts';
import { mapOf } from '../shared/maps.ts';
import { skyIn } from './settings.ts';
import { World } from '../shared/world.ts';
import type { Quality } from './gfx/stage.ts';
import { View } from './view.ts';

const q = new URLSearchParams(location.search);
const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const t0 = performance.now();
const view = new View(canvas, Number(q.get('q') ?? 2) as Quality, q.has('gl'));
await Promise.all([view.init(), view.prepare()]);
const t1 = performance.now();
const world = new World(Number(q.get('seed') ?? 7), mapOf(q.get('map')), skyIn(q));
view.load(world);
const t2 = performance.now();
const num = (k: string, d: number): number => Number(q.get(k) ?? d);
const { street } = world.plan.views;
const x = num('x', street.x);
const z = num('z', street.z + 10);
const tank = view.tank(num('cls', TankClass.Player) as TankClass, num('team', Team.A) as Team);
tank.pose({ x: x + 2, y: world.ground(x + 2, z, 1), z, yaw: num('yaw', 0.4), pitch: 0, roll: 0, turret: num('turret', 0.5), gun: 0.03 }, 0);
tank.look(0, 0, num('cloak', 0));
// The tanks of the players side by side.
if (q.has('five')) {
  tank.root.visible = false;
  DRIVABLE.forEach((c, i) => {
    const tx = x + 11 - i * 5.5;
    view.tank(c, num('team', Team.A) as Team).pose({ x: tx, y: world.ground(tx, z, 1), z, yaw: num('yaw', 0.4), pitch: 0, roll: 0, turret: num('turret', 0.5), gun: 0.03 }, 0);
  });
}
// One of each machine side by side, starting left of the tank.
if (q.has('all')) {
  tank.root.visible = false;
  Object.values(TankClass).filter((c): c is TankClass => typeof c === 'number' && !DRIVABLE.includes(c as TankClass)).forEach((c, i) => {
    const tx = x + 11 - i * 5.5;
    view.tank(c, Team.Machines).pose({ x: tx, y: world.ground(tx, z, 1), z, yaw: num('yaw', 0.4), pitch: 0, roll: 0, turret: num('turret', 0.5), gun: 0.03 }, 0);
  });
}
const { camera } = view.stage;
camera.position.set(x + num('cx', 5), world.ground(x, z, 1) + num('cy', 3), z + num('cz', -9));
camera.lookAt(x + num('lx', 0), world.ground(x, z, 1) + num('ly', 2), z + num('lz', 12));
// Looks up at one of the people on the roofs.
const p = q.has('person') ? view.survivors!.group.children[num('person', 0)] : undefined;
if (p) {
  p.updateMatrixWorld(true);
  const away = num('away', 26);
  const a = Math.round(p.rotation.y / (Math.PI / 2)) * (Math.PI / 2) + num('side', 0.5);
  camera.position.set(p.position.x + Math.sin(a) * away, Math.max(p.position.y + num('above', -9), 2), p.position.z + Math.cos(a) * away);
  camera.lookAt(p.position.x, p.position.y + 0.5, p.position.z);
}
// Shoots out windows in the middle of the picture: single ones on the left, a larger hole on the right.
if (q.has('smash')) {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  const o = camera.position;
  for (const [u, v, r] of q.has('aim') ? [[0, 0, num('smash', 1)]] as const : [[-0.62, 0.1, 0.3], [-0.4, 0.45, 0.3], [-0.25, -0.1, 0.3], [0.4, 0.2, num('smash', 3) || 3]] as const) {
    const d = o.clone().set(u, v, 0.5).unproject(camera).sub(o).normalize();
    const hit = world.raycast(o.x, o.y, o.z, d.x, d.y, d.z, 200);
    if (hit) console.warn('broken', view.city!.smash(o.x + d.x * hit.t, o.y + d.y * hit.t, o.z + d.z * hit.t, r).length);
  }
}
if (q.has('bright')) view.stage.hemisphere.intensity = num('bright', 6);

view.stage.resize(innerWidth, innerHeight);
let frames = 0;
const w = window as unknown as Record<string, unknown>;
w.view = view;
w.world = world;
w.stats = { init: t1 - t0, load: t2 - t1, backend: view.stage.backend };
const loop = (): void => {
  view.update(1 / 30);
  const a = performance.now();
  view.render();
  frames++;
  (w.stats as Record<string, unknown>).frames = frames;
  (w.stats as Record<string, unknown>).last = performance.now() - a;
  (w.stats as Record<string, unknown>).info = { calls: view.stage.renderer.info.render.drawCalls, tris: view.stage.renderer.info.render.triangles };
  if (frames < num('frames', 4)) requestAnimationFrame(loop);
};
loop();
