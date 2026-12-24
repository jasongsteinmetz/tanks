// People who made it to the roofs. They search the streets with flashlights and go dark
// when a tank fires or drives by below.

import * as THREE from 'three/webgpu';
import { clamp, Rng, hashInt } from '../../shared/math.ts';
import { Kind, Style, type World } from '../../shared/world.ts';
import { env } from './env.ts';
import type { Beams } from './extras.ts';
import { ModelBuilder } from './geo.ts';
import type { BeamSource, Lights } from './lights.ts';

const COUNT = 14;

interface Person {
  group: THREE.Group;
  arm: THREE.Group;
  cone: THREE.Mesh;
  beam: BeamSource;
  yaw: number;
  /** Clock value until which the person hides. */
  hidden: number;
  low: number;
  seed: number;
  signals: boolean;
}

function body(coat: number): THREE.BufferGeometry {
  const m = new ModelBuilder();
  m.style = { color: coat, rough: 0.9, metal: 0, glow: 0, blink: 0 };
  const dark = { color: 0x14161a };
  for (const s of [-1, 1]) {
    m.cyl([s * 0.1, 0.42, 0], 0.075, 0.095, 0.84, 'y', dark, 8);
    m.box([s * 0.1, 0.05, 0.05], [0.11, 0.1, 0.27], dark, undefined, 0.02);
  }
  m.loft([[-0.2, 0.12], [0.2, 0.12], [0.2, -0.12], [-0.2, -0.12]], [[-0.24, 0.13], [0.24, 0.13], [0.24, -0.13], [-0.24, -0.13]], 0.74, 1.42);
  m.box([0, 1.1, -0.2], [0.32, 0.46, 0.17], { color: 0x3b2f22 }, undefined, 0.05);
  m.cyl([0, 1.47, 0], 0.075, 0.07, 0.12, 'y', { color: 0x8a6a55 }, 8);
  m.add(new THREE.IcosahedronGeometry(0.125, 2), [0, 1.63, 0.01], [0, 0, 0], { color: 0x8a6a55 });
  m.add(new THREE.SphereGeometry(0.145, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.62), [0, 1.645, -0.02], [0.25, 0, 0]);
  m.cyl([-0.29, 1.12, 0.03], 0.05, 0.06, 0.56, 'y', undefined, 8);
  return m.build();
}

function armShape(coat: number): THREE.BufferGeometry {
  const m = new ModelBuilder();
  m.style = { color: coat, rough: 0.9, metal: 0, glow: 0, blink: 0 };
  m.cyl([0, 0, 0.24], 0.06, 0.045, 0.5, 'z', undefined, 8);
  m.cyl([0, 0, 0.56], 0.026, 0.036, 0.18, 'z', { color: 0x202225, metal: 0.6, rough: 0.4 }, 8);
  return m.build();
}

export class Survivors {
  readonly group = new THREE.Group();
  private readonly people: Person[] = [];
  private readonly lights: Lights;

  constructor(world: World, material: THREE.Material, beams: Beams, lights: Lights) {
    this.lights = lights;
    const r = new Rng(hashInt(world.seed, 4411));
    const roofs = world.buildings.filter((b) => !b.hollow && b.style !== Style.Tower && b.h < 34 && world.solids[b.first]!.kind === Kind.Mass);
    const coats = [0x5a2a1c, 0x2c3a4a, 0x4a4632].map((c) => ({ body: body(c), arm: armShape(c) }));
    for (let i = 0; i < COUNT && roofs.length; i++) {
      const b = roofs.splice(r.int(roofs.length), 1)[0]!;
      const side = r.int(4);
      const along = r.range(-0.7, 0.7);
      // On irregular buildings they stand on the largest part.
      const part = world.solids[b.first]!;
      const yaw = (side * Math.PI) / 2 + part.yaw;
      const out = 0.62;
      const a = side % 2 ? (side === 1 ? 1 : -1) * (part.hx - out) : along * part.hx;
      const c = side % 2 ? along * part.hz : (side === 0 ? 1 : -1) * (part.hz - out);
      const x = part.x + a * part.cos + c * part.sin;
      const z = part.z - a * part.sin + c * part.cos;
      const look = coats[i % coats.length]!;
      const group = new THREE.Group();
      group.position.set(x, b.y + b.h, z);
      const figure = new THREE.Mesh(look.body, material);
      const arm = new THREE.Group();
      arm.position.set(0.27, 1.32, 0.03);
      const cone = beams.make(11, 1.7, 0);
      cone.position.z = 0.66;
      arm.add(new THREE.Mesh(look.arm, material), cone);
      group.add(figure, arm);
      const beam: BeamSource = { x, y: 0, z, dx: 0, dy: -1, dz: 0, color: new THREE.Color(0xe8f0ff), power: 0, range: 48, angle: 0.17, soft: 0.6 };
      lights.beams.add(beam);
      this.group.add(group);
      this.people.push({ group, arm, cone, beam, yaw, hidden: 0, low: 0, seed: r.next() * 50, signals: r.chance(0.35) });
    }
  }

  /** Gunfire nearby makes them duck and switch off their lights. */
  scare(x: number, z: number): void {
    for (const p of this.people) {
      const d = Math.hypot(p.group.position.x - x, p.group.position.z - z);
      if (d < 75) p.hidden = env.time.value + 6 + (p.seed % 5);
    }
  }

  update(dt: number, camera: THREE.Camera): void {
    const t = env.time.value;
    for (const p of this.people) {
      const { group, arm, beam } = p;
      const far = group.position.distanceTo(camera.position);
      group.visible = far < 190;
      beam.power = 0;
      if (!group.visible) continue;
      if (Math.hypot(group.position.x - camera.position.x, group.position.z - camera.position.z) < 17) p.hidden = Math.max(p.hidden, t + 3);
      const hides = p.hidden > t;
      p.low += clamp((hides ? 1 : 0) - p.low, -dt * 0.7, dt * 3);
      // Slow sweeps with short stops, as someone who is looking for something.
      const s = t * 0.35 + p.seed;
      const sweep = Math.sin(s) * 0.7 + Math.sin(s * 2.7) * 0.16;
      group.rotation.y = p.yaw + sweep * 0.5;
      group.scale.y = 1 - p.low * 0.45;
      const dip = 0.62 + Math.sin(s * 1.7) * 0.2;
      arm.rotation.set(dip, sweep * 0.5, 0);
      // Three short flashes, then a pause: a call for help.
      const call = !p.signals || (t + p.seed) % 9 > 3 || Math.floor((t + p.seed) * 3) % 2 === 0;
      const on = p.low < 0.2 && call;
      p.cone.visible = on;
      if (!on) continue;
      const yaw = p.yaw + sweep;
      beam.dx = Math.sin(yaw) * Math.cos(dip);
      beam.dy = -Math.sin(dip);
      beam.dz = Math.cos(yaw) * Math.cos(dip);
      beam.x = group.position.x + Math.sin(yaw) * 0.7;
      beam.y = group.position.y + 1.2;
      beam.z = group.position.z + Math.cos(yaw) * 0.7;
      beam.power = 420;
    }
  }

  dispose(): void {
    for (const p of this.people) this.lights.beams.delete(p.beam);
    this.group.removeFromParent();
  }
}
