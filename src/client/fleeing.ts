// Somebody who races along a street with machines firing after them: a car or a police rider
// in the city, an old car or a lorry in the village. Only a picture: it never touches the
// match, and it stops at the first obstacle.

import * as THREE from 'three/webgpu';
import { attribute, vec3 } from 'three/tsl';
import { Team } from '../shared/config.ts';
import { lerp, type Rng } from '../shared/math.ts';
import type { Path, Road, World } from '../shared/world.ts';
import type { Sound } from './audio.ts';
import { blinkNode } from './gfx/blink.ts';
import { env } from './gfx/env.ts';
import { Blink, ModelBuilder } from './gfx/geo.ts';
import type { BeamSource } from './gfx/lights.ts';
import { truck } from './gfx/desertmodels.ts';
import { lorry, oldCar } from './gfx/rural.ts';
import { car } from './gfx/templates.ts';
import type { View } from './view.ts';

let paint: THREE.MeshStandardNodeMaterial | null = null;
const shapes = new Map<string, THREE.BufferGeometry>();

/** Paint for vehicles that only the picture knows. */
export function material(): THREE.MeshStandardNodeMaterial {
  if (paint) return paint;
  const m = new THREE.MeshStandardNodeMaterial();
  const c = attribute<'vec3'>('color', 'vec3');
  const s = attribute<'vec3'>('surf', 'vec3');
  // The builder marks painted parts with pure magenta.
  const key = c.x.greaterThan(0.99).and(c.y.lessThan(0.01)).and(c.z.greaterThan(0.99));
  const base = key.select(vec3(0.11, 0.02, 0.02), c);
  m.colorNode = base;
  m.roughnessNode = s.x.mul(0.6);
  m.metalnessNode = s.y;
  m.emissiveNode = base.mul(s.z).mul(blinkNode(attribute<'float'>('blink', 'float'), s.x));
  paint = m;
  return m;
}

function bike(): THREE.BufferGeometry {
  const m = new ModelBuilder(true);
  const black = { color: 0x0d0e10, rough: 0.5, metal: 0.4 };
  const white = { color: 0xb8bcc0, rough: 0.35, metal: 0.2 };
  const cloth = { color: 0x10141c, rough: 0.9, metal: 0 };
  for (const z of [-0.72, 0.78]) {
    m.cyl([0, 0.33, z], 0.33, 0.33, 0.14, 'x', { color: 0x0a0a0a, rough: 0.95, metal: 0 }, 18);
    m.cyl([0, 0.33, z], 0.17, 0.17, 0.15, 'x', { color: 0x70757a, rough: 0.4, metal: 0.9 }, 12);
  }
  m.box([0, 0.55, 0], [0.34, 0.4, 0.8], black);
  m.box([0, 0.85, 0.16], [0.36, 0.26, 0.55], white);
  m.box([0, 0.88, -0.38], [0.3, 0.12, 0.6], black);
  m.box([0, 1.02, 0.62], [0.52, 0.42, 0.18], white, [-0.4, 0, 0]);
  for (const s of [-1, 1]) {
    m.box([s * 0.32, 0.72, -0.62], [0.2, 0.36, 0.48], white);
    m.tube([[s * 0.05, 0.4, 0.78], [s * 0.1, 0.95, 0.55], [s * 0.38, 1.08, 0.42]], 0.025, black);
    // Rider.
    m.tube([[s * 0.13, 0.98, -0.26], [s * 0.26, 0.82, 0.14], [s * 0.24, 0.4, -0.06]], 0.085, cloth);
    m.tube([[s * 0.2, 1.44, -0.14], [s * 0.34, 1.2, 0.12], [s * 0.36, 1.1, 0.4]], 0.06, cloth);
    m.box([s * 0.22, 1.12, -0.72], [0.09, 0.09, 0.09], { color: s > 0 ? 0xff2010 : 0x2050ff, rough: 0.2, metal: 0, glow: 9, blink: s > 0 ? Blink.PoliceRed : Blink.PoliceBlue });
  }
  m.box([0, 1.25, -0.2], [0.42, 0.55, 0.26], cloth, [0.32, 0, 0]);
  m.cyl([0, 1.68, -0.02], 0.13, 0.15, 0.27, 'y', white, 14);
  m.box([0, 1.0, 0.75], [0.2, 0.14, 0.05], { color: 0xfff0d8, rough: 0.1, metal: 0, glow: 9 });
  m.box([0, 0.86, -0.85], [0.2, 0.07, 0.04], { color: 0xff2010, rough: 0.3, metal: 0, glow: 5 });
  return m.build();
}

export type Runner = 'car' | 'police' | 'oldcar' | 'lorry' | 'truck';

const MODELS: Record<Runner, () => THREE.BufferGeometry> = { police: bike, car: () => car(1, true).geometry, oldcar: () => oldCar(0).geometry, lorry: () => lorry(0).geometry, truck: () => truck(1).geometry };

/** A way through the map without obstacles. */
interface Run {
  length: number;
  /** True when something solid stands at its end. */
  crashes: boolean;
  /** Place and direction after some metres. */
  at(went: number): readonly [x: number, z: number, yaw: number];
}

/** Longest free run of a few along a straight street. */
function alongRoad(world: World, road: Road, r: Rng, near?: THREE.Vector3): Run | null {
  let best = { way: 1 as 1 | -1, start: 0, lane: 0, length: -1, hit: false };
  for (let i = 0; i < 8; i++) {
    const way = r.chance(0.5) ? 1 : -1;
    const here = near ? (road.vertical ? near.z : near.x) : r.range(road.from + 20, road.to - 20);
    const start = near ? here - way * 45 : here;
    const lane = road.at + r.range(-0.5, 0.5) * road.half;
    const end = way > 0 ? road.to : road.from;
    const max = Math.min(260, Math.abs(end - start) - 6);
    if (max < 30) continue;
    const [x, z] = road.vertical ? [lane, start] : [start, lane];
    const hit = world.raycast(x, world.ground(x, z, 2) + 0.8, z, road.vertical ? 0 : way, 0, road.vertical ? way : 0, max, true);
    const length = hit ? hit.t - 2.4 : max;
    if (length > best.length) best = { way, start, lane, length, hit: hit !== null };
  }
  if (best.length < 30) return null;
  const { way, start, lane, length, hit } = best;
  return {
    length,
    crashes: hit,
    at(went) {
      const sway = Math.sin(went * 0.09) * 0.8 * Math.min(1, (length - went) / 15);
      const turn = Math.cos(went * 0.09) * 0.07;
      const s = start + way * went;
      return road.vertical ? [lane + sway, s, way > 0 ? turn : Math.PI - turn] : [s, lane + sway, way > 0 ? Math.PI / 2 - turn : -Math.PI / 2 + turn];
    },
  };
}

/** Longest free run of a few along a winding lane. */
function alongPath(world: World, path: Path, r: Rng, near?: THREE.Vector3): Run | null {
  let best: Run | null = null;
  // Short lanes leave no room to speed up.
  if (path.points.length < 20) return null;
  for (let i = 0; i < 8; i++) {
    const way = r.chance(0.5) ? 1 : -1;
    const points = way > 0 ? path.points : [...path.points].reverse();
    let first = r.int(points.length - 12);
    if (near) {
      const d = (k: number): number => Math.hypot(points[k]![0] - near.x, points[k]![1] - near.z);
      let close = 0;
      for (let k = 1; k < points.length; k++) if (d(k) < d(close)) close = k;
      first = Math.max(0, close - 15);
    }
    const side = r.range(-0.45, 0.45) * path.half;
    const line: [number, number][] = [];
    for (let k = first; k < Math.min(points.length - 1, first + 87); k++) {
      const [ax, az] = points[Math.max(0, k - 1)]!;
      const [bx, bz] = points[k + 1]!;
      const len = Math.hypot(bx - ax, bz - az);
      line.push([points[k]![0] + ((bz - az) / len) * side, points[k]![1] - ((bx - ax) / len) * side]);
    }
    const far: number[] = [0];
    let hit = false;
    for (let k = 1; k < line.length && !hit; k++) {
      const [ax, az] = line[k - 1]!;
      const [dx, dz] = [line[k]![0] - ax, line[k]![1] - az];
      const len = Math.hypot(dx, dz);
      const met = world.raycast(ax, world.ground(ax, az, 3) + 0.8, az, dx / len, 0, dz / len, len + 2.6, true);
      hit = met !== null;
      far.push(far[k - 1]! + (met ? Math.max(0.01, met.t - 2.6) : len));
    }
    const length = far.at(-1)!;
    if (length < 30 || (best && length <= best.length)) continue;
    best = {
      length,
      crashes: hit,
      at(went) {
        let k = 1;
        while (k < far.length - 1 && far[k]! < went) k++;
        const [ax, az] = line[k - 1]!;
        const [bx, bz] = line[k]!;
        const len = Math.hypot(bx - ax, bz - az);
        const t = (went - far[k - 1]!) / len;
        // Turns a little before each bend, so that the corners do not show.
        const [cx, cz] = line[Math.min(line.length - 1, k + 1)]!;
        return [lerp(ax, bx, t), lerp(az, bz, t), Math.atan2(lerp(bx - ax, cx - bx, t * 0.5) || bx - ax, lerp(bz - az, cz - bz, t * 0.5) || bz - az)];
      },
    };
  }
  return best;
}

export class Fleeing {
  private readonly view: View;
  private readonly sound: Sound;
  private readonly world: World;
  private readonly mesh: THREE.Mesh;
  private readonly beam: BeamSource;
  private readonly police: boolean;
  private readonly run: Run | null;
  private readonly speed: number;
  private went = 0;
  private stopped = -1;
  private nextShot = 0.6;
  private nextSiren = 0;
  private dead = false;

  constructor(view: View, sound: Sound, world: World, way: Road | Path, kind: Runner, r: Rng, near?: THREE.Vector3) {
    this.view = view;
    this.sound = sound;
    this.world = world;
    this.police = kind === 'police';
    this.speed = kind === 'oldcar' || kind === 'lorry' || kind === 'truck' ? r.range(12, 16) : r.range(17, 23);
    this.run = 'points' in way ? alongPath(world, way, r, near) : alongRoad(world, way, r, near);
    this.dead = !this.run;
    let g = shapes.get(kind);
    if (!g) shapes.set(kind, (g = MODELS[kind]()));
    this.mesh = new THREE.Mesh(g, material());
    this.mesh.castShadow = true;
    this.beam = { x: 0, y: 0, z: 0, dx: 0, dy: -0.06, dz: 1, color: new THREE.Color(0xffe8c8), power: 420, range: 45, angle: 0.38, soft: 0.7 };
    if (this.dead) return;
    view.stage.scene.add(this.mesh);
    view.lights.beams.add(this.beam);
    this.move();
  }

  private move(): void {
    if (env.day.value) this.beam.power = 0;
    const [x, z, yaw] = this.run!.at(this.went);
    const y = this.world.ground(x, z, this.mesh.position.y + 1.5);
    this.mesh.position.set(x, y, z);
    this.mesh.rotation.set(0, yaw, this.police ? Math.cos(this.went * 0.09) * -0.21 : 0, 'YXZ');
    this.beam.dx = Math.sin(this.mesh.rotation.y);
    this.beam.dz = Math.cos(this.mesh.rotation.y);
    this.beam.x = x + this.beam.dx * 2.4;
    this.beam.y = y + 0.8;
    this.beam.z = z + this.beam.dz * 2.4;
  }

  /** Returns false when it is over. */
  update(dt: number, blocked: (x: number, z: number) => boolean): boolean {
    if (this.dead) return false;
    if (this.stopped >= 0) {
      if (env.time.value - this.stopped < 26) return true;
      this.end();
      return false;
    }
    const left = this.run!.length - this.went;
    this.went += this.speed * dt;
    this.move();
    const p = this.mesh.position;
    // Nobody drives through a tank.
    const rammed = blocked(p.x + this.beam.dx * 2, p.z + this.beam.dz * 2);
    this.nextSiren -= dt;
    if (this.police && this.nextSiren < 0) {
      this.nextSiren = 0.55;
      this.sound.play('weak', p.x, p.y + 1, p.z, 0.5, this.went % 24 < 12 ? 3.4 : 2.7);
    }
    this.nextShot -= dt;
    if (this.nextShot < 0) {
      this.nextShot = Math.random() < 0.7 ? 0.11 : 0.9 + Math.random();
      const d = 58;
      const fx = p.x - this.beam.dx * d;
      const fz = p.z - this.beam.dz * d;
      const fy = this.world.ground(fx, fz, p.y + 2) + 1.7;
      const dx = this.beam.dx + (Math.random() - 0.5) * 0.05;
      const dz = this.beam.dz + (Math.random() - 0.5) * 0.05;
      const len = Math.hypot(dx, -0.012, dz);
      this.view.effects.mg(fx, fy, fz, dx / len, -0.012 / len, dz / len, 60 + Math.random() * 30, Team.Machines, p.y);
      this.sound.mg(false, fx, fy, fz);
    }
    if (left > 0 && !rammed) return true;
    if (!this.run!.crashes && !rammed) {
      this.end();
      return false;
    }
    this.stopped = env.time.value;
    this.view.lights.beams.delete(this.beam);
    this.mesh.rotation.y += 0.5;
    this.mesh.rotation.z = this.police ? 1.3 : 0.1;
    this.view.effects.blast(p.x, p.y + 0.8, p.z, rammed ? 0.4 : 0.8);
    this.view.effects.fire(p.x, p.y + 0.6, p.z, 0.9, env.time.value + 24);
    this.sound.blast(0.9, p.x, p.y, p.z);
    return true;
  }

  end(): void {
    this.dead = true;
    this.mesh.removeFromParent();
    this.view.lights.beams.delete(this.beam);
  }
}
