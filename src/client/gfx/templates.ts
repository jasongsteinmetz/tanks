// Models of the things that stand in the streets. All are made of simple solids and
// sized to match what the match itself uses for collisions.

import * as THREE from 'three/webgpu';
import { hashInt, Rng } from '../../shared/math.ts';
import { Blink, ModelBuilder, type PartStyle, Skin } from './geo.ts';
import { PAINT, type Template } from './pieces.ts';

const STEEL: PartStyle = { color: 0x4c4e52, rough: 0.45, metal: 0.8 };
const DARK: PartStyle = { color: 0x0f1012, rough: 0.7, metal: 0.2 };
const RUBBER: PartStyle = { color: 0x0c0c0c, rough: 0.92, metal: 0 };
const GLASS: PartStyle = { color: 0x07090b, rough: 0.06, metal: 0.2 };
const BODY: PartStyle = { color: PAINT, rough: 0.28, metal: 0.45 };
const RUST: PartStyle = { color: 0x4a2a17, rough: 0.9, metal: 0.3 };
const CONCRETE: PartStyle = { color: 0x5d5a54, rough: 0.9, metal: 0, blink: Skin.Concrete };

const finish = (m: ModelBuilder, loose = false): Template => ({ geometry: m.build(), loose });

function wheels(m: ModelBuilder, x: number, zs: readonly number[], r: number, w: number): void {
  for (const s of [-1, 1]) {
    for (const z of zs) {
      m.cyl([s * (x - w / 2), r, z], r, r, w, 'x', RUBBER, 12);
      m.cyl([s * (x + 0.005), r, z], r * 0.6, r * 0.55, 0.03, 'x', STEEL, 8);
    }
  }
}

function lampsOn(m: ModelBuilder, x: number, y: number, front: number, rear: number, on: boolean): void {
  for (const s of [-1, 1]) {
    m.box([s * x, y, front], [0.32, 0.13, 0.05], { color: on ? 0xfff2d8 : 0x9a978f, rough: 0.12, metal: 0, glow: on ? 5 : 0, blink: on ? Blink.Alarm : 0 }, undefined, 0);
    m.box([s * x, y + 0.08, rear], [0.28, 0.13, 0.05], { color: 0x8a0a06, rough: 0.2, metal: 0, glow: on ? 5 : 0.05, blink: on ? Blink.Alarm : 0 }, undefined, 0);
  }
}

/** `shape` 0 is a saloon, 1 an estate, 2 a pickup. */
export function car(shape: number, on: boolean): Template {
  const m = new ModelBuilder(true);
  const L = 2.25;
  const W = 1.76;
  m.profile([[-L, 0.34], [-L + 0.04, 0.86], [-L + 0.5, 0.93], [L - 1.15, 0.93], [L - 0.12, 0.78], [L, 0.6], [L - 0.04, 0.3]], W, 0, BODY, 0.05);
  const roof: [number, number][] = shape === 1 ? [[-L + 0.1, 0.92], [-L + 0.35, 1.43], [0.15, 1.45], [0.95, 0.92]] : shape === 2 ? [[-0.35, 0.92], [-0.25, 1.43], [0.35, 1.45], [0.98, 0.92]] : [[-L + 0.55, 0.92], [-1.15, 1.4], [0.1, 1.43], [0.92, 0.92]];
  // Glass all around under a painted roof, with pillars.
  m.profile(roof, W - 0.24, 0, GLASS, 0.06);
  const mid = (roof[1]![0] + roof[2]![0]) / 2;
  const len = roof[2]![0] - roof[1]![0];
  m.box([0, 1.44, mid], [W - 0.3, 0.05, len + 0.12], BODY, undefined, 0.02);
  for (const s of [-1, 1]) {
    m.box([s * (W / 2 - 0.13), 1.18, mid - 0.05], [0.05, 0.5, 0.09], BODY, undefined, 0);
    m.box([s * (W / 2 + 0.05), 0.98, 0.72], [0.16, 0.11, 0.1], BODY, undefined, 0);
    // Wheel arches and door seams.
    m.box([s * (W / 2 + 0.004), 0.62, -0.25], [0.012, 0.5, 0.02], DARK, undefined, 0);
    m.box([s * (W / 2 + 0.004), 0.62, 0.75], [0.012, 0.5, 0.02], DARK, undefined, 0);
    for (const z of [-L + 0.85, L - 0.8]) m.cyl([s * (W / 2 - 0.09), 0.4, z], 0.42, 0.42, 0.19, 'x', DARK, 12);
  }
  if (shape === 2) m.box([0, 0.94, -1.3], [W - 0.3, 0.03, 1.6], DARK, undefined, 0);
  wheels(m, 0.89, [-L + 0.85, L - 0.8], 0.33, 0.2);
  m.box([0, 0.42, L], [W - 0.1, 0.2, 0.1], DARK, undefined, 0.02);
  m.box([0, 0.44, -L], [W - 0.1, 0.22, 0.1], DARK, undefined, 0.02);
  m.box([0, 0.6, L - 0.01], [0.7, 0.13, 0.04], DARK, undefined, 0);
  lampsOn(m, 0.62, 0.68, L - 0.04, -L + 0.02, on);
  return finish(m);
}

/** Military HMMWV, 4.6 m long and 2.2 m wide. Armed ones carry a machine gun behind a shield on the roof. */
export function humvee(armed: boolean, color: number = PAINT): Template {
  const m = new ModelBuilder(true);
  const paint: PartStyle = { color, rough: 0.72, metal: 0.1 };
  const [front, rear] = [1.62, -1.62];
  m.box([0, 0.62, 0], [1.05, 0.26, 4.2], DARK, undefined, 0);
  // Tub between the wheels, engine bay and the box over the rear axle.
  m.box([0, 0.86, 0], [2.08, 0.56, 2.06], paint, undefined, 0.03);
  m.box([0, 0.86, 1.6], [1.3, 0.5, 1.2], paint, undefined, 0.02);
  m.box([0, 0.88, -1.62], [1.3, 0.5, 1.2], paint, undefined, 0.02);
  // Wide flat bonnet that falls towards the front, and the sloping back.
  m.profile([[0.98, 1.02], [0.98, 1.27], [1.5, 1.25], [2.14, 1.13], [2.26, 1.05], [2.26, 0.98]], 2.1, 0, paint, 0.03);
  m.profile([[-2.27, 1.0], [-2.27, 1.16], [-2.16, 1.24], [-1.0, 1.8], [-0.94, 1.8], [-0.94, 1.0]], 2.06, 0, paint, 0.03);
  // Cabin: glass all around under a flat roof.
  m.profile([[-0.98, 1.12], [-0.98, 1.76], [0.76, 1.76], [0.96, 1.22], [0.96, 1.12]], 1.9, 0, GLASS, 0.02);
  m.box([0, 1.8, -0.1], [2, 0.08, 1.86], paint, undefined, 0.03);
  m.box([0, 1.5, 0.88], [0.07, 0.54, 0.06], paint, [-0.355, 0, 0], 0);
  for (const s of [-1, 1]) {
    m.box([s * 0.95, 1.5, 0.87], [0.12, 0.58, 0.08], paint, [-0.355, 0, 0], 0);
    for (const z of [-0.92, -0.06]) m.box([s * 0.97, 1.46, z], [0.07, 0.62, 0.12], paint, undefined, 0);
    m.box([s * 0.97, 1.2, -0.02], [0.08, 0.16, 1.9], paint, undefined, 0.01);
    // Doors with their pressed cross, hinges and handles.
    for (const z of [-0.52, 0.42]) {
      m.box([s * 1.045, 0.93, z], [0.02, 0.6, 0.86], paint, undefined, 0);
      for (const lean of [-0.6, 0.6]) m.box([s * 1.058, 0.9, z], [0.014, 0.035, 0.84], paint, [lean, 0, 0], 0);
      m.box([s * 1.06, 1.13, z - 0.3], [0.03, 0.04, 0.15], DARK, undefined, 0);
    }
    for (const z of [-0.965, -0.05, 0.875]) m.box([s * 1.05, 0.93, z], [0.02, 0.6, 0.018], DARK, undefined, 0);
    m.box([s * 1.17, 1.42, 0.86], [0.2, 0.3, 0.05], DARK, undefined, 0.01);
    // Flat wings over tall wheels.
    for (const z of [front, rear]) {
      m.box([s * 0.86, 1.03, z], [0.44, 0.07, 1.22], paint, undefined, 0.01);
      m.box([s * 0.66, 0.78, z], [0.04, 0.44, 1.1], DARK, undefined, 0);
    }
    m.cyl([s * 0.76, 0.91, 2.25], 0.11, 0.11, 0.06, 'z', { color: 0x9a978f, rough: 0.12, metal: 0.1 }, 14);
    m.box([s * 0.98, 0.94, 2.2], [0.14, 0.1, 0.06], { color: 0xa85a14, rough: 0.3, metal: 0 }, undefined, 0);
    m.box([s * 0.86, 0.9, -2.27], [0.2, 0.1, 0.04], { color: 0x6a0a06, rough: 0.25, metal: 0, glow: 0.05 }, undefined, 0);
    m.box([s * 0.5, 0.56, 2.38], [0.07, 0.12, 0.14], STEEL, undefined, 0);
  }
  // Seven slots between round lamps, bumpers and the tow hooks.
  m.box([0, 0.87, 2.22], [1.9, 0.34, 0.07], paint, undefined, 0.02);
  for (let i = -3; i <= 3; i++) m.box([i * 0.145, 0.87, 2.262], [0.075, 0.25, 0.014], DARK, undefined, 0);
  m.box([0, 0.6, 2.28], [1.7, 0.18, 0.1], paint, undefined, 0.01);
  m.box([0, 0.86, -2.22], [1.96, 0.34, 0.07], paint, undefined, 0.02);
  m.box([0, 0.6, -2.27], [1.8, 0.18, 0.1], paint, undefined, 0.01);
  for (const s of [-1, 1]) for (const z of [front, rear]) {
    m.cyl([s * 0.92, 0.47, z], 0.47, 0.47, 0.32, 'x', RUBBER, 18);
    m.cyl([s * 1.083, 0.47, z], 0.27, 0.24, 0.03, 'x', paint, 14);
    m.cyl([s * 1.1, 0.47, z], 0.1, 0.09, 0.04, 'x', DARK, 8);
  }
  // Air inlet on the bonnet, and an aerial at the back.
  m.box([0.62, 1.32, 1.12], [0.34, 0.12, 0.26], DARK, undefined, 0.02);
  m.cyl([-0.9, 2.1, -1.95], 0.016, 0.007, 1.9, 'y', DARK, 5);
  if (armed) {
    m.cyl([0, 1.88, -0.2], 0.46, 0.46, 0.1, 'y', paint, 18);
    m.cyl([0, 1.935, -0.2], 0.36, 0.36, 0.02, 'y', DARK, 18);
    m.box([0, 2.13, 0.27], [0.8, 0.4, 0.04], paint, [-0.12, 0, 0], 0);
    for (const s of [-1, 1]) m.box([s * 0.47, 2.11, 0.08], [0.04, 0.36, 0.42], paint, [0, s * 0.42, 0], 0);
    m.box([0, 2.13, 0.2], [0.1, 0.13, 0.66], DARK, undefined, 0.01);
    m.cyl([0, 2.15, 0.94], 0.026, 0.022, 0.9, 'z', DARK, 8);
    m.box([0.15, 2.06, 0.1], [0.14, 0.2, 0.28], { color: 0x4a5030, rough: 0.7, metal: 0.2 }, undefined, 0.01);
  } else m.box([0, 1.87, -0.35], [0.9, 0.07, 0.7], paint, undefined, 0.02);
  return finish(m);
}

export function van(on: boolean): Template {
  const m = new ModelBuilder(true);
  m.profile([[-2.7, 0.4], [-2.7, 2.1], [-2.6, 2.18], [1.35, 2.18], [2.0, 1.35], [2.62, 1.2], [2.7, 0.4]], 1.96, 0, BODY, 0.05);
  m.box([0, 1.72, 1.71], [1.66, 0.72, 0.04], GLASS, [-0.66, 0, 0], 0);
  for (const s of [-1, 1]) {
    m.box([s * 0.985, 1.55, 1.05], [0.02, 0.5, 0.75], GLASS, undefined, 0);
    m.box([s * 0.985, 1.2, -0.2], [0.012, 1.4, 0.02], DARK, undefined, 0);
    m.box([s * 1.05, 1.45, 1.62], [0.14, 0.26, 0.09], DARK, undefined, 0);
    for (const z of [-1.75, 1.8]) m.cyl([s * 0.9, 0.42, z], 0.46, 0.46, 0.2, 'x', DARK, 12);
    m.box([s * 0.45, 1.6, -2.71], [0.6, 0.5, 0.02], GLASS, undefined, 0);
  }
  wheels(m, 0.98, [-1.75, 1.8], 0.37, 0.22);
  m.box([0, 0.5, 2.7], [1.9, 0.24, 0.1], DARK, undefined, 0.02);
  m.box([0, 0.5, -2.7], [1.9, 0.2, 0.1], DARK, undefined, 0.02);
  lampsOn(m, 0.75, 0.95, 2.66, -2.7, on);
  return finish(m);
}

export function bus(on: boolean): Template {
  const m = new ModelBuilder(true);
  m.box([0, 1.68, 0], [2.5, 2.5, 11.1], BODY, undefined, 0.12);
  m.box([0, 2.05, 0], [2.53, 0.95, 10.2], GLASS, undefined, 0);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 8; i++) m.box([s * 1.265, 2.05, -4.6 + i * 1.32], [0.02, 0.97, 0.09], BODY, undefined, 0);
    m.box([s * 1.262, 1.1, 0], [0.02, 0.12, 10.9], { color: 0xb8b2a2, rough: 0.4, metal: 0.1 }, undefined, 0);
  }
  m.box([0, 2.0, 5.56], [2.2, 1.15, 0.03], GLASS, undefined, 0);
  m.box([0, 2.78, 5.57], [1.7, 0.26, 0.03], { color: 0xffa020, rough: 0.4, metal: 0, glow: on ? 2.5 : 0 }, undefined, 0);
  m.box([0, 2.98, -1], [1.7, 0.14, 3.4], DARK, undefined, 0.03);
  if (on) m.box([0, 2.5, 0], [1.9, 0.04, 9.6], { color: 0xfff0c8, rough: 0.4, metal: 0, glow: 1.2, blink: Blink.Neon }, undefined, 0);
  wheels(m, 1.27, [-3.4, 3.5], 0.48, 0.3);
  lampsOn(m, 0.95, 0.75, 5.56, -5.56, on);
  return finish(m);
}

export function tanker(): Template {
  const m = new ModelBuilder(true);
  m.box([0, 1.55, 4.05], [2.4, 2.1, 1.7], BODY, undefined, 0.12);
  m.box([0, 2.02, 4.88], [2.05, 0.8, 0.05], GLASS, undefined, 0);
  m.box([0, 0.7, -0.4], [1, 0.3, 9], DARK, undefined, 0.02);
  m.cyl([0, 1.95, -1.2], 1.12, 1.12, 6.9, 'z', { color: 0xa8a39a, rough: 0.3, metal: 0.75 }, 20);
  for (const z of [-4.68, 2.28]) m.cyl([0, 1.95, z], 1.0, 0.85, 0.14, 'z', { color: 0x8a867e, rough: 0.35, metal: 0.75 }, 20);
  for (const z of [-3.4, -1.2, 1]) {
    m.cyl([0, 1.95, z], 1.15, 1.15, 0.09, 'z', STEEL, 20);
    m.cyl([0, 3.05, z + 0.5], 0.24, 0.22, 0.12, 'y', STEEL, 10);
  }
  for (const s of [-1, 1]) m.box([s * 1.09, 1.95, -1.2], [0.06, 0.42, 5.2], { color: 0xc23a10, rough: 0.5, metal: 0.2 }, undefined, 0);
  m.box([0, 1.7, -4.78], [0.6, 0.6, 0.03], { color: 0xffa000, rough: 0.5, metal: 0, glow: 0.2 }, [0, 0, Math.PI / 4], 0);
  wheels(m, 1.22, [-3.9, -2.7, 3.9], 0.5, 0.3);
  lampsOn(m, 0.9, 0.85, 4.92, -4.95, false);
  return finish(m);
}

export function lamp(dead: boolean): Template {
  const m = new ModelBuilder(true);
  m.box([0, 0.35, 0], [0.34, 0.7, 0.34], STEEL, undefined, 0.03);
  m.cyl([0, 4, 0], 0.1, 0.065, 7.6, 'y', STEEL, 8);
  m.tube([[0, 7.5, 0], [0, 8.02, 0.35], [0, 8.18, 1.2], [0, 8.12, 1.9]], 0.05, STEEL, 6);
  m.box([0, 8.1, 2.1], [0.32, 0.14, 0.82], DARK, undefined, 0.03);
  m.box([0, 8.02, 2.1], [0.24, 0.03, 0.64], { color: 0xffa040, rough: 0.3, metal: 0, glow: dead ? 0 : 9.5, blink: Blink.Lamp }, undefined, 0);
  return finish(m);
}

export function signal(): Template {
  const m = new ModelBuilder(true);
  m.cyl([0, 2.7, 0], 0.1, 0.08, 5.4, 'y', STEEL, 8);
  m.tube([[0, 5.3, 0], [0, 5.55, 1], [0, 5.6, 2.9]], 0.05, STEEL, 6);
  for (const [y, z] of [[4.9, 2.8], [3, 0.2]] as const) {
    m.box([0, y, z], [0.34, 0.95, 0.26], DARK, undefined, 0.03);
    for (const face of [-1, 1]) {
      m.cyl([0, y + 0.29, z + face * 0.14], 0.11, 0.11, 0.03, 'z', { color: 0xff1a08, rough: 0.3, metal: 0, glow: 9, blink: Blink.Signal }, 10);
      m.cyl([0, y, z + face * 0.14], 0.11, 0.11, 0.03, 'z', { color: 0x2a1a04, rough: 0.3, metal: 0 }, 10);
      m.cyl([0, y - 0.29, z + face * 0.14], 0.11, 0.11, 0.03, 'z', { color: 0x04200c, rough: 0.3, metal: 0 }, 10);
      m.box([0, y + 0.4, z + face * 0.2], [0.26, 0.02, 0.16], DARK, undefined, 0);
    }
  }
  return finish(m);
}

/** Bare or thinly leaved tree of unit height scale 1 = 7 m. */
export function tree(seed: number): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(hashInt(seed, 501));
  const bark: PartStyle = { color: 0x1d1712, rough: 0.95, metal: 0, blink: Blink.Sway };
  const leaf: PartStyle = { color: seed % 3 === 0 ? 0x2a2413 : 0x141c0d, rough: 0.8, metal: 0, blink: Blink.Sway };
  const limb = (a: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, depth: number): void => {
    const b = a.clone().addScaledVector(dir, len);
    const mid = a.clone().lerp(b, 0.5);
    const g = new THREE.CylinderGeometry(rad * 0.62, rad, len, depth > 1 ? 7 : 4, 1, true);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
    m.add(g, [mid.x, mid.y, mid.z], [0, 0, 0], bark);
    if (depth === 0) {
      // Most leaves are gone. A few hang on beside the bare twigs.
      for (let i = 0; i < 4; i++) {
        const d = dir.clone().add(new THREE.Vector3(r.range(-0.9, 0.9), r.range(-0.1, 0.7), r.range(-0.9, 0.9))).normalize();
        const len2 = r.range(0.4, 0.9);
        const twig = new THREE.CylinderGeometry(0.004, 0.012, len2, 3, 1, true);
        twig.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d));
        m.add(twig, [b.x + (d.x * len2) / 2, b.y + (d.y * len2) / 2, b.z + (d.z * len2) / 2], [0, 0, 0], bark);
      }
      for (let i = 0; i < 8; i++) {
        const s = r.range(0.1, 0.24);
        const p = new THREE.PlaneGeometry(s, s * 0.7);
        const at: [number, number, number] = [b.x + r.range(-0.6, 0.6), b.y + r.range(-0.4, 0.5), b.z + r.range(-0.6, 0.6)];
        const rot: [number, number, number] = [r.range(-1.2, 1.2), r.range(0, 6.3), r.range(-0.6, 0.6)];
        const back = p.clone();
        back.rotateY(Math.PI);
        m.add(p, at, rot, leaf);
        m.add(back, at, rot, leaf);
      }
      return;
    }
    const n = depth === 2 ? 4 : 3;
    for (let i = 0; i < n; i++) {
      const spread = 0.55 + r.next() * 0.35;
      const turn = (i / n) * Math.PI * 2 + r.range(-0.5, 0.5);
      const d = dir.clone().add(new THREE.Vector3(Math.cos(turn) * spread, 0.15, Math.sin(turn) * spread)).normalize();
      limb(b.clone().addScaledVector(dir, -len * r.range(0, 0.25)), d, len * r.range(0.6, 0.78), rad * 0.55, depth - 1);
    }
  };
  limb(new THREE.Vector3(0, -0.2, 0), new THREE.Vector3(r.range(-0.08, 0.08), 1, r.range(-0.08, 0.08)).normalize(), 3, 0.2, 2);
  return finish(m);
}

/** Two metres of fence, along x. */
export function fence(wood: boolean): Template {
  const m = new ModelBuilder(true);
  if (wood) {
    const st: PartStyle = { color: 0x43382b, rough: 0.92, metal: 0, blink: Skin.Wood };
    for (let i = 0; i < 9; i++) m.box([-0.92 + i * 0.23, 0.72 + ((i * 7) % 3) * 0.02, 0], [0.2, 1.44, 0.03], st, [0, 0, (((i * 5) % 7) - 3) * 0.008], 0);
    for (const y of [0.4, 1.1]) m.box([0, y, -0.05], [2, 0.08, 0.05], st, undefined, 0);
    m.box([-1, 0.75, -0.06], [0.1, 1.5, 0.1], st, undefined, 0);
  } else {
    m.cyl([-1, 0.78, 0], 0.035, 0.035, 1.56, 'y', STEEL, 6);
    m.cyl([0, 1.5, 0], 0.022, 0.022, 2, 'x', STEEL, 5);
    for (let i = 0; i < 9; i++) for (const s of [-1, 1]) m.box([-0.9 + i * 0.225, 0.75, 0], [0.012, 2, 0.012], STEEL, [0, 0, s * 0.72], 0);
  }
  return finish(m);
}

export function shelter(): Template {
  const m = new ModelBuilder(true);
  for (const z of [-1.8, 0, 1.8]) m.cyl([-0.6, 1.2, z], 0.04, 0.04, 2.4, 'y', STEEL, 6);
  m.box([0, 2.45, 0], [1.4, 0.08, 3.8], DARK, undefined, 0.02);
  for (const z of [-0.9, 0.9]) m.box([-0.6, 1.3, z], [0.02, 1.9, 1.7], { ...GLASS, blink: Skin.Glass }, undefined, 0);
  m.box([-0.35, 0.5, 0], [0.4, 0.06, 2.6], { color: 0x43382b, rough: 0.8, metal: 0, blink: Skin.Wood }, undefined, 0);
  m.box([0.05, 1.3, 1.86], [1.1, 1.8, 0.1], DARK, undefined, 0.02);
  m.box([0.05, 1.3, 1.8], [0.95, 1.62, 0.02], { color: 0x9fd8ff, rough: 0.3, metal: 0, glow: 1.6, blink: Blink.Neon }, undefined, 0);
  return finish(m);
}

export function pump(): Template {
  const m = new ModelBuilder(true);
  m.box([0, 0.1, 0], [0.9, 0.2, 1.6], CONCRETE, undefined, 0.02);
  m.box([0, 0.95, 0], [0.55, 1.5, 0.85], { color: 0xb02414, rough: 0.35, metal: 0.4 }, undefined, 0.04);
  for (const s of [-1, 1]) {
    m.box([s * 0.285, 1.25, 0], [0.02, 0.34, 0.6], { color: 0xc8f0ff, rough: 0.2, metal: 0, glow: 1.2, blink: Blink.Neon }, undefined, 0);
    m.tube([[s * 0.25, 1.5, 0.45], [s * 0.42, 1.0, 0.55], [s * 0.36, 0.5, 0.5], [s * 0.3, 0.95, 0.47]], 0.025, RUBBER, 5);
  }
  return finish(m);
}

export function freight(kind: number): Template {
  const m = new ModelBuilder(true);
  const paint: PartStyle = { color: PAINT, rough: 0.8, metal: 0.3, blink: Skin.Metal };
  m.box([0, 0.95, 0], [2.7, 0.3, 12.8], RUST, undefined, 0.02);
  if (kind === 0) {
    m.box([0, 2.45, 0], [2.9, 2.7, 12.4], paint, undefined, 0.05);
    m.box([0, 3.82, 0], [2.6, 0.12, 12.4], RUST, undefined, 0.02);
    for (const s of [-1, 1]) m.box([s * 1.47, 2.4, 0.8], [0.06, 2.4, 2.4], { color: 0x2a1c14, rough: 0.9, metal: 0.2, blink: Skin.Metal }, undefined, 0);
  } else {
    m.cyl([0, 2.45, 0], 1.32, 1.32, 11.8, 'z', { ...paint, blink: 0 }, 18);
    m.cyl([0, 3.8, 0], 0.4, 0.36, 0.3, 'y', RUST, 10);
    for (const z of [-4, 0, 4]) m.cyl([0, 2.45, z], 1.35, 1.35, 0.1, 'z', RUST, 18);
  }
  for (const z of [-4.6, -3, 3, 4.6]) for (const s of [-1, 1]) m.cyl([s * 0.75, 0.46, z], 0.46, 0.46, 0.14, 'x', STEEL, 12);
  for (const z of [-3.8, 3.8]) m.box([0, 0.55, z], [1.9, 0.35, 2.4], DARK, undefined, 0.02);
  return finish(m);
}

export function container(): Template {
  const m = new ModelBuilder(true);
  const paint: PartStyle = { color: PAINT, rough: 0.7, metal: 0.35, blink: Skin.Metal };
  m.box([0, 1.32, 0], [6.1, 2.5, 2.4], paint, undefined, 0.02);
  for (const x of [-3.03, 3.03]) for (const z of [-1.18, 1.18]) m.box([x, 1.3, z], [0.14, 2.6, 0.14], { ...paint, blink: 0 }, undefined, 0);
  for (const y of [0.08, 2.54]) for (const z of [-1.18, 1.18]) m.box([0, y, z], [6.2, 0.14, 0.12], { ...paint, blink: 0 }, undefined, 0);
  for (const z of [-0.8, -0.3, 0.3, 0.8]) m.cyl([3.12, 1.3, z], 0.025, 0.025, 2.3, 'y', STEEL, 6);
  return finish(m);
}

export function barrier(): Template {
  const m = new ModelBuilder(true);
  const g = (x: number, w: number): void => void m.add(
    new THREE.ExtrudeGeometry(new THREE.Shape([[-0.38, 0], [-0.36, 0.2], [-0.16, 0.42], [-0.1, 0.95], [0.1, 0.95], [0.16, 0.42], [0.36, 0.2], [0.38, 0]].map(([z, y]) => new THREE.Vector2(z, y))), { depth: w, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(x + w / 2, 0, 0),
    [0, 0, 0], [0, 0, 0], CONCRETE,
  );
  for (let i = 0; i < 6; i++) g(-1.33 + i * 0.533, 0.53);
  for (let i = 0; i < 3; i++) m.box([-1 + i, 0.7, 0], [0.5, 0.14, 0.27], { color: 0xb03a10, rough: 0.6, metal: 0 }, undefined, 0);
  return finish(m, true);
}

export function column(height: number): Template {
  const m = new ModelBuilder(true);
  const n = 5;
  for (let i = 0; i < n; i++) m.box([0, (height * (i + 0.5)) / n, 0], [0.7, height / n, 0.7], CONCRETE, undefined, 0);
  for (const [x, z] of [[-0.25, -0.25], [0.25, 0.25]] as const) m.cyl([x, height / 2, z], 0.02, 0.02, height, 'y', RUST, 4);
  return finish(m, true);
}

export function pillar(hx: number, hz: number, h: number): Template {
  const m = new ModelBuilder(true);
  m.box([0, h / 2, 0], [hx * 2, h, hz * 2], CONCRETE, undefined, 0.05);
  if (hx < 1) m.box([0, h - 0.4, 0], [hx * 2.9, 0.8, hz * 2.4], CONCRETE, undefined, 0.05);
  return finish(m);
}

export function parapet(hx: number, hz: number, h: number): Template {
  const m = new ModelBuilder(true);
  const alongX = hx > hz;
  m.box([0, h / 2 - 0.05, 0], [hx * 2, h, hz * 2], CONCRETE, undefined, 0);
  m.box([0, h - 0.03, 0], [hx * 2 + (alongX ? 0 : 0.14), 0.12, hz * 2 + (alongX ? 0.14 : 0)], CONCRETE, undefined, 0);
  return finish(m);
}


/** Tall station sign. */
export function poleSign(): Template {
  const m = new ModelBuilder(true);
  for (const x of [-0.18, 0.18]) m.cyl([x, 3.4, 0], 0.08, 0.08, 6.8, 'y', STEEL, 8);
  m.box([0, 7, 0], [2.6, 2, 0.34], DARK, undefined, 0.04);
  for (const s of [-1, 1]) {
    m.box([0, 7.45, s * 0.18], [2.3, 0.75, 0.02], { color: 0xff3010, rough: 0.3, metal: 0, glow: 4.5, blink: Blink.Neon }, undefined, 0);
    m.box([0, 6.55, s * 0.18], [2.3, 0.6, 0.02], { color: 0xfff0c0, rough: 0.3, metal: 0, glow: 2, blink: Blink.Neon }, undefined, 0);
  }
  return finish(m);
}

/** Piece of broken building about one metre across. The last two are bent bars. */
export function rubble(kind: number): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(hashInt(kind, 911));
  if (kind >= 6) {
    for (let i = 0; i < 4; i++) m.tube([[r.range(-0.4, 0.4), -0.2, r.range(-0.4, 0.4)], [r.range(-0.5, 0.5), 0.6, r.range(-0.5, 0.5)], [r.range(-0.9, 0.9), 1.1, r.range(-0.9, 0.9)]], 0.018, RUST, 4);
    m.box([0, 0, 0], [0.8, 0.3, 0.7], CONCRETE, undefined, 0);
    return finish(m);
  }
  const g = new THREE.IcosahedronGeometry(0.6, 0);
  const p = g.getAttribute('position');
  const flat = kind < 3 ? 0.35 : 0.8;
  for (let i = 0; i < p.count; i++) {
    // The same corner must move the same way in every face.
    const h = hashInt(Math.round(p.getX(i) * 50), Math.round(p.getY(i) * 50) * 131 + Math.round(p.getZ(i) * 50), kind) / 4294967296;
    const k = 0.65 + h * 0.6;
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * flat, p.getZ(i) * k * (kind % 2 ? 0.6 : 1));
  }
  g.computeVertexNormals();
  m.add(g, [0, 0, 0], [0, 0, 0], kind === 5 ? { color: 0x5e382b, rough: 0.95, metal: 0, blink: Skin.Brick } : { ...CONCRETE, color: [0x57534d, 0x4a4641, 0x625c52, 0x3e3b38, 0x57504a][kind]! });
  return finish(m);
}
