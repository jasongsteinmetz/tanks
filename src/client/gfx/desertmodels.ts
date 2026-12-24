// Models of the things that stand in the desert: oil wells, pumps, pipes, wrecks of the
// convoy, jets, guns, tents and palms. Their sizes match what the match uses for collisions.

import * as THREE from 'three/webgpu';
import { hashInt, Rng } from '../../shared/math.ts';
import { Blink, ModelBuilder, type PartStyle, Skin } from './geo.ts';
import { PAINT, type Template } from './pieces.ts';

type V3 = [number, number, number];

const IRON: PartStyle = { color: 0x3a3632, rough: 0.6, metal: 0.6 };
const DARK: PartStyle = { color: 0x171513, rough: 0.8, metal: 0.1 };
const RUBBER: PartStyle = { color: 0x141312, rough: 0.92, metal: 0 };
const GLASS: PartStyle = { color: 0x0b0f12, rough: 0.07, metal: 0.2, blink: Skin.Glass };
const BODY: PartStyle = { color: PAINT, rough: 0.6, metal: 0.2 };
const RUST: PartStyle = { color: 0x5e3a24, rough: 0.9, metal: 0.4, blink: Skin.Metal };
const STONE: PartStyle = { color: 0x9a8f7d, rough: 0.92, metal: 0, blink: Skin.Concrete };
const SAND: PartStyle = { color: 0xa08a62, rough: 0.7, metal: 0.25 };
const BURNT: PartStyle = { color: 0x40312a, rough: 0.92, metal: 0.2 };
const CANVAS: PartStyle = { color: 0x9b8a66, rough: 0.95, metal: 0, blink: Skin.Concrete };
const WOOD: PartStyle = { color: 0x7a6248, rough: 0.92, metal: 0, blink: Skin.Wood };

const finish = (m: ModelBuilder, loose = false): Template => ({ geometry: m.build(), loose });

function beam(m: ModelBuilder, a: V3, b: V3, w: number, h: number, style: PartStyle): void {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const g = new THREE.BoxGeometry(w, h, d.length());
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize()));
  m.add(g, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [0, 0, 0], style);
}

/** Triangles seen from both sides. */
function sheet(m: ModelBuilder, tris: readonly (readonly [V3, V3, V3])[], style: PartStyle): void {
  const pos: number[] = [];
  for (const [a, b, c] of tris) pos.push(...a, ...b, ...c, ...a, ...c, ...b);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  m.add(g, [0, 0, 0], [0, 0, 0], style);
}

function tyres(m: ModelBuilder, x: number, zs: readonly number[], r: number, w: number, hub: PartStyle, flat = false): void {
  for (const s of [-1, 1]) for (const z of zs) {
    m.cyl([s * (x - w / 2), flat ? r * 0.8 : r, z], r * (flat ? 0.75 : 1), r * (flat ? 0.75 : 1), w, 'x', flat ? BURNT : RUBBER, 14);
    m.cyl([s * (x + 0.01), flat ? r * 0.8 : r, z], r * 0.55, r * 0.45, 0.04, 'x', hub, 10);
  }
}

// ---- oil field ----

/** What is left of a wellhead after its charge went off. */
export function wellhead(): Template {
  const m = new ModelBuilder(true);
  m.box([0, 0.12, 0], [2.6, 0.5, 2.6], { ...STONE, color: 0x4a4038 });
  m.cyl([0, 0.75, 0], 0.42, 0.42, 1, 'y', RUST, 16);
  for (const y of [0.55, 0.95, 1.3]) m.cyl([0, y, 0], 0.62, 0.62, 0.12, 'y', IRON, 16);
  m.cyl([0.05, 1.6, 0], 0.28, 0.34, 0.6, 'y', RUST, 12);
  for (const s of [-1, 1]) {
    m.cyl([s * 0.75, 0.95, 0], 0.13, 0.13, 0.9, 'x', RUST, 10);
    m.cyl([s * 1.1, 0.95, 0], 0.26, 0.26, 0.1, 'x', IRON, 12);
  }
  m.tube([[0.3, 1.1, 0.4], [0.7, 1.5, 0.8], [1.2, 1.2, 1.3], [1.5, 0.3, 1.5]], 0.09, RUST, 8);
  beam(m, [-1.2, 0.2, -1.3], [0.5, 1.7, -1.1], 0.16, 0.16, RUST);
  beam(m, [1.4, 0.2, -1.6], [-1.6, 0.35, -1.9], 0.18, 0.18, RUST);
  return finish(m);
}

/** Pump with its beam at rest. */
export function pumpjack(): Template {
  const m = new ModelBuilder(true);
  const paint: PartStyle = { color: PAINT, rough: 0.6, metal: 0.35 };
  m.box([0, 0.15, -0.3], [1.7, 0.5, 6.2], STONE);
  for (const s of [-1, 1]) {
    beam(m, [s * 0.75, 0.3, 1.3], [s * 0.18, 4.3, 0.4], 0.2, 0.22, paint);
    beam(m, [s * 0.75, 0.3, -0.7], [s * 0.18, 4.3, 0.4], 0.2, 0.22, paint);
    m.box([s * 0.47, 2.1, 0.4], [0.1, 0.12, 1.1], paint, undefined, 0);
    // Crank with its counterweight.
    m.box([s * 0.62, 1.7, -2.3], [0.18, 2.3, 0.35], paint, [0.5, 0, 0]);
    m.cyl([s * 0.66, 1.05, -2.62], 0.72, 0.72, 0.3, 'x', { ...paint, color: 0x2f2c29 }, 20);
    beam(m, [s * 0.6, 2.5, -1.95], [s * 0.3, 4.6, -2.5], 0.1, 0.1, IRON);
  }
  const a = -0.13;
  m.box([0, 4.55, 0.1], [0.34, 0.55, 5.9], paint, [a, 0, 0]);
  m.box([0, 4.36, 0.4], [0.7, 0.35, 0.5], IRON);
  m.profile([[2.8, 3.7], [3.5, 4.1], [3.75, 4.9], [3.5, 5.75], [3, 5.4], [2.7, 4.8]], 0.4, 0, paint);
  m.cyl([0, 2.35, 3.62], 0.03, 0.03, 3.3, 'y', IRON, 6);
  m.cyl([0, 0.75, 3.62], 0.16, 0.2, 0.9, 'y', RUST, 10);
  m.box([0, 1.15, -2.3], [0.95, 1, 0.9], paint);
  m.box([0, 0.8, -3], [1, 0.8, 0.7], RUST);
  return finish(m);
}

/** Six metres of pipeline on low blocks. */
export function pipe(): Template {
  const m = new ModelBuilder(true);
  m.cyl([0, 0.8, 0], 0.4, 0.4, 6.05, 'z', { color: PAINT, rough: 0.6, metal: 0.45, blink: 0 }, 14);
  for (const z of [-2.95, 2.95]) m.cyl([0, 0.8, z], 0.5, 0.5, 0.1, 'z', RUST, 14);
  for (const z of [-1.6, 1.6]) {
    m.box([0, 0.1, z], [1.1, 0.7, 0.4], STONE);
    m.cyl([0, 0.8, z], 0.43, 0.43, 0.12, 'z', IRON, 14);
  }
  return finish(m);
}

// ---- the convoy ----

/** Military lorry with a canvas cover (0), civil lorry with a load (1) or a small bus (2). */
export function truck(look: number): Template {
  const m = new ModelBuilder(true);
  if (look === 2) {
    m.profile([[-3.3, 0.55], [-3.3, 2.45], [-3.15, 2.6], [2.8, 2.6], [3.1, 2.4], [3.3, 1.5], [3.3, 0.55]], 2.1, 0, BODY, 0.06);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 5; i++) m.box([s * 1.055, 1.95, -2.6 + i * 1.12], [0.02, 0.62, 0.95], GLASS, undefined, 0);
      m.box([s * 1.06, 1.25, -0.2], [0.02, 0.14, 6], { color: 0xb0502c, rough: 0.5, metal: 0.1 }, undefined, 0);
      m.box([s * 0.7, 0.95, 3.32], [0.28, 0.22, 0.04], { color: 0xc9c4b4, rough: 0.15, metal: 0.3 }, undefined, 0);
    }
    m.box([0, 1.95, 3.2], [1.85, 0.75, 0.05], GLASS, [-0.24, 0, 0], 0);
    m.box([0, 2.7, -0.6], [1.7, 0.08, 4.4], IRON, undefined, 0);
    for (const [x, z, w] of [[-0.3, -1.4, 0.8], [0.4, 0.3, 0.6], [-0.2, 1, 0.9]] as const) m.box([x, 2.95, z], [w, 0.42, 0.9], CANVAS, [0, x, 0]);
    tyres(m, 1.06, [-2.05, 2.05], 0.45, 0.28, BODY);
    return finish(m);
  }
  m.box([0, 0.85, -0.3], [0.9, 0.22, 6.4], DARK, undefined, 0);
  // Cab.
  m.profile([[0.95, 0.75], [0.95, 2.45], [1.15, 2.55], [2.05, 2.5], [2.3, 1.75], [3.3, 1.6], [3.36, 0.75]], 2.05, 0, BODY, 0.05);
  m.box([0, 2.1, 2.19], [1.75, 0.62, 0.04], GLASS, [-0.32, 0, 0], 0);
  for (const s of [-1, 1]) {
    m.box([s * 1.03, 2.05, 1.6], [0.02, 0.52, 0.75], GLASS, undefined, 0);
    m.box([s * 0.95, 0.98, 2.55], [0.42, 0.12, 1.5], BODY, undefined, 0.03);
    m.cyl([s * 0.72, 1.18, 3.36], 0.14, 0.14, 0.06, 'z', { color: 0xc9c4b4, rough: 0.15, metal: 0.3 }, 10);
    m.box([s * 1.15, 1.95, 2.15], [0.16, 0.3, 0.05], DARK, undefined, 0);
  }
  for (let i = -3; i <= 3; i++) m.box([i * 0.13, 1.15, 3.38], [0.05, 0.5, 0.04], DARK, undefined, 0);
  m.box([0, 0.68, 3.4], [2.2, 0.24, 0.14], IRON);
  // Bed.
  m.box([0, 1.12, -1.35], [2.3, 0.14, 4.2], WOOD, undefined, 0);
  for (const s of [-1, 1]) m.box([s * 1.13, 1.45, -1.35], [0.06, 0.6, 4.2], BODY, undefined, 0);
  for (const z of [-3.42, 0.72]) m.box([0, 1.45, z], [2.3, 0.6, 0.06], BODY, undefined, 0);
  if (look === 0) {
    const n = 7;
    const arc = (i: number): [number, number] => {
      const a = (i / n) * Math.PI;
      return [Math.cos(a) * 1.12, 1.72 + Math.sin(a) * 1.05];
    };
    for (let j = 0; j < 3; j++) {
      const [z0, z1] = [-3.4 + j * 1.37, -3.4 + (j + 1) * 1.37];
      for (let i = 0; i < n; i++) {
        const [p, q] = [arc(i), arc(i + 1)];
        const dip = (z: number): number => (z === z0 || z === z1 ? 0 : 0.06);
        const mid = (z0 + z1) / 2;
        for (const [a, b] of [[z0, mid], [mid, z1]] as const) sheet(m, [[[p[0], p[1] - dip(a), a], [q[0], q[1] - dip(a), a], [q[0], q[1] - dip(b), b]], [[p[0], p[1] - dip(a), a], [q[0], q[1] - dip(b), b], [p[0], p[1] - dip(b), b]]], CANVAS);
      }
    }
  } else {
    const r = new Rng(41);
    for (let i = 0; i < 9; i++) m.box([r.range(-0.7, 0.7), 1.5 + (i % 3) * 0.42, -3 + i * 0.4], [r.range(0.5, 1), 0.45, r.range(0.5, 0.9)], i % 3 === 1 ? CANVAS : i % 3 ? WOOD : { color: 0x6b4438, rough: 0.9, metal: 0 }, [0, r.range(-0.4, 0.4), 0]);
    m.cyl([0.2, 2.6, -1.6], 0.22, 0.22, 1.9, 'x', { color: 0x7d2f26, rough: 0.95, metal: 0, blink: Skin.Concrete }, 10);
  }
  tyres(m, 1.12, look === 0 ? [-2.7, -1.6, 2.35] : [-2.2, 2.35], 0.52, 0.32, BODY);
  return finish(m);
}

/** Burnt-out battle tank of the other army. */
export function hulk(): Template {
  const m = new ModelBuilder(true);
  m.profile([[-3.1, 0.55], [-3.15, 1.15], [-2.9, 1.35], [2.3, 1.35], [3.15, 0.95], [2.75, 0.42], [-2.7, 0.42]], 2, 0, BURNT, 0.04);
  for (const s of [-1, 1]) {
    m.box([s * 1.36, 1.22, -0.1], [0.68, 0.07, 6], BURNT, undefined, 0);
    m.profile([[-3.1, 0.6], [-2.7, 0.05], [2.6, 0.05], [3.12, 0.6], [2.9, 1.02], [-2.9, 1.05]], 0.52, s * 1.36, { ...DARK, color: 0x2a211b }, 0.04);
    for (let i = 0; i < 5; i++) m.cyl([s * 1.63, 0.46, -2 + i * 0.98], 0.41, 0.41, 0.08, 'x', BURNT, 16);
    for (const z of [-2.68, 2.68]) m.cyl([s * 1.63, 0.62, z], 0.32, 0.32, 0.08, 'x', IRON, 12);
  }
  // The turret was lifted and came down askew.
  const g = new THREE.SphereGeometry(1.25, 20, 7, 0, Math.PI * 2, 0, Math.PI / 2);
  g.scale(1, 0.62, 1.12);
  m.add(g, [0.18, 1.34, 0.32], [0.07, 0.5, -0.09], BURNT);
  const gun = 0.5;
  beam(m, [0.18 + Math.sin(gun) * 1.1, 1.66, 0.32 + Math.cos(gun) * 1.1], [0.18 + Math.sin(gun) * 4.4, 1.32, 0.32 + Math.cos(gun) * 4.4], 0.17, 0.17, BURNT);
  m.cyl([-0.25, 2.05, 0], 0.32, 0.3, 0.1, 'y', DARK, 14);
  m.cyl([0.62, 2.02, 0.05], 0.3, 0.3, 0.06, 'y', BURNT, 14);
  m.cyl([0.95, 2.2, -0.22], 0.3, 0.3, 0.06, 'x', BURNT, 14);
  return finish(m);
}

/** Field gun with spread trails. */
export function gun(): Template {
  const m = new ModelBuilder(true);
  tyres(m, 0.95, [0.2], 0.48, 0.24, SAND);
  m.box([0, 0.75, 0.15], [1.4, 0.3, 0.5], SAND);
  for (const s of [-1, 1]) {
    beam(m, [s * 0.3, 0.7, 0], [s * 1.05, 0.12, -2.5], 0.16, 0.2, SAND);
    m.box([s * 1.05, 0.12, -2.55], [0.4, 0.34, 0.1], SAND);
    m.box([s * 0.55, 1.2, 0.45], [0.85, 0.95, 0.04], SAND, [0.12, s * 0.16, 0], 0);
  }
  m.box([0, 1.12, -0.1], [0.42, 0.42, 1.3], SAND);
  beam(m, [0, 1.15, 0.4], [0, 1.6, 2.5], 0.17, 0.17, { ...SAND, metal: 0.4 });
  beam(m, [0, 1.38, 0.2], [0, 1.6, 1.3], 0.13, 0.13, IRON);
  m.box([0, 1.64, 2.62], [0.3, 0.26, 0.34], IRON);
  return finish(m);
}

/** Fighter parked on the ground, some with a broken back. */
export function jet(broken: boolean): Template {
  const m = new ModelBuilder(true);
  const skin: PartStyle = { color: broken ? 0x6d6152 : 0x9b8b6b, rough: 0.6, metal: 0.35 };
  const under: PartStyle = { color: 0x8d9698, rough: 0.6, metal: 0.35 };
  const y = 1.45;
  const lie = broken ? 0.12 : 0;
  for (const [z0, z1, r0, r1] of [[4.6, 6.2, 0.44, 0.16], [2, 4.6, 0.6, 0.46], [-2.5, 2, 0.64, 0.6], [-5.6, -2.5, 0.5, 0.64]] as const) {
    const g = new THREE.CylinderGeometry(r1, r0, z1 - z0, 18);
    g.rotateX(Math.PI / 2);
    m.add(g, [0, y - (z0 < -2 ? lie * 3 : 0), (z0 + z1) / 2], [z0 < -2 ? -lie : 0, 0, 0], skin);
  }
  m.cyl([0, y, 6.25], 0.17, 0.02, 0.7, 'z', IRON, 12);
  m.cyl([0, y - lie * 4, -5.65], 0.42, 0.36, 0.24, 'z', DARK, 16);
  const c = new THREE.SphereGeometry(0.42, 14, 8);
  c.scale(0.85, 0.85, 2.3);
  m.add(c, [0, y + 0.42, 3.2], [0, 0, 0], GLASS);
  m.box([0, y + 0.62, 0.4], [0.3, 0.36, 4.4], skin);
  const blade = (points: [number, number][], thick: number, at: V3, rot: V3, style: PartStyle): void => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([a, b]) => new THREE.Vector2(a, b))), { depth: thick, bevelEnabled: false });
    m.add(g, at, rot, style);
  };
  for (const s of [-1, 1]) {
    if (broken && s > 0) continue;
    const flat: V3 = [Math.PI / 2, 0, 0];
    blade([[s * 0.5, 2.4], [s * 3.3, -1.5], [s * 3.3, -2], [s * 0.5, -2.1]], 0.1, [0, y - 0.05, 0], flat, skin);
    blade([[s * 0.4, -3.6], [s * 1.75, -5], [s * 1.75, -5.4], [s * 0.4, -5.1]], 0.07, [0, y - 0.1 - lie * 3, 0], flat, skin);
    m.cyl([s * 1.7, y - 0.35, -0.3], 0.14, 0.14, 2.6, 'z', under, 10);
    m.cyl([s * 0.95, 0.35, -0.7], 0.35, 0.35, 0.2, 'x', RUBBER, 12);
    beam(m, [s * 0.95, 0.4, -0.7], [s * 0.85, y - 0.1, -0.7], 0.1, 0.1, IRON);
  }
  blade([[2.6, 0.5], [5, 2.5], [5.7, 2.5], [5.2, 0.4]], 0.09, [0.045, y - lie * 4, 0], [0, Math.PI / 2, 0], skin);
  m.box([0, y - lie * 4 + 1.6, -4.7], [0.11, 0.34, 0.6], { color: 0x7a3a22, rough: 0.6, metal: 0.1 }, undefined, 0);
  if (broken) m.box([1.4, 0.12, 0.3], [1.9, 0.09, 2.6], BURNT, [0.05, 0.6, 0.1]);
  beam(m, [0, 0.3, 3.9], [0, y, 3.9], 0.1, 0.1, IRON);
  m.cyl([0, 0.28, 3.9], 0.28, 0.28, 0.16, 'x', RUBBER, 12);
  return finish(m);
}

// ---- camps ----

/** Tent (0) or camouflage net over stores (1). */
export function shelter(look: number): Template {
  const m = new ModelBuilder(true);
  if (look === 0) {
    const [x, h, e, z] = [1.95, 2.45, 1.35, 2.75];
    for (const s of [-1, 1]) {
      sheet(m, [[[0, h, z], [s * x, e, z], [s * x, e, -z]], [[0, h, z], [s * x, e, -z], [0, h, -z]], [[s * x, e, z], [s * (x + 0.12), 0, z], [s * (x + 0.12), 0, -z]], [[s * x, e, z], [s * (x + 0.12), 0, -z], [s * x, e, -z]]], CANVAS);
      sheet(m, [[[0, h, -z], [s * x, e, -z], [s * x, 0, -z]], [[0, h, -z], [s * x, 0, -z], [0, 0, -z]], [[0.02 * s, h, z], [s * x, e, z], [s * 1.2, 0, z]], [[s * x, e, z], [s * x, 0, z], [s * 1.2, 0, z]]], CANVAS);
      for (const zz of [-2.2, 0, 2.2]) beam(m, [s * x, e, zz], [s * (x + 1.1), 0, zz], 0.03, 0.03, WOOD);
    }
    for (const zz of [-z, z]) m.cyl([0, h / 2, zz], 0.05, 0.05, h, 'y', WOOD, 6);
    m.box([0.6, 0.3, 0.6], [0.8, 0.6, 1.6], WOOD);
    return finish(m);
  }
  const r = new Rng(9);
  const n = 7;
  const y = (i: number, j: number): number => (i === 0 || i === n || j === 0 || j === n ? 1.1 + ((i * 7 + j * 3) % 4) * 0.12 : 2.1 + 0.3 * Math.sin(i * 2.1) * Math.cos(j * 1.7));
  const p = (i: number, j: number): V3 => [-2.4 + (4.8 * i) / n, y(i, j), -3.1 + (6.2 * j) / n];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    // Strips of cloth leave gaps in the net.
    if (r.chance(0.16)) continue;
    const style = { ...CANVAS, color: r.pick([0x9a8758, 0x7f7148, 0xb09c70, 0x6f6a46]) };
    sheet(m, [[p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)]], style);
  }
  for (const x of [-1.5, 1.5]) for (const z of [-2, 2]) m.cyl([x, 1.05, z], 0.045, 0.045, 2.1, 'y', WOOD, 6);
  for (const [x, z] of [[-0.9, -1], [0.3, -1.2], [-0.3, 0.6], [0.8, 0.9]] as const) m.box([x, 0.35, z], [0.95, 0.7, 0.8], { color: 0x6b6a48, rough: 0.8, metal: 0, blink: Skin.Wood }, [0, x, 0]);
  return finish(m);
}

/** Rolls of barbed wire between stakes. */
export function wire(): Template {
  const m = new ModelBuilder(true);
  const st: PartStyle = { color: 0x57483a, rough: 0.7, metal: 0.6 };
  const points: V3[] = [];
  for (let i = 0; i <= 62; i++) {
    const a = i * 1.05;
    points.push([-2.4 + (4.8 * i) / 62, 0.48 + Math.cos(a) * 0.46, Math.sin(a) * 0.42]);
  }
  for (let i = 1; i < points.length; i++) beam(m, points[i - 1]!, points[i]!, 0.022, 0.022, st);
  for (const x of [-2.3, -0.8, 0.8, 2.3]) m.cyl([x, 0.5, 0], 0.03, 0.03, 1.25, 'y', st, 5);
  return finish(m);
}

/** Direction board on two posts. */
export function roadSign(): Template {
  const m = new ModelBuilder(true);
  for (const s of [-1, 1]) m.cyl([s * 0.95, 1.6, -0.05], 0.06, 0.06, 3.5, 'y', { color: 0x8d8a83, rough: 0.5, metal: 0.6 }, 8);
  m.box([0, 2.65, 0], [2.7, 1.5, 0.05], { color: 0x9a968c, rough: 0.5, metal: 0.5 }, undefined, 0);
  return finish(m);
}

// ---- plants ----

/** Height that each kind of plant is modelled at: palm, stump and bush. */
export const PLANT_HEIGHT = [9, 9, 2.4] as const;

export function plant(look: number, seed: number): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(hashInt(seed, 900 + look));
  if (look === 2) {
    // Thorny scrub: many thin twigs with small leaves.
    const twig: PartStyle = { color: 0x6b553c, rough: 0.95, metal: 0, blink: Blink.Sway };
    const tris: [V3, V3, V3][] = [];
    for (let i = 0; i < 26; i++) {
      const a = r.range(0, 6.28);
      const d = r.range(0.4, 1.25);
      const h = r.range(0.9, 2.4) * (1.25 - d * 0.45);
      const e: V3 = [Math.sin(a) * d, h, Math.cos(a) * d];
      beam(m, [Math.sin(a) * 0.1, -0.1, Math.cos(a) * 0.1], e, 0.025, 0.025, twig);
      for (let k = 0; k < 7; k++) {
        const t = r.range(0.45, 1.05);
        const c: V3 = [e[0] * t + r.range(-0.16, 0.16), e[1] * t + r.range(-0.12, 0.12), e[2] * t + r.range(-0.16, 0.16)];
        const q = (): V3 => [c[0] + r.range(-0.11, 0.11), c[1] + r.range(-0.07, 0.07), c[2] + r.range(-0.11, 0.11)];
        tris.push([q(), q(), q()]);
      }
    }
    sheet(m, tris, { color: 0x727347, rough: 0.9, metal: 0, blink: Blink.Sway });
    return finish(m);
  }
  const trunk: PartStyle = { color: 0x7d674b, rough: 0.95, metal: 0, blink: Skin.Wood };
  const top = look === 1 ? 5.2 : 8.1;
  const lean = r.range(-0.7, 0.7);
  const bend = (y: number): number => lean * (y / 8) ** 2;
  const n = look === 1 ? 9 : 14;
  for (let i = 0; i < n; i++) {
    const y = (top * (i + 0.5)) / n;
    m.cyl([bend(y), y - 0.12, 0], 0.24 - i * 0.006, 0.31 - i * 0.007, top / n + 0.02, 'y', trunk, 9);
  }
  if (look === 1) {
    for (let i = 0; i < 6; i++) m.add(new THREE.ConeGeometry(0.06, r.range(0.4, 0.9), 3), [bend(top) + r.range(-0.12, 0.12), top + 0.1, r.range(-0.12, 0.12)], [r.range(-0.2, 0.2), 0, r.range(-0.2, 0.2)], { ...trunk, color: 0x2a211a });
    return finish(m);
  }
  const frond = (a: number, up: number, len: number, style: PartStyle): void => {
    const [sin, cos] = [Math.sin(a), Math.cos(a)];
    const tris: [V3, V3, V3][] = [];
    const at = (t: number, side: number, drop: number): V3 => {
      const d = len * t * (1 - 0.18 * t);
      const y = top + up * len * t - 0.62 * len * t * t - drop;
      return [bend(top) + sin * d + cos * side, y, cos * d - sin * side];
    };
    const k = 9;
    for (let i = 0; i < k; i++) {
      const [t0, t1] = [(i + 0.2) / k, (i + 1) / k];
      const w = 0.62 * Math.sin(Math.PI * (0.12 + 0.8 * t0)) + 0.08;
      for (const s of [-1, 1]) tris.push([at(t0, 0, 0), at(t1, 0, 0), at(Math.min(1.04, t1 + 0.09), s * w, w * 0.62)]);
    }
    sheet(m, tris, style);
    for (let i = 0; i < 4; i++) beam(m, at(i / 4, 0, 0.02), at((i + 1) / 4, 0, 0.02), 0.045, 0.03, { ...style, color: 0x7d7a44 });
  };
  const count = 21;
  for (let i = 0; i < count; i++) {
    const old = i < 6;
    frond(i * 2.4 + r.range(-0.2, 0.2), old ? r.range(-0.25, 0) : r.range(0.15, 0.85), r.range(2.5, 3.3), { color: old ? 0x8a7445 : r.pick([0x55642f, 0x4c5b2a, 0x616d36]), rough: 0.75, metal: 0, blink: Blink.Sway });
  }
  for (let i = 0; i < 3; i++) m.add(new THREE.IcosahedronGeometry(0.24, 0), [bend(top) + Math.sin(i * 2) * 0.35, top - 0.35, Math.cos(i * 2) * 0.35], [0, i, 0], { color: 0x8c5424, rough: 0.8, metal: 0 });
  return finish(m);
}
