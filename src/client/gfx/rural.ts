// Models of the things that stand in the village: carts, old cars and lorries, trees, hay,
// barricades and street furniture. Their sizes match what the match uses for collisions.

import * as THREE from 'three/webgpu';
import { hashInt, Rng } from '../../shared/math.ts';
import { Blink, ModelBuilder, type PartStyle, Skin } from './geo.ts';
import { PAINT, type Template } from './pieces.ts';

type V3 = [number, number, number];

const IRON: PartStyle = { color: 0x24262a, rough: 0.55, metal: 0.75 };
const DARK: PartStyle = { color: 0x101010, rough: 0.8, metal: 0.1 };
const RUBBER: PartStyle = { color: 0x0d0d0d, rough: 0.92, metal: 0 };
const GLASS: PartStyle = { color: 0x07090b, rough: 0.07, metal: 0.2, blink: Skin.Glass };
const BODY: PartStyle = { color: PAINT, rough: 0.42, metal: 0.3 };
const OAK: PartStyle = { color: 0x4a3b2a, rough: 0.92, metal: 0, blink: Skin.Wood };
const PALE: PartStyle = { color: 0x74614a, rough: 0.9, metal: 0, blink: Skin.Wood };
const TARRED: PartStyle = { color: 0x241d17, rough: 0.9, metal: 0, blink: Skin.Wood };
const STONE: PartStyle = { color: 0x6a655a, rough: 0.92, metal: 0, blink: Skin.Concrete };
const CANVAS: PartStyle = { color: 0x5a5a40, rough: 0.95, metal: 0, blink: Skin.Concrete };
const STRAW: PartStyle = { color: 0x94793e, rough: 1, metal: 0, blink: Skin.Straw };

const finish = (m: ModelBuilder, loose = false): Template => ({ geometry: m.build(), loose });

/** Round shape turned around the y axis, from [radius, height] points. */
function lathe(m: ModelBuilder, points: readonly (readonly [number, number])[], sides: number, style: PartStyle, at: V3 = [0, 0, 0]): void {
  m.add(new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), sides), at, [0, 0, 0], style);
}

/** Beam from one point to another. */
function beam(m: ModelBuilder, a: V3, b: V3, w: number, h: number, style: PartStyle): void {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = d.length();
  const g = new THREE.BoxGeometry(w, h, len);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize()));
  m.add(g, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [0, 0, 0], style);
}

// ---- vehicles ----

function tyres(m: ModelBuilder, x: number, zs: readonly number[], r: number, w: number, hub: PartStyle = BODY): void {
  for (const s of [-1, 1]) {
    for (const z of zs) {
      m.cyl([s * (x - w / 2), r, z], r, r, w, 'x', RUBBER, 14);
      m.cyl([s * (x + 0.006), r, z], r * 0.62, r * 0.5, 0.04, 'x', hub, 10);
      m.cyl([s * (x + 0.03), r, z], r * 0.18, r * 0.14, 0.05, 'x', IRON, 6);
    }
  }
}

/** Curved wing over a wheel. */
function wing(m: ModelBuilder, x: number, z: number, r: number, w: number, tail: number, style: PartStyle = BODY): void {
  const out: [number, number][] = [];
  const inn: [number, number][] = [];
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * Math.PI * 0.92 + 0.02;
    out.push([z + Math.cos(a) * (r + 0.05), r * 0.98 + Math.sin(a) * (r + 0.05)]);
    inn.push([z + Math.cos(a) * r, r * 0.98 + Math.sin(a) * r]);
  }
  out.push([z - r - tail, r * 0.62]);
  inn.push([z - r - tail, r * 0.55]);
  for (const s of [-1, 1]) m.profile([...out, ...inn.reverse()], w, s * x, style, 0);
}

function headlamps(m: ModelBuilder, x: number, y: number, z: number, r = 0.11): void {
  for (const s of [-1, 1]) {
    m.cyl([s * x, y, z - 0.08], r * 0.55, r, 0.18, 'z', BODY, 10);
    m.cyl([s * x, y, z + 0.02], r * 0.92, r * 0.92, 0.02, 'z', { color: 0x9a978c, rough: 0.12, metal: 0.4 }, 10);
  }
}

function grille(m: ModelBuilder, z: number, y0: number, y1: number, w: number): void {
  m.box([0, (y0 + y1) / 2, z], [w, y1 - y0, 0.09], BODY, undefined, 0.03);
  for (let i = -2; i <= 2; i++) m.box([(i * w) / 6.4, (y0 + y1) / 2, z + 0.05], [w / 14, (y1 - y0) * 0.82, 0.02], { color: 0x15161a, rough: 0.4, metal: 0.6 }, undefined, 0);
}

/** Small car of the nineteen-thirties: 0 is a saloon, 1 is open with its hood folded. */
export function oldCar(look: number): Template {
  const m = new ModelBuilder(true);
  const L = 2.02;
  // Bonnet and body stand free between the wings.
  m.profile([[-L + 0.12, 0.42], [-L + 0.05, 0.78], [-L + 0.45, 1.0], [0.62, 1.02], [0.7, 0.98], [L - 0.3, 0.92], [L - 0.26, 0.42]], 1.12, 0, BODY, 0.05);
  m.box([0, 0.72, -0.45], [1.34, 0.6, 1.75], BODY, undefined, 0.07);
  if (look === 0) {
    m.profile([[-L + 0.42, 0.98], [-L + 0.68, 1.42], [-0.95, 1.53], [0.18, 1.53], [0.5, 1.0]], 1.16, 0, GLASS, 0.05);
    m.profile([[-L + 0.34, 0.98], [-L + 0.62, 1.44], [-0.95, 1.57], [0.2, 1.57], [0.22, 1.5], [-0.95, 1.46], [-L + 0.95, 1.4], [-L + 0.86, 0.98]], 1.24, 0, BODY, 0.03);
    for (const s of [-1, 1]) for (const z of [-0.98, -0.36, 0.34]) m.box([s * 0.6, 1.24, z], [0.05, 0.54, 0.07], BODY, undefined, 0);
  } else {
    m.box([0, 1.2, 0.5], [1.1, 0.36, 0.03], GLASS, [0.22, 0, 0], 0);
    m.box([0, 1.38, 0.46], [1.16, 0.04, 0.04], BODY, undefined, 0);
    m.box([0, 1.06, -1.4], [1.16, 0.24, 0.42], CANVAS, [0.1, 0, 0], 0.07);
    for (const z of [-0.1, -0.95]) {
      m.box([0, 0.98, z - 0.3], [1.04, 0.42, 0.14], { color: 0x2c1a10, rough: 0.7, metal: 0 }, [-0.16, 0, 0], 0.05);
      m.box([0, 0.86, z], [1.04, 0.14, 0.46], { color: 0x2c1a10, rough: 0.7, metal: 0 }, undefined, 0.05);
    }
    m.cyl([0.28, 1.08, 0.26], 0.17, 0.17, 0.03, 'z', DARK, 10);
  }
  for (const s of [-1, 1]) {
    m.box([s * 0.7, 0.34, -0.02], [0.24, 0.05, 1.5], IRON, undefined, 0);
    for (const z of [-0.36, 0.32]) m.box([s * 0.675, 0.72, z], [0.012, 0.5, 0.018], DARK, undefined, 0);
    m.box([s * 0.69, 0.86, -0.02], [0.03, 0.03, 0.12], IRON, undefined, 0);
  }
  wing(m, 0.7, 1.3, 0.37, 0.26, 0.42);
  wing(m, 0.7, -1.3, 0.37, 0.26, 0.1);
  tyres(m, 0.83, [1.3, -1.3], 0.34, 0.15);
  grille(m, L - 0.24, 0.42, 0.98, 0.62);
  headlamps(m, 0.42, 0.86, L - 0.2);
  for (const z of [L - 0.02, -L + 0.02]) m.box([0, 0.42, z], [1.5, 0.09, 0.05], IRON, undefined, 0.015);
  m.cyl([0, 0.78, -L + 0.02], 0.3, 0.3, 0.14, 'z', RUBBER, 12);
  return finish(m);
}

/** Front end that all lorries share. */
function cab(m: ModelBuilder, L: number, W: number): void {
  m.profile([[0.98, 0.62], [0.98, 1.36], [1.12, 1.42], [L - 0.34, 1.26], [L - 0.28, 0.62]], 0.94, 0, BODY, 0.05);
  m.box([0, 1.02, 0.42], [W - 0.42, 0.86, 1.24], BODY, undefined, 0.06);
  m.profile([[-0.16, 1.42], [-0.16, 2.1], [0.82, 2.1], [1.0, 1.42]], W - 0.56, 0, GLASS, 0.03);
  m.box([0, 2.15, 0.32], [W - 0.4, 0.1, 1.2], BODY, undefined, 0.04);
  m.box([0, 1.78, -0.19], [W - 0.46, 0.76, 0.08], BODY, undefined, 0.02);
  for (const s of [-1, 1]) {
    for (const [z, r] of [[-0.12, 0], [0.88, -0.25]] as const) m.box([s * (W / 2 - 0.25), 1.76, z], [0.07, 0.74, 0.08], BODY, [r, 0, 0], 0);
    m.box([s * (W / 2 - 0.2), 1.04, -0.1], [0.014, 0.76, 0.02], DARK, undefined, 0);
    m.box([s * (W / 2 - 0.14), 0.52, 0.42], [0.3, 0.05, 1.0], IRON, undefined, 0);
    m.box([s * (W / 2 - 0.02), 1.72, 1.0], [0.05, 0.22, 0.14], IRON, undefined, 0);
  }
  m.box([0, 1.72, 0.96], [0.05, 0.62, 0.05], BODY, [-0.25, 0, 0], 0);
  wing(m, W / 2 - 0.2, L - 0.98, 0.5, 0.34, 0.45);
  tyres(m, W / 2 - 0.03, [L - 0.98], 0.45, 0.22);
  grille(m, L - 0.26, 0.6, 1.34, 0.72);
  headlamps(m, 0.56, 1.12, L - 0.2, 0.14);
  m.box([0, 0.56, L - 0.06], [W - 0.12, 0.14, 0.09], IRON, undefined, 0.02);
}

function chassis(m: ModelBuilder, L: number, W: number): void {
  for (const s of [-1, 1]) {
    m.box([s * 0.38, 0.66, 0], [0.09, 0.16, L * 2 - 0.4], IRON, undefined, 0);
    m.box([s * (W / 2 - 0.2), 0.36, -L + 0.34], [0.34, 0.36, 0.03], DARK, undefined, 0);
  }
  tyres(m, W / 2 - 0.02, [-L + 1.25], 0.45, 0.24);
  tyres(m, W / 2 - 0.29, [-L + 1.25], 0.45, 0.22, DARK);
}

/** Lorry with a canvas cover (0), an empty flat bed (1), or a baker's box van (2). */
export function lorry(look: number): Template {
  const m = new ModelBuilder(true);
  const L = 3.02;
  const W = 2.18;
  const back = -L + 0.02;
  cab(m, L, W);
  chassis(m, L, W);
  const mid = (back - 0.3) / 2;
  const len = -0.3 - back;
  if (look === 2) {
    m.box([0, 1.62, mid], [W - 0.06, 1.9, len], BODY, undefined, 0.09);
    m.box([0, 2.59, mid], [W - 0.2, 0.07, len - 0.1], { ...BODY, color: 0x6d6858 }, undefined, 0.02);
    for (const s of [-1, 1]) m.box([s * (W / 2 - 0.02), 1.98, mid], [0.02, 0.05, len - 0.16], { color: 0x6a1f14, rough: 0.6, metal: 0 }, undefined, 0);
    m.box([0, 1.6, back - 0.01], [0.02, 1.7, 0.02], DARK, undefined, 0);
    return finish(m);
  }
  m.box([0, 0.86, mid], [W, 0.1, len], PALE, undefined, 0);
  for (const s of [-1, 1]) for (const y of [1.02, 1.22, 1.42]) m.box([s * (W / 2 - 0.03), y, mid], [0.05, 0.17, len], OAK, undefined, 0);
  for (const y of [1.02, 1.22, 1.42]) m.box([0, y, -0.32], [W, 0.17, 0.05], OAK, undefined, 0);
  for (const y of look ? [0.72, 0.92] : [1.02, 1.22]) m.box([0, y, back + (look ? -0.06 : 0.02)], [W, 0.17, 0.05], OAK, look ? [0.18, 0, 0] : undefined, 0);
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) m.box([s * (W / 2 + 0.005), 1.18, -0.42 - (i * (len - 0.2)) / 3], [0.05, 0.74, 0.07], IRON, undefined, 0);
  if (look === 0) {
    // Canvas over hoops, hollow between them.
    const n = 4;
    const arch = (z: number, sag: number): [number, number, number][] => [[-W / 2 + 0.02, 1.48, z], [-W / 2 + 0.04, 2.12 - sag, z], [-W / 2 + 0.34, 2.5 - sag, z], [0, 2.64 - sag, z], [W / 2 - 0.34, 2.5 - sag, z], [W / 2 - 0.04, 2.12 - sag, z], [W / 2 - 0.02, 1.48, z]];
    const pos: number[] = [];
    for (let i = 0; i < n * 2; i++) {
      const a = arch(-0.34 - ((len - 0.05) * i) / (n * 2), i % 2 ? 0.07 : 0);
      const b = arch(-0.34 - ((len - 0.05) * (i + 1)) / (n * 2), i % 2 ? 0 : 0.07);
      for (let k = 0; k < 6; k++) pos.push(...a[k]!, ...a[k + 1]!, ...b[k + 1]!, ...a[k]!, ...b[k + 1]!, ...b[k]!);
    }
    const inner: number[] = [];
    for (let i = 0; i < pos.length; i += 9) inner.push(...pos.slice(i, i + 3), ...pos.slice(i + 6, i + 9), ...pos.slice(i + 3, i + 6));
    const front = arch(-0.34, 0);
    for (let k = 1; k < 6; k++) pos.push(...front[0]!, ...front[k + 1]!, ...front[k]!);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...pos, ...inner], 3));
    g.computeVertexNormals();
    m.add(g, [0, 0, 0], [0, 0, 0], CANVAS);
  } else {
    m.box([0.4, 1.12, mid - 0.5], [0.8, 0.44, 0.6], PALE, [0, 0.3, 0], 0.01);
    m.box([-0.5, 1.06, mid + 0.4], [0.7, 0.32, 0.5], OAK, [0, -0.2, 0], 0.01);
  }
  return finish(m);
}

export function fuelLorry(): Template {
  const m = new ModelBuilder(true);
  const L = 3.62;
  const W = 2.22;
  cab(m, L - 0.2, W);
  chassis(m, L, W);
  m.cyl([0, 1.66, -1.95], 0.88, 0.88, 3.1, 'z', BODY, 18);
  for (const z of [-3.52, -0.38]) m.cyl([0, 1.66, z], z < -1 ? 0.66 : 0.88, z < -1 ? 0.88 : 0.66, 0.1, 'z', BODY, 18);
  for (const z of [-3.1, -1.95, -0.8]) m.cyl([0, 1.66, z], 0.905, 0.905, 0.07, 'z', IRON, 18);
  for (const z of [-2.6, -1.3]) m.cyl([0, 2.58, z], 0.24, 0.24, 0.12, 'y', IRON, 10);
  m.box([0, 2.55, -1.95], [0.3, 0.03, 2.7], IRON, undefined, 0);
  for (const s of [-1, 1]) m.box([s * 0.95, 0.94, -1.9], [0.34, 0.34, 1.5], BODY, undefined, 0.03);
  m.cyl([0, 0.86, -L + 0.06], 0.07, 0.07, 0.24, 'z', IRON, 8);
  return finish(m);
}

function cartWheel(m: ModelBuilder, x: number, z: number, r: number): void {
  m.add(new THREE.TorusGeometry(r - 0.045, 0.045, 4, 18), [x, r, z], [0, Math.PI / 2, 0], TARRED);
  m.cyl([x, r, z], 0.1, 0.08, 0.24, 'x', TARRED, 8);
  for (let i = 0; i < 5; i++) m.box([x, r, z], [0.045, (r - 0.05) * 2, 0.05], TARRED, [(i * Math.PI) / 5, 0, 0], 0);
}

/** Farm cart: 0 has four wheels and sides like ladders, 1 is a heavy box on two wheels. */
export function cart(look: number): Template {
  const m = new ModelBuilder(true);
  if (look === 0) {
    for (const s of [-1, 1]) {
      cartWheel(m, s * 0.76, 1.05, 0.42);
      cartWheel(m, s * 0.76, -1.05, 0.5);
      for (const [y, x] of [[0.68, 0.42], [1.24, 0.72]] as const) beam(m, [s * x, y, -1.8], [s * x, y, 1.8], 0.07, 0.07, OAK);
      for (let i = 0; i < 9; i++) beam(m, [s * 0.42, 0.68, -1.6 + i * 0.4], [s * 0.72, 1.24, -1.6 + i * 0.4], 0.045, 0.045, OAK);
    }
    m.box([0, 0.64, 0], [0.8, 0.05, 3.5], PALE, undefined, 0);
    for (const z of [1.05, -1.05]) m.box([0, 0.5, z], [1.5, 0.12, 0.14], TARRED, undefined, 0);
    beam(m, [0, 0.46, 1.2], [0.25, 0.08, 2.9], 0.09, 0.09, OAK);
    m.box([0, 0.86, -0.4], [0.86, 0.36, 2.1], STRAW, [0.03, 0.05, 0], 0.12);
  } else {
    for (const s of [-1, 1]) {
      cartWheel(m, s * 0.78, -0.15, 0.6);
      for (let i = 0; i < 3; i++) m.box([s * 0.6, 0.86 + i * 0.17, -0.2], [0.05, 0.155, 2.2], i % 2 ? OAK : PALE, undefined, 0);
      beam(m, [s * 0.42, 0.74, 0.8], [s * 0.36, 0.12, 2.35], 0.08, 0.08, OAK);
    }
    for (let i = 0; i < 3; i++) for (const z of [-1.28, 0.88]) m.box([0, 0.86 + i * 0.17, z], [1.2, 0.155, 0.05], OAK, undefined, 0);
    m.box([0, 0.76, -0.2], [1.2, 0.06, 2.2], PALE, undefined, 0);
    for (const [x, z] of [[-0.25, -0.75], [0.22, -0.2]] as const) barrel(m, [x, 0.8, z], 0.24, 0.62);
    m.box([0.1, 0.94, 0.45], [0.7, 0.3, 0.42], PALE, [0, 0.3, 0], 0.01);
  }
  return finish(m);
}

function barrel(m: ModelBuilder, at: V3, r: number, h: number): void {
  lathe(m, [[0, h * 0.95], [r * 0.8, h * 0.95], [r * 0.84, h], [r * 0.98, h * 0.66], [r, h * 0.5], [r * 0.98, h * 0.34], [r * 0.84, 0]].reverse() as [number, number][], 12, OAK, at);
  for (const k of [0.22, 0.78]) m.cyl([at[0], at[1] + h * k, at[2]], r * 0.98, r * 0.98, h * 0.06, 'y', IRON, 12);
}

/** Drums of fuel that burn well. */
export function drums(): Template {
  const m = new ModelBuilder(true);
  const drum = (x: number, z: number, y = 0.44, lying = false): void => {
    m.cyl([x, y, z], 0.29, 0.29, 0.86, lying ? 'x' : 'y', BODY, 14);
    for (const k of [-0.42, -0.14, 0.14, 0.42]) m.cyl(lying ? [x + k, y, z] : [x, y + k, z], 0.305, 0.305, 0.03, lying ? 'x' : 'y', BODY, 14);
  };
  drum(-0.42, -0.4);
  drum(0.24, -0.5);
  drum(-0.2, 0.24);
  drum(0.42, 0.46, 0.3, true);
  m.box([-0.3, 0.95, -0.1], [0.36, 0.34, 0.16], BODY, [0, 0.4, 0], 0.03);
  return finish(m);
}

/** Three metres of railway line along z. */
export function track(): Template {
  const m = new ModelBuilder(true);
  for (let i = 0; i < 5; i++) m.box([0, 0.06, -1.2 + i * 0.6], [2.5, 0.16, 0.25], TARRED, undefined, 0);
  for (const s of [-1, 1]) {
    m.box([s * 0.75, 0.17, 0], [0.12, 0.03, 3], IRON, undefined, 0);
    m.box([s * 0.75, 0.24, 0], [0.065, 0.13, 3], { color: 0x6b655e, rough: 0.35, metal: 0.85 }, undefined, 0);
  }
  return finish(m);
}

/** Goods wagon: 0 is covered, 1 is open and full of coal. */
export function wagon(look: number): Template {
  const m = new ModelBuilder(true);
  const W = 2.72;
  const L = 8.6;
  m.box([0, 1.02, 0], [W, 0.22, L], IRON, undefined, 0.02);
  for (const s of [-1, 1]) {
    for (const z of [-2.5, 2.5]) {
      m.cyl([s * 0.76, 0.5, z], 0.5, 0.5, 0.12, 'x', IRON, 16);
      m.cyl([s * 0.68, 0.5, z], 0.56, 0.56, 0.03, 'x', IRON, 16);
      m.box([s * 0.98, 0.62, z], [0.12, 0.36, 0.5], IRON, undefined, 0.02);
      m.box([s * 0.98, 0.82, z], [0.08, 0.08, 1.3], IRON, undefined, 0);
    }
    for (const x of [-0.85, 0.85]) {
      m.cyl([x, 1.02, s * (L / 2 + 0.16)], 0.06, 0.06, 0.34, 'z', IRON, 8);
      m.cyl([x, 1.02, s * (L / 2 + 0.33)], 0.2, 0.2, 0.05, 'z', IRON, 12);
    }
  }
  const wall = look ? 1.15 : 2.1;
  const n = Math.round(wall / 0.23);
  for (let i = 0; i < n; i++) {
    const y = 1.14 + (i + 0.5) * (wall / n);
    for (const s of [-1, 1]) {
      m.box([s * (W / 2 - 0.03), y, 0], [0.05, wall / n - 0.012, L - 0.04], BODY, undefined, 0);
      m.box([0, y, s * (L / 2 - 0.05)], [W - 0.1, wall / n - 0.012, 0.05], BODY, undefined, 0);
    }
  }
  for (const s of [-1, 1]) for (const z of [-4.2, -2.9, -1.05, 1.05, 2.9, 4.2]) m.box([s * (W / 2 + 0.015), 1.14 + wall / 2, z], [0.05, wall, 0.09], IRON, undefined, 0);
  if (look) {
    const g = new THREE.IcosahedronGeometry(1, 2);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const h = hashInt(Math.round(p.getX(i) * 50), Math.round(p.getY(i) * 50) * 131 + Math.round(p.getZ(i) * 50), 8) / 4294967296;
      p.setXYZ(i, p.getX(i) * (1.24 + h * 0.08), p.getY(i) * (0.62 + h * 0.3), p.getZ(i) * (4.1 + h * 0.2));
    }
    g.computeVertexNormals();
    m.add(g, [0, 1.95, 0], [0, 0, 0], { color: 0x0e0e10, rough: 0.55, metal: 0 });
  } else {
    const arc: [number, number][] = [];
    for (let i = 0; i <= 8; i++) arc.push([-1.42 + (2.84 * i) / 8, 3.24 + Math.sin((i / 8) * Math.PI) * 0.42]);
    const shape = new THREE.Shape([...arc, [1.42, 3.18], [-1.42, 3.18]].map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: L + 0.16, bevelEnabled: false });
    m.add(g, [0, 0, -L / 2 - 0.08], [0, 0, 0], { color: 0x3c3f40, rough: 0.8, metal: 0.2 });
    // Sliding doors.
    for (const s of [-1, 1]) {
      m.box([s * (W / 2 + 0.05), 2.2, s * 0.25], [0.06, 2, 1.9], OAK, undefined, 0.01);
      m.box([s * (W / 2 + 0.07), 3.2, 0.4], [0.05, 0.08, 4], IRON, undefined, 0);
    }
  }
  return finish(m);
}

// ---- trees and fields ----

const BARK: PartStyle = { color: 0x231c15, rough: 0.95, metal: 0, blink: Blink.Sway };

export function limbs(m: ModelBuilder, r: Rng, a: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, depth: number, opt: { forks: number; spread: number; lift: number; leaves: number; leaf: PartStyle; keep: number }): void {
  const b = a.clone().addScaledVector(dir, len);
  const g = new THREE.CylinderGeometry(rad * 0.62, rad, len * 1.03, depth > 1 ? 7 : 4, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  m.add(g, [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2], [0, 0, 0], BARK);
  if (depth === 0) {
    for (let i = 0; i < 3; i++) {
      const d = dir.clone().add(new THREE.Vector3(r.range(-0.9, 0.9), r.range(-0.1, 0.7), r.range(-0.9, 0.9))).normalize();
      const l = len * r.range(0.35, 0.8);
      const twig = new THREE.CylinderGeometry(0.004, 0.012, l, 3, 1, true);
      twig.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d));
      m.add(twig, [b.x + (d.x * l) / 2, b.y + (d.y * l) / 2, b.z + (d.z * l) / 2], [0, 0, 0], BARK);
    }
    for (let i = 0; i < opt.leaves; i++) {
      // Bunches of leaves: three-cornered, so they never look like cards.
      const s = r.range(0.06, 0.15);
      const at = new THREE.Vector3(b.x + r.range(-0.7, 0.7), b.y + r.range(-0.5, 0.5), b.z + r.range(-0.7, 0.7));
      const p = new THREE.BufferGeometry();
      const k = (): number => r.range(-s, s);
      const c = [k(), k() * 0.6, k(), k(), k() * 0.6, k(), k(), k() * 0.6, k()];
      p.setAttribute('position', new THREE.Float32BufferAttribute([...c, ...c.slice(0, 3), ...c.slice(6, 9), ...c.slice(3, 6)], 3));
      p.computeVertexNormals();
      m.add(p, [at.x, at.y, at.z], [0, 0, 0], opt.leaf);
    }
    return;
  }
  for (let i = 0; i < opt.forks; i++) {
    if (r.next() > opt.keep) continue;
    const turn = (i / opt.forks) * Math.PI * 2 + r.range(-0.5, 0.5);
    const spread = opt.spread * r.range(0.75, 1.3);
    const d = dir.clone().add(new THREE.Vector3(Math.cos(turn) * spread, opt.lift, Math.sin(turn) * spread)).normalize();
    limbs(m, r, b.clone().addScaledVector(dir, -len * r.range(0, 0.3)), d, len * r.range(0.6, 0.8), rad * 0.56, depth - 1, opt);
  }
}

/** Height that each kind of tree is modelled at, in the order of Wood. */
export const TREE_HEIGHT = [9.5, 4.6, 12, 14, 6.4] as const;

export function tree(kind: number, seed: number): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(hashInt(seed, 700 + kind));
  const up = (lean: number): THREE.Vector3 => new THREE.Vector3(r.range(-lean, lean), 1, r.range(-lean, lean)).normalize();
  const root = new THREE.Vector3(0, -0.3, 0);
  if (kind === 0) limbs(m, r, root, up(0.05), 3.3, 0.25, 3, { forks: 3, spread: 0.62, lift: 0.2, leaves: 9, leaf: { color: seed % 3 ? 0x232a10 : 0x3a2f12, rough: 0.85, metal: 0, blink: Blink.Sway }, keep: 1 });
  else if (kind === 1) limbs(m, r, root, up(0.22), 1.5, 0.15, 2, { forks: 4, spread: 1, lift: 0.12, leaves: 10, leaf: { color: seed % 2 ? 0x2a2c12 : 0x4a4636, rough: 0.85, metal: 0, blink: Blink.Sway }, keep: 0.92 });
  else if (kind === 4) {
    limbs(m, r, root, up(0.12), 3.4, 0.24, 1, { forks: 3, spread: 0.7, lift: 0.3, leaves: 0, leaf: BARK, keep: 0.8 });
    // Splintered top.
    for (let i = 0; i < 5; i++) m.add(new THREE.ConeGeometry(0.05, r.range(0.5, 1.1), 3), [r.range(-0.1, 0.1), 3.3, r.range(-0.1, 0.1)], [r.range(-0.2, 0.2), 0, r.range(-0.2, 0.2)], { ...BARK, color: 0x4a3c2a });
  } else if (kind === 3) {
    m.cyl([0, 6.4, 0], 0.2, 0.05, 13.4, 'y', BARK, 7);
    const leaf: PartStyle = { color: 0x1f2611, rough: 0.85, metal: 0, blink: Blink.Sway };
    for (let i = 0; i < 26; i++) {
      const y = 1.8 + i * 0.44;
      const turn = i * 2.4 + r.range(-0.4, 0.4);
      const d = new THREE.Vector3(Math.cos(turn) * 0.3, 1, Math.sin(turn) * 0.3).normalize();
      limbs(m, r, new THREE.Vector3(0, y, 0), d, 1.75 * (1 - i / 44), 0.045, 0, { forks: 0, spread: 0, lift: 0, leaves: 10, leaf, keep: 1 });
    }
  } else {
    // Spruce: whorls of drooping boughs, thinner towards the top.
    m.cyl([0, 5.8, 0], 0.17, 0.02, 12.2, 'y', BARK, 6);
    const pos: number[] = [];
    for (let i = 0; i < 17; i++) {
      const t = i / 17;
      const y = 1.5 + t * 10;
      const len = 2.35 * (1 - t) ** 0.8 + 0.22;
      const n = 7;
      for (let k = 0; k < n; k++) {
        if (r.chance(0.08)) continue;
        const a = (k / n) * Math.PI * 2 + i * 1.3 + r.range(-0.2, 0.2);
        const [c, s] = [Math.cos(a), Math.sin(a)];
        const l = len * r.range(0.75, 1.12);
        const w = l * 0.34;
        const p = (along: number, side: number, dy: number): V3 => [c * along - s * side, y + dy, s * along + c * side];
        const heart = p(0, 0, 0.12);
        const tip = p(l, 0, -l * 0.3);
        const left = p(l * 0.55, w, -l * 0.3);
        const right = p(l * 0.55, -w, -l * 0.3);
        const ridge = p(l * 0.5, 0, -l * 0.03);
        for (const [q, e, f] of [[heart, ridge, left], [ridge, tip, left], [heart, right, ridge], [ridge, right, tip]] as const) pos.push(...q, ...f, ...e, ...q, ...e, ...f);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    m.add(g, [0, 0, 0], [0, 0, 0], { color: 0x10190e, rough: 0.9, metal: 0, blink: Blink.Sway });
  }
  return finish(m);
}

/** Hay piled around a pole. Two metres high, stretched to fit. */
export function haystack(seed: number): Template {
  const m = new ModelBuilder(true);
  const g = new THREE.LatheGeometry([[0.02, 2.02], [0.24, 1.86], [0.62, 1.45], [0.93, 0.95], [1, 0.5], [0.94, 0.12], [0.9, -0.2]].reverse().map(([x, y]) => new THREE.Vector2(x, y)), 14).toNonIndexed();
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const h = hashInt(Math.round(p.getX(i) * 40), Math.round(p.getY(i) * 40) * 131 + Math.round(p.getZ(i) * 40), seed) / 4294967296;
    p.setXYZ(i, p.getX(i) * (0.9 + h * 0.15), p.getY(i) + (h - 0.5) * 0.1, p.getZ(i) * (0.9 + h * 0.15));
  }
  g.deleteAttribute('normal');
  g.computeVertexNormals();
  m.add(g, [0, 0, 0], [0, 0, 0], STRAW);
  const r = new Rng(hashInt(seed, 88));
  // Loose stalks break up the outline.
  const pos: number[] = [];
  for (let i = 0; i < 90; i++) {
    const a = r.range(0, 6.28);
    const y = r.range(0.05, 1.7);
    const rad = (y < 0.9 ? 0.93 : 0.93 - (y - 0.9) * 0.78) * r.range(0.94, 1.02);
    const [x, z] = [Math.cos(a) * rad, Math.sin(a) * rad];
    const t = r.range(-0.03, 0.03);
    const tip: V3 = [x * 1.13 + r.range(-0.12, 0.12), y + r.range(-0.22, 0.06), z * 1.13 + r.range(-0.12, 0.12)];
    pos.push(x - t, y, z + 0.015, x + t, y + 0.02, z - 0.015, ...tip, x + t, y + 0.02, z - 0.015, x - t, y, z + 0.015, ...tip);
  }
  const s = new THREE.BufferGeometry();
  s.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  s.computeVertexNormals();
  m.add(s, [0, 0, 0], [0, 0, 0], { ...STRAW, color: 0xa88c4c });
  m.cyl([0, 1.9, 0], 0.035, 0.03, 0.7, 'y', OAK, 5);
  return finish(m);
}

/** Two metres of fence along x: rails between posts (0) or pickets (1). */
export function fence(look: number): Template {
  const m = new ModelBuilder(true);
  if (look === 0) {
    m.cyl([-1, 0.55, 0], 0.07, 0.06, 1.3, 'y', OAK, 6);
    for (const y of [0.42, 0.86]) beam(m, [-1.05, y + 0.02, 0.05], [1.05, y - 0.03, 0.05], 0.05, 0.1, OAK);
  } else {
    for (let i = 0; i < 11; i++) {
      const x = -0.91 + i * 0.182;
      const h = 1.02 + ((i * 7) % 4) * 0.02;
      m.box([x, h / 2 - 0.02, 0], [0.09, h, 0.025], PALE, [0, 0, (((i * 5) % 7) - 3) * 0.012], 0);
      m.add(new THREE.ConeGeometry(0.063, 0.09, 4), [x, h + 0.02, 0], [0, Math.PI / 4, 0], PALE);
    }
    for (const y of [0.28, 0.78]) m.box([0, y, -0.045], [2, 0.07, 0.05], OAK, undefined, 0);
    m.box([-1, 0.55, -0.06], [0.1, 1.2, 0.1], OAK, undefined, 0);
  }
  return finish(m);
}

/** Three graves side by side. */
export function graves(seed: number): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(hashInt(seed, 61));
  for (let i = 0; i < 3; i++) {
    const x = -1.12 + i * 1.12;
    const tilt: V3 = [r.range(-0.12, 0.08), r.range(-0.1, 0.1), r.range(-0.09, 0.09)];
    const shape = r.int(4);
    const style: PartStyle = { ...STONE, color: r.pick([0x5c5a53, 0x4a4b47, 0x6d675a, 0x35383a]) };
    m.box([x, 0.04, 0], [0.62, 0.2, 0.26], STONE, tilt, 0.02);
    if (shape === 0) {
      m.box([x, 0.55, 0], [0.13, 1, 0.12], style, tilt, 0.02);
      m.box([x, 0.72, 0], [0.56, 0.13, 0.115], style, tilt, 0.02);
    } else if (shape === 1) {
      const s = new THREE.Shape();
      s.moveTo(-0.26, 0).lineTo(-0.26, 0.6).absarc(0, 0.6, 0.26, Math.PI, 0, true).lineTo(0.26, 0);
      m.add(new THREE.ExtrudeGeometry(s, { depth: 0.12, bevelEnabled: false, curveSegments: 5 }), [x, 0.1, -0.06], tilt, style);
    } else m.box([x, shape === 2 ? 0.5 : 0.36, 0], [0.5, shape === 2 ? 0.85 : 0.55, 0.13], style, tilt, 0.05);
    // A kerb around the bed, on the side away from the stone.
    for (const s of [-1, 1]) m.box([x + s * 0.32, 0.05, 0.85], [0.07, 0.14, 1.5], STONE, undefined, 0);
  }
  return finish(m);
}

// ---- streets and squares ----

/** Gas lamp with four glass sides. The light looks along +z. */
export function gasLamp(): Template {
  const m = new ModelBuilder(true);
  const paint: PartStyle = { ...IRON, color: 0x14201a };
  lathe(m, [[0.17, -0.2], [0.17, 0.28], [0.1, 0.36], [0.085, 0.75], [0.11, 0.8], [0.055, 0.9], [0.042, 3.15], [0.09, 3.22], [0.05, 3.3], [0.12, 3.36]], 8, paint);
  m.cyl([0, 2.9, 0], 0.022, 0.022, 0.72, 'x', paint, 6);
  m.loft([[-0.1, -0.1], [0.1, -0.1], [0.1, 0.1], [-0.1, 0.1]], [[-0.17, -0.17], [0.17, -0.17], [0.17, 0.17], [-0.17, 0.17]], 3.36, 3.78, { color: 0xffb765, rough: 0.2, metal: 0, glow: 2.4, blink: Blink.Lamp });
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) beam(m, [x * 0.1, 3.34, z * 0.1], [x * 0.18, 3.8, z * 0.18], 0.022, 0.022, paint);
  m.loft([[-0.22, -0.22], [0.22, -0.22], [0.22, 0.22], [-0.22, 0.22]], [[-0.05, -0.05], [0.05, -0.05], [0.05, 0.05], [-0.05, 0.05]], 3.78, 3.97, paint);
  m.cyl([0, 4.02, 0], 0.045, 0.01, 0.14, 'y', paint, 6);
  return finish(m);
}

/** Telegraph pole. Its wires reach half way to the next poles, whose places are given in its own frame. */
export function telegraph(next: readonly V3[]): Template {
  const m = new ModelBuilder(true);
  m.cyl([0, 3.4, 0], 0.13, 0.09, 7.6, 'y', TARRED, 8);
  for (const y of [6.3, 6.85]) {
    m.box([0, y, 0.1], [1.7, 0.1, 0.09], TARRED, undefined, 0);
    for (const x of [-0.75, -0.35, 0.35, 0.75]) {
      m.cyl([x, y + 0.13, 0.1], 0.012, 0.012, 0.16, 'y', IRON, 4);
      m.cyl([x, y + 0.2, 0.1], 0.05, 0.035, 0.1, 'y', { color: 0x9a978c, rough: 0.25, metal: 0 }, 6);
    }
  }
  beam(m, [-0.55, 6.85, 0.06], [0, 6.2, 0.06], 0.04, 0.03, IRON);
  beam(m, [0.55, 6.85, 0.06], [0, 6.2, 0.06], 0.04, 0.03, IRON);
  for (const n of next) {
    for (const [x, y] of [[-0.75, 7.05], [0.75, 7.05], [-0.75, 6.5], [0.75, 6.5]] as const) {
      const at = (t: number): V3 => [x * (1 - t) + (n[0] + x) * t, y + n[1] * t - 4 * 0.75 * t * (1 - t), 0.1 + n[2] * t];
      for (let i = 0; i < 4; i++) beam(m, at(i / 8), at((i + 1) / 8), 0.018, 0.018, { color: 0x1a1512, rough: 0.6, metal: 0.4 });
    }
  }
  return finish(m);
}

/** Market stall with striped canvas. */
export function stall(seed: number): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(hashInt(seed, 44));
  for (const x of [-0.95, 0.95]) for (const z of [-1.55, 1.55]) m.box([x, x < 0 ? 1.2 : 1.05, z], [0.08, x < 0 ? 2.4 : 2.1, 0.08], OAK, undefined, 0);
  for (let i = 0; i < 9; i++) {
    const z = -1.6 + i * 0.4;
    // One strip has torn off.
    if (i === 6) continue;
    m.box([0, 2.28 + (i % 2) * 0.012, z], [2.2, 0.025, 0.4], { ...CANVAS, color: i % 2 ? 0x8d8571 : 0x5e2118 }, [0, 0, -0.17], 0);
    m.box([1.1, 1.98, z], [0.02, 0.26, 0.4], { ...CANVAS, color: i % 2 ? 0x8d8571 : 0x5e2118 }, undefined, 0);
  }
  m.box([0.35, 0.84, 0], [0.9, 0.06, 3.1], PALE, undefined, 0);
  for (const z of [-1.4, 1.4]) for (const x of [0, 0.7]) m.box([x, 0.4, z], [0.07, 0.84, 0.07], OAK, undefined, 0);
  for (let i = 0; i < 4; i++) {
    const [x, z] = [r.range(0.1, 0.55), -1.1 + i * 0.72];
    m.box([x, 1, z], [0.52, 0.26, 0.42], PALE, [0, r.range(-0.3, 0.3), 0], 0.01);
    if (i % 2) for (let k = 0; k < 7; k++) m.add(new THREE.IcosahedronGeometry(0.06, 0), [x + r.range(-0.18, 0.18), 1.15, z + r.range(-0.13, 0.13)], [0, k, 0], { color: i === 1 ? 0x5a1a12 : 0x6b5a2a, rough: 0.6, metal: 0 });
  }
  barrel(m, [-0.55, 0, 1.1], 0.3, 0.8);
  return finish(m);
}

/** Three steel beams joined in the middle. */
export function hedgehog(): Template {
  const m = new ModelBuilder(true);
  const st: PartStyle = { color: 0x4b3a2e, rough: 0.7, metal: 0.7, blink: Skin.Metal };
  const arms: [V3, V3][] = [[[-0.72, 0, -0.42], [0.72, 1.28, 0.42]], [[0.72, 0, -0.42], [-0.72, 1.28, 0.42]], [[0, 0, 0.84], [0, 1.28, -0.84]]];
  for (const [a, b] of arms) {
    // Rolled beams: two flanges and a web.
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.clone().normalize());
    for (const [w, h, y] of [[0.15, 0.022, 0.07], [0.15, 0.022, -0.07], [0.02, 0.14, 0]] as const) {
      const g = new THREE.BoxGeometry(w, h, d.length());
      g.translate(0, y, 0);
      g.applyQuaternion(q);
      m.add(g, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], [0, 0, 0], st);
    }
  }
  m.box([0, 0.64, 0], [0.36, 0.36, 0.02], st, [0.5, 0.4, 0.8], 0);
  return finish(m);
}

/** Wall of sandbags along x, 3.2 metres long. */
export function sandbags(): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(77);
  for (let row = 0; row < 6; row++) {
    for (const z of row < 4 ? [-0.24, 0.24] : [0]) {
      const n = 5 - (row > 4 ? 1 : 0);
      for (let i = 0; i < n; i++) {
        const x = (i - (n - 1) / 2) * 0.62 + (row % 2 ? 0.16 : -0.12);
        m.box([x, 0.1 + row * 0.19, z + r.range(-0.03, 0.03)], [0.64, 0.23, 0.46], { ...CANVAS, color: r.pick([0x6b6046, 0x5c5340, 0x746a4e]) }, [r.range(-0.05, 0.05), r.range(-0.1, 0.1), r.range(-0.06, 0.06)], 0.09);
      }
    }
  }
  return finish(m, true);
}

/** Road block of tree trunks between stakes. */
export function logs(): Template {
  const m = new ModelBuilder(true);
  const end: PartStyle = { color: 0x8a6f4a, rough: 0.9, metal: 0, blink: Skin.Wood };
  const bark: PartStyle = { ...OAK, color: 0x33281e };
  for (const [y, z, r] of [[0.2, -0.22, 0.2], [0.2, 0.22, 0.21], [0.55, 0.02, 0.2], [0.86, 0, 0.16]] as const) {
    m.cyl([0, y, z], r, r * 0.9, 3.7, 'x', bark, 9);
    for (const s of [-1, 1]) m.cyl([s * 1.855, y, z], r * 0.92, r * 0.92, 0.01, 'x', end, 9);
  }
  for (const x of [-1.2, 1.2]) for (const z of [-0.44, 0.4]) m.cyl([x, 0.55, z], 0.07, 0.06, 1.3, 'y', bark, 6);
  return finish(m);
}

/** Post with the place name (0), or with arms that point to three places (1). */
export function signpost(look: number): Template {
  const m = new ModelBuilder(true);
  if (look === 0) {
    for (const s of [-1, 1]) m.cyl([s * 0.5, 1.2, 0], 0.045, 0.045, 2.6, 'y', IRON, 8);
    m.box([0, 2.08, 0], [1.22, 0.82, 0.04], { color: 0x17150f, rough: 0.6, metal: 0.2 }, undefined, 0.01);
  } else {
    m.cyl([0, 1.4, 0], 0.07, 0.055, 3, 'y', PALE, 8);
    for (let i = 0; i < 3; i++) {
      const a = [0.3, 2.2, 4.4][i]!;
      m.box([Math.sin(a) * 0.55, 2.62 - i * 0.24, Math.cos(a) * 0.55], [0.035, 0.19, 1], PALE, [0, a, 0], 0);
    }
  }
  return finish(m);
}

export function fountain(): Template {
  const m = new ModelBuilder(true);
  const ring = (r0: number, r1: number, y0: number, y1: number, style: PartStyle): void => {
    m.add(new THREE.LatheGeometry([[r0, y0], [r1, y0], [r1, y1], [r0, y1], [r0, y0]].map(([x, y]) => new THREE.Vector2(x, y)), 8), [0, 0, 0], [0, Math.PI / 8, 0], style);
  };
  ring(1.98, 2.24, -0.4, 0.82, STONE);
  ring(1.9, 2.36, 0.82, 1, STONE);
  ring(1.98, 2.5, -0.4, 0.14, STONE);
  // Dark water, and a pillar with a lower bowl and a ball on top.
  m.cyl([0, 0.62, 0], 2, 2, 0.02, 'y', { color: 0x0a0f10, rough: 0.05, metal: 0.1 }, 8);
  lathe(m, [[0.5, 0], [0.5, 0.75], [0.34, 0.9], [0.26, 1.2], [0.34, 1.5], [0.95, 1.72], [1, 1.82], [0.2, 1.8], [0.17, 2.4], [0.28, 2.5], [0.15, 2.6], [0.27, 2.74], [0.31, 2.92], [0.24, 3.12], [0, 3.2]], 12, STONE);
  for (let i = 0; i < 4; i++) m.cyl([Math.sin((i * Math.PI) / 2) * 0.42, 1.24, Math.cos((i * Math.PI) / 2) * 0.42], 0.03, 0.02, 0.34, i % 2 ? 'x' : 'z', IRON, 6);
  return finish(m);
}

/** Obelisk for the fallen of an older war. It carries no emblem. */
export function memorial(): Template {
  const m = new ModelBuilder(true);
  for (const [w, h, y] of [[2.1, 0.4, 0], [1.6, 0.3, 0.32], [1.15, 0.8, 0.86], [1.25, 0.1, 1.3]] as const) m.box([0, y, 0], [w, h, w], STONE, undefined, 0.03);
  m.loft([[-0.42, -0.42], [0.42, -0.42], [0.42, 0.42], [-0.42, 0.42]], [[-0.27, -0.27], [0.27, -0.27], [0.27, 0.27], [-0.27, 0.27]], 1.35, 3.15, STONE);
  m.loft([[-0.27, -0.27], [0.27, -0.27], [0.27, 0.27], [-0.27, 0.27]], [[-0.01, -0.01], [0.01, -0.01], [0.01, 0.01], [-0.01, 0.01]], 3.15, 3.42, STONE);
  m.add(new THREE.TorusGeometry(0.3, 0.08, 6, 14), [0, 0.72, 0.68], [-0.25, 0, 0], { color: 0x16200f, rough: 0.9, metal: 0 });
  return finish(m);
}

export function well(): Template {
  const m = new ModelBuilder(true);
  m.add(new THREE.LatheGeometry([[0.72, -0.3], [0.98, -0.3], [0.98, 0.8], [0.72, 0.8], [0.72, -0.3]].map(([x, y]) => new THREE.Vector2(x, y)), 12), [0, 0, 0], [0, 0, 0], STONE);
  m.cyl([0, 0.3, 0], 0.73, 0.73, 0.02, 'y', { color: 0x050607, rough: 0.05, metal: 0 }, 12);
  for (const s of [-1, 1]) {
    m.box([s * 0.85, 1.1, 0], [0.13, 2.2, 0.13], OAK, undefined, 0);
    m.box([0, 2.32, s * 0.42], [2.2, 0.05, 1.05], { color: 0x4e2a1e, rough: 0.85, metal: 0, blink: Skin.Brick }, [s * 0.62, 0, 0], 0);
  }
  m.cyl([0, 1.62, 0], 0.1, 0.1, 1.6, 'x', OAK, 8);
  m.cyl([0, 1.3, 0], 0.012, 0.012, 0.6, 'y', PALE, 4);
  m.cyl([0, 0.92, 0], 0.13, 0.16, 0.26, 'y', OAK, 10);
  return finish(m);
}

/** Oil lamp on a chain. Hangs down from its origin. */
export function oilLamp(): Template {
  const m = new ModelBuilder(true);
  m.cyl([0, -0.3, 0], 0.008, 0.008, 0.6, 'y', IRON, 4);
  m.cyl([0, -0.62, 0], 0.2, 0.04, 0.1, 'y', { ...IRON, color: 0x2c4034 }, 12);
  m.cyl([0, -0.76, 0], 0.05, 0.06, 0.18, 'y', { color: 0xffa448, rough: 0.2, metal: 0, glow: 3, blink: Blink.Neon }, 8);
  m.cyl([0, -0.9, 0], 0.05, 0.08, 0.1, 'y', IRON, 10);
  return finish(m);
}

/** Pieces of fallen houses: 0 to 2 stones, 3 and 4 bricks, 5 and 6 beams, 7 tiles. */
export function debris(kind: number): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(hashInt(kind, 1911));
  if (kind < 3) {
    const g = new THREE.IcosahedronGeometry(0.55, 0);
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const h = hashInt(Math.round(p.getX(i) * 50), Math.round(p.getY(i) * 50) * 131 + Math.round(p.getZ(i) * 50), kind) / 4294967296;
      const k = 0.65 + h * 0.6;
      p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * [0.4, 0.7, 0.55][kind]!, p.getZ(i) * k * (kind % 2 ? 0.7 : 1));
    }
    g.computeVertexNormals();
    m.add(g, [0, 0, 0], [0, 0, 0], { ...STONE, color: [0x6b6457, 0x565148, 0x7c7462][kind]! });
  } else if (kind < 5) {
    for (let i = 0; i < 7; i++) m.box([r.range(-0.5, 0.5), r.range(-0.1, 0.2), r.range(-0.5, 0.5)], [0.3, 0.12, 0.16], { color: r.pick([0x6a3626, 0x57291d, 0x774433]), rough: 0.95, metal: 0, blink: Skin.Concrete }, [r.range(-0.6, 0.6), r.range(0, 3), r.range(-0.6, 0.6)], 0);
    if (kind === 4) m.box([0, -0.02, 0], [0.9, 0.3, 0.42], { color: 0x6a3626, rough: 0.95, metal: 0, blink: Skin.Brick }, [0.2, 0.4, 0.1], 0);
  } else if (kind < 7) {
    m.box([0, 0, 0], [0.2, 0.2, 3], { ...TARRED, color: kind === 5 ? 0x15120f : 0x3a2d20 }, undefined, 0.02);
    if (kind === 6) m.box([0.3, 0.05, 0.4], [0.15, 0.14, 1.7], TARRED, [0.1, 0.9, 0], 0);
  } else {
    for (let i = 0; i < 9; i++) m.box([r.range(-0.6, 0.6), r.range(-0.04, 0.14), r.range(-0.6, 0.6)], [0.19, 0.02, 0.32], { color: r.pick([0x71311f, 0x5a261a, 0x4a2a20]), rough: 0.85, metal: 0 }, [r.range(-0.5, 0.5), r.range(0, 3), r.range(-0.5, 0.5)], 0);
  }
  return finish(m);
}
