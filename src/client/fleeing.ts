// Somebody who races along a street with machines firing after them: a car or a HMMWV
// in the city, an old car or a lorry in the village. Only a picture: it never touches the
// match, and it stops at the first obstacle.

import * as THREE from 'three/webgpu';
import { attribute, vec3 } from 'three/tsl';
import { Team } from '../shared/config.ts';
import { lerp, type Rng } from '../shared/math.ts';
import type { Path, World } from '../shared/world.ts';
import type { Sound } from './audio.ts';
import { blinkNode } from './gfx/blink.ts';
import { env } from './gfx/env.ts';
import type { BeamSource } from './gfx/lights.ts';
import { truck } from './gfx/desertmodels.ts';
import { lorry, oldCar } from './gfx/rural.ts';
import { car, humvee } from './gfx/templates.ts';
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

export type Runner = 'car' | 'humvee' | 'oldcar' | 'lorry' | 'truck';

const MODELS: Record<Runner, () => THREE.BufferGeometry> = { humvee: () => humvee(true, 0x3b4129).geometry, car: () => car(1, true).geometry, oldcar: () => oldCar(0).geometry, lorry: () => lorry(0).geometry, truck: () => truck(1).geometry };

/** A way through the map without obstacles. */
interface Run {
  length: number;
  /** True when something solid stands at its end. */
  crashes: boolean;
  /** Place and direction after some metres. */
  at(went: number): readonly [x: number, z: number, yaw: number];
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
  private readonly run: Run | null;
  private readonly speed: number;
  private went = 0;
  private stopped = -1;
  private nextShot = 0.6;
  private dead = false;

  constructor(view: View, sound: Sound, world: World, way: Path, kind: Runner, r: Rng, near?: THREE.Vector3) {
    this.view = view;
    this.sound = sound;
    this.world = world;
    this.speed = kind === 'oldcar' || kind === 'lorry' || kind === 'truck' ? r.range(12, 16) : r.range(17, 23);
    this.run = alongPath(world, way, r, near);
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
    this.mesh.rotation.set(0, yaw, 0, 'YXZ');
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
    this.mesh.rotation.z = 0.1;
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
