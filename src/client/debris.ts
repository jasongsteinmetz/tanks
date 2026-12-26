// Loose bricks, stones, boards and parts of vehicles that tumble, collide and pile up.
// Rapier moves them, in this browser only. They never touch the match itself: every player
// sees other ones, and tanks drive as if they were not there.

import type * as Rapier from '@dimforge/rapier3d-compat';
import { SPECS, type TankClass } from '../shared/config.ts';
import type { World } from '../shared/world.ts';

type Engine = typeof Rapier;

/** Outline of a piece. A box may be a brick or a board, and a sheet is bent metal. */
export const Form = { Rock: 0, Box: 1, Wheel: 2, Sheet: 3 } as const;
export type Form = (typeof Form)[keyof typeof Form];

export interface Piece {
  form: Form;
  /** Half its width, height and length. The axle of a wheel points along its height. */
  hx: number;
  hy: number;
  hz: number;
  color: number;
  /** How brightly it glows at first. */
  hot: number;
  /** Seconds since it was thrown. */
  age: number;
  /** Seconds left while it shrinks away, or Infinity. */
  left: number;
  x: number;
  y: number;
  z: number;
  /** Turn as a quaternion. */
  q: [number, number, number, number];
  asleep: boolean;
}

interface Inner extends Piece {
  body: Rapier.RigidBody;
  px: number;
  py: number;
  pz: number;
  pq: [number, number, number, number];
  tile: number;
}

/** Where a tank or a wreck is drawn. */
export interface Hull {
  id: number;
  cls: TankClass;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

interface Tile {
  ground: Rapier.Collider;
  solids: number[];
  /** Last time a piece was on it. */
  used: number;
}

const STEP = 1 / 60;
const TILE = 8;
const SPOTS = 8;
const TILES = 220;
/** Seconds in which a piece shrinks away to make room for new ones. */
const FADE = 0.7;
/** Milliseconds for one step at which the number of pieces goes down. */
const SLOW = 3.5;

/** Corners of a stone inside a cube with half side 1. The picture uses the same ones. */
export const ROCK: readonly (readonly [number, number, number])[] = [
  [-0.62, -0.8, -0.9], [0.7, -0.92, -0.6], [0.95, -0.7, 0.55], [-0.5, -0.9, 0.85], [-1, 0.1, -0.35], [0.35, 0.2, -1],
  [1, 0.25, 0.1], [0.15, 0.3, 1], [-0.85, 0.35, 0.6], [-0.3, 1, -0.3], [0.5, 0.85, 0.3],
];

let engine: Promise<Engine> | null = null;

/** Fetches the physics engine once. It is large, so nothing waits for it. */
export function fetchEngine(): Promise<Engine> {
  engine ??= import('@dimforge/rapier3d-compat').then(async (r) => {
    await r.init();
    return r;
  });
  return engine;
}

export class Debris {
  readonly pieces: Piece[] = [];
  /** Changes whenever a piece moved or came or went. */
  version = 0;
  /** Milliseconds that a step takes, on average. */
  cost = 0;
  private readonly list = this.pieces as Inner[];
  private readonly r: Engine;
  private readonly sim: Rapier.World;
  private readonly map: World;
  private readonly tiles = new Map<number, Tile>();
  private readonly blocks = new Map<number, { box: Rapier.Collider; users: number }>();
  private readonly hulls = new Map<number, { body: Rapier.RigidBody; to: Hull; from: Hull }>();
  private readonly fallen: Uint8Array;
  private owed = 0;
  private now = 0;
  private limit: number;
  private slow = 0;

  constructor(r: Engine, map: World, limit: number) {
    this.r = r;
    this.map = map;
    this.limit = limit;
    this.sim = new r.World({ x: 0, y: -9.8, z: 0 });
    this.sim.timestep = STEP;
    this.fallen = map.buildingState.slice();
    // The first step of all prepares the engine and takes long, so it happens before anything falls.
    this.sim.step();
  }

  /** Most pieces at one time. */
  get most(): number {
    return this.limit;
  }

  set most(n: number) {
    this.limit = n;
    while (this.list.length > n) this.drop(0);
  }

  /** Throws a piece. Its turn and spin are random. */
  add(form: Form, x: number, y: number, z: number, vx: number, vy: number, vz: number, hx: number, hy: number, hz: number, color: number, hot = 0): void {
    if (this.limit < 1 || !Number.isFinite(x + y + z)) return;
    // The oldest ones make room, a little ahead of time so that none vanishes at once.
    if (this.list.length >= this.limit) this.drop(0);
    const spare = Math.ceil(this.limit * 0.12);
    let leaving = this.list.length + spare - this.limit;
    for (let i = 0; i < this.list.length && leaving > 0; i++, leaving--) if (this.list[i]!.left === Infinity) this.list[i]!.left = FADE;

    const { r } = this;
    const q = randomTurn();
    const tile = this.tileOf(x, z);
    this.useTile(tile, y);
    // A piece that starts inside the ground would be thrown out of it.
    const floor = this.map.ground(x, z, y) + Math.max(hx, hy, hz) * 0.8;
    const at = Math.max(y, floor);
    const body = this.sim.createRigidBody(r.RigidBodyDesc.dynamic().setTranslation(x, at, z).setRotation({ x: q[0], y: q[1], z: q[2], w: q[3] })
      .setLinvel(vx, vy, vz).setAngvel({ x: turn(), y: turn(), z: turn() }).setLinearDamping(0.12).setAngularDamping(0.5).setSoftCcdPrediction(0.4));
    this.sim.createCollider(this.shape(form, hx, hy, hz).setDensity(2).setFriction(form === Form.Wheel ? 0.6 : 0.85).setRestitution(form === Form.Rock ? 0.12 : 0.22), body);
    this.list.push({ form, hx, hy, hz, color, hot, age: 0, left: Infinity, x, y: at, z, q, asleep: false, body, px: x, py: at, pz: z, pq: [...q], tile });
    this.version++;
  }

  private shape(form: Form, hx: number, hy: number, hz: number): Rapier.ColliderDesc {
    const { ColliderDesc } = this.r;
    if (form === Form.Wheel) return ColliderDesc.cylinder(hy, hx);
    if (form === Form.Rock) {
      const hull = ColliderDesc.convexHull(new Float32Array(ROCK.flatMap(([x, y, z]) => [x * hx, y * hy, z * hz])));
      if (hull) return hull;
    }
    return ColliderDesc.cuboid(hx, hy, hz);
  }

  /** Pushes pieces away from an explosion. */
  blast(x: number, y: number, z: number, size: number): void {
    const reach = 3 + size * 4;
    for (const p of this.list) {
      const dx = p.x - x;
      const dy = p.y - y + 0.6;
      const dz = p.z - z;
      const d = Math.hypot(dx, dy, dz);
      if (d > reach || p.age < 0.1) continue;
      const k = ((1 - d / reach) * 11 * Math.sqrt(size)) / Math.max(d, 0.4);
      const v = p.body.linvel();
      p.body.setLinvel({ x: v.x + dx * k, y: v.y + Math.abs(dy) * k + 1.5, z: v.z + dz * k }, true);
      p.body.setAngvel({ x: turn(), y: turn(), z: turn() }, true);
    }
  }

  /** Tells where tanks and wrecks are, so that they shove pieces aside. */
  place(list: readonly Hull[]): void {
    const seen = new Set<number>();
    for (const h of list) {
      seen.add(h.id);
      const old = this.hulls.get(h.id);
      if (old && old.to.cls === h.cls && Math.hypot(old.to.x - h.x, old.to.z - h.z) < 6) {
        Object.assign(old.to, h);
        continue;
      }
      if (old) this.sim.removeRigidBody(old.body);
      this.hulls.set(h.id, { body: this.hull(h), to: { ...h }, from: { ...h } });
    }
    for (const [id, h] of this.hulls) {
      if (seen.has(id)) continue;
      this.sim.removeRigidBody(h.body);
      this.hulls.delete(id);
    }
  }

  private hull(h: Hull): Rapier.RigidBody {
    const { RigidBodyDesc, ColliderDesc } = this.r;
    const s = SPECS[h.cls]!;
    const body = this.sim.createRigidBody(RigidBodyDesc.kinematicPositionBased().setTranslation(h.x, h.y, h.z).setRotation(turnOf(h)));
    // Small pieces fit under the belly, but not under the tracks.
    const belly = 0.42;
    this.sim.createCollider(ColliderDesc.cuboid(s.hx, (s.hullH - belly) / 2, s.hz).setTranslation(0, (s.hullH + belly) / 2, 0).setFriction(0.4), body);
    for (const side of [-1, 1]) this.sim.createCollider(ColliderDesc.cuboid(0.28, 0.24, s.hz * 0.86).setTranslation(side * (s.hx - 0.3), 0.3, 0).setFriction(0.7), body);
    this.sim.createCollider(ColliderDesc.cuboid(s.thx, (s.turretTop - s.hullH) / 2, s.thx).setTranslation(0, (s.turretTop + s.hullH) / 2, s.turretZ), body);
    return body;
  }

  /** Runs the simulation up to now. */
  update(dt: number): void {
    if (!this.list.length || dt <= 0) return;
    this.now += dt;
    this.owed += Math.min(dt, 0.1);
    const n = Math.min(3, Math.floor(this.owed / STEP));
    if (n) {
      this.keepUp();
      const start = performance.now();
      for (let i = 1; i <= n; i++) this.step(i / n);
      this.owed = Math.min(this.owed - n * STEP, STEP);
      this.watch((performance.now() - start) / n);
    }
    let moved = false;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i]!;
      p.age += dt;
      if (p.left !== Infinity && (p.left -= dt) <= 0) this.drop(i);
      if (!p.asleep || p.left !== Infinity || p.hot > 0) moved = true;
    }
    if (moved) this.version++;
  }

  private step(share: number): void {
    for (const { body, from, to } of this.hulls.values()) {
      for (const k of ['x', 'y', 'z', 'pitch', 'roll'] as const) from[k] += (to[k] - from[k]) * share;
      from.yaw = to.yaw;
      const at = body.translation();
      if (share === 1 && Math.abs(at.x - to.x) + Math.abs(at.y - to.y) + Math.abs(at.z - to.z) < 0.0005) {
        const q = turnOf(from);
        const old = body.rotation();
        if (Math.abs(q.x - old.x) + Math.abs(q.y - old.y) + Math.abs(q.z - old.z) < 0.0005) continue;
      }
      body.setNextKinematicTranslation({ x: from.x, y: from.y, z: from.z });
      body.setNextKinematicRotation(turnOf(from));
    }
    this.sim.step();
    for (const p of this.list) {
      const was = p.asleep;
      p.asleep = p.body.isSleeping();
      p.px = p.x;
      p.py = p.y;
      p.pz = p.z;
      for (let k = 0; k < 4; k++) p.pq[k] = p.q[k]!;
      if (was && p.asleep) continue;
      const t = p.body.translation();
      const q = p.body.rotation();
      p.x = t.x;
      p.y = t.y;
      p.z = t.z;
      p.q[0] = q.x;
      p.q[1] = q.y;
      p.q[2] = q.z;
      p.q[3] = q.w;
      const tile = this.tileOf(p.x, p.z);
      if (tile !== p.tile) {
        p.tile = tile;
        this.useTile(tile, p.y);
      }
    }
  }

  /** Position and turn between the last two steps, for smooth drawing. */
  pose(i: number, out: { x: number; y: number; z: number; q: [number, number, number, number]; size: number }): void {
    const p = this.list[i]!;
    const k = Math.min(1, this.owed / STEP);
    out.x = p.px + (p.x - p.px) * k;
    out.y = p.py + (p.y - p.py) * k;
    out.z = p.pz + (p.z - p.pz) * k;
    const sign = p.pq[0] * p.q[0] + p.pq[1] * p.q[1] + p.pq[2] * p.q[2] + p.pq[3] * p.q[3] < 0 ? -1 : 1;
    let len = 0;
    for (let j = 0; j < 4; j++) {
      const v = p.pq[j]! + (p.q[j]! * sign - p.pq[j]!) * k;
      out.q[j] = v;
      len += v * v;
    }
    len = Math.sqrt(len) || 1;
    for (let j = 0; j < 4; j++) out.q[j]! /= len;
    out.size = p.left === Infinity ? 1 : Math.max(0, p.left / FADE);
  }

  /** Follows walls that broke, houses that fell and pieces that got lost. */
  private keepUp(): void {
    const { map } = this;
    for (const [id, b] of this.blocks) {
      const broken = map.state[id] !== 0;
      if (broken === !b.box.isEnabled()) continue;
      b.box.setEnabled(!broken);
      if (broken) this.wake(map.solids[id]!.x, map.solids[id]!.z, Math.max(map.solids[id]!.hx, map.solids[id]!.hz) + 1);
    }
    for (let i = 0; i < this.fallen.length; i++) {
      if (map.buildingState[i] === this.fallen[i]) continue;
      this.fallen[i] = map.buildingState[i]!;
      if (this.fallen[i]! < 3) continue;
      const b = map.buildings[i]!;
      this.reshape(b.x, b.z, Math.hypot(b.hx, b.hz) + 3);
    }
    const lost = this.list.length ? this.list[Math.floor(Math.random() * this.list.length)]! : null;
    for (const p of this.list) {
      if (p.asleep && p !== lost) continue;
      const floor = map.ground(p.x, p.z, p.y + 1);
      if (p.y > floor - 0.6) continue;
      p.body.setTranslation({ x: p.x, y: floor + 0.3, z: p.z }, true);
      p.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    }
    for (const p of this.list) {
      const t = this.tiles.get(p.tile);
      if (t) t.used = this.now;
    }
    if (this.tiles.size > TILES) for (const [key, t] of this.tiles) if (this.now - t.used > 2) this.removeTile(key);
  }

  private wake(x: number, z: number, r: number): void {
    for (const p of this.list) if (p.asleep && Math.abs(p.x - x) < r && Math.abs(p.z - z) < r) p.body.wakeUp();
  }

  /** The heap of a fallen house buries what lay there, and changes the ground. */
  private reshape(x: number, z: number, r: number): void {
    for (const p of this.list) if (p.age > 1 && p.left === Infinity && Math.hypot(p.x - x, p.z - z) < r) p.left = FADE;
    const old: number[] = [];
    for (const key of this.tiles.keys()) if (Math.hypot(midOf(key).x - x, midOf(key).z - z) < r + TILE) old.push(key);
    for (const key of old) {
      this.removeTile(key);
      this.useTile(key, 1000);
    }
    this.wake(x, z, r + TILE);
  }

  /** Lowers the number of pieces when this computer cannot keep up. */
  private watch(ms: number): void {
    this.cost += (ms - this.cost) * 0.05;
    this.slow = ms > SLOW ? this.slow + 1 : Math.max(0, this.slow - 1);
    if (this.slow < 40 || this.limit <= 40) return;
    this.slow = 0;
    this.most = Math.max(40, Math.round(this.limit * 0.7));
  }

  // ---- the ground and what stands on it ----

  private tileOf(x: number, z: number): number {
    return (Math.floor(z / TILE) + 512) * 1024 + Math.floor(x / TILE) + 512;
  }

  private useTile(key: number, y: number): void {
    const known = this.tiles.get(key);
    if (known) {
      known.used = this.now;
      return;
    }
    const { map, sim } = this;
    const { ColliderDesc } = this.r;
    const { x, z } = midOf(key);
    // Rows run along z and columns along x, column by column.
    const heights = new Float32Array((SPOTS + 1) * (SPOTS + 1));
    for (let i = 0; i <= SPOTS; i++) for (let j = 0; j <= SPOTS; j++) heights[i * (SPOTS + 1) + j] = map.ground(x + (i / SPOTS - 0.5) * TILE, z + (j / SPOTS - 0.5) * TILE, y);
    const ground = sim.createCollider(ColliderDesc.heightfield(SPOTS, SPOTS, heights, { x: TILE, y: 1, z: TILE }).setTranslation(x, 0, z).setFriction(0.9));
    const solids: number[] = [];
    for (const s of map.around(x, z, TILE / 2)) {
      solids.push(s.id);
      const b = this.blocks.get(s.id);
      if (b) {
        b.users++;
        continue;
      }
      const box = sim.createCollider(ColliderDesc.cuboid(s.hx, Math.max(0.05, (s.y1 - s.y0) / 2), s.hz).setTranslation(s.x, (s.y0 + s.y1) / 2, s.z).setRotation({ x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) }).setFriction(0.7));
      if (map.state[s.id]) box.setEnabled(false);
      this.blocks.set(s.id, { box, users: 1 });
    }
    this.tiles.set(key, { ground, solids, used: this.now });
  }

  private removeTile(key: number): void {
    const t = this.tiles.get(key)!;
    this.sim.removeCollider(t.ground, true);
    for (const id of t.solids) {
      const b = this.blocks.get(id)!;
      if (--b.users) continue;
      this.sim.removeCollider(b.box, true);
      this.blocks.delete(id);
    }
    this.tiles.delete(key);
  }

  private drop(i: number): void {
    const [p] = this.list.splice(i, 1);
    this.sim.removeRigidBody(p!.body);
    this.version++;
  }

  /** Frees the memory of the simulation. */
  dispose(): void {
    this.list.length = 0;
    this.hulls.clear();
    this.tiles.clear();
    this.blocks.clear();
    this.sim.free();
    this.version++;
  }
}

const midOf = (key: number): { x: number; z: number } => ({ x: ((key % 1024) - 512 + 0.5) * TILE, z: (Math.floor(key / 1024) - 512 + 0.5) * TILE });

const turn = (): number => (Math.random() - 0.5) * 16;

function randomTurn(): [number, number, number, number] {
  const a = Array.from({ length: 4 }, () => Math.random() - 0.5);
  const l = Math.hypot(...a) || 1;
  return a.map((v) => v / l) as [number, number, number, number];
}

/** Turn of a hull: yaw, then nose up, then left side up. */
function turnOf(h: Pick<Hull, 'yaw' | 'pitch' | 'roll'>): { x: number; y: number; z: number; w: number } {
  const sy = Math.sin(h.yaw / 2);
  const cy = Math.cos(h.yaw / 2);
  const sx = Math.sin(-h.pitch / 2);
  const cx = Math.cos(h.pitch / 2);
  const sz = Math.sin(h.roll / 2);
  const cz = Math.cos(h.roll / 2);
  return { x: cy * sx * cz + sy * cx * sz, y: sy * cx * cz - cy * sx * sz, z: cy * cx * sz - sy * sx * cz, w: cy * cx * cz + sy * sx * sz };
}
