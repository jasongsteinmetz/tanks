// Sacred Heart in Tampa (1905): rough granite below, veined marble above, green copper on top.
// x runs from the front doors on Florida Avenue to the altar, z from Twiggs Street to the south.
// Walls and roofs are laid face by face with the template pictures, so that the stones keep their
// size and the windows can break. Everything finer is a model.

import * as THREE from 'three/webgpu';
import type { ShellBuilder } from '../templates/shell.ts';
import { ModelBuilder, type PartStyle } from './geo.ts';

type V3 = readonly [number, number, number];
type P2 = readonly [number, number];
type Outline = readonly P2[];

const TRIM: PartStyle = { color: 0xcac9c5, rough: 0.72, metal: 0 };
const PALE: PartStyle = { color: 0xa39f97, rough: 0.85, metal: 0 };
const TRACERY: PartStyle = { color: 0xa8a08c, rough: 0.8, metal: 0 };
const WHITE: PartStyle = { color: 0xe4e5e2, rough: 0.6, metal: 0 };
const COPPER: PartStyle = { color: 0x4e8574, rough: 0.6, metal: 0.25 };
/** Weathered bronze of the dome, with pale streaks on its seams. */
const BRONZE: PartStyle = { color: 0x48514c, rough: 0.55, metal: 0.35 };
const STREAK: PartStyle = { color: 0x7fa596, rough: 0.7, metal: 0.1 };
const LEAD: PartStyle = { color: 0x3d5552, rough: 0.5, metal: 0.4 };
const OAK: PartStyle = { color: 0x6b2f14, rough: 0.6, metal: 0 };
const IRON: PartStyle = { color: 0x1a1c1c, rough: 0.5, metal: 0.6 };
const SHADE: PartStyle = { color: 0x0b0c0e, rough: 0.9, metal: 0 };

const [GRANITE, MARBLE, ROOF, GLASS] = ['wall-granite-rough', 'wall-marble-ashlar', 'roof-copper', 'church-windows'] as const;
/** Windows in the picture: bay, storey (1 is its upper row), and the size of the cell in metres. */
const AISLE = [0, 1, 2.6, 7.2] as const;
const UPPER = [1, 1, 2.4, 3.4] as const;
const SLIM = [2, 1, 1.5, 3] as const;
const ROSE = [3, 1, 6.8, 6.8] as const;
const DRUM = [0, 0, 1.9, 3.4] as const;
const SASH = [1, 0, 1.9, 2.8] as const;
const ROUND = [2, 0, 1.5, 1.5] as const;
type Cell = readonly [number, number, number, number];

const EAVES = 16.6;
const RIDGE = 23.2;
/** Top of the granite. */
const LOW = 9.8;
/** Middle of the crossing. */
const CROSS = 28.9;

const ngon = (x: number, z: number, r: number, n = 8, turn = 0.5): P2[] => Array.from({ length: n }, (_, i): P2 => { const a = ((i + turn) / n) * Math.PI * 2; return [x + Math.sin(a) * r, z + Math.cos(a) * r]; });

class Mason {
  readonly m = new ModelBuilder(true);
  private readonly b: ShellBuilder | null;
  private readonly to: (p: V3) => V3;

  constructor(b: ShellBuilder | null, to: (p: V3) => V3) {
    this.b = b;
    this.to = to;
  }

  /** Flat piece of wall or roof that looks along `n`, with its corners in any order round. */
  flat(p: readonly V3[], n: V3, what: string): void {
    const [a, b, c] = [p[0]!, p[1]!, p[2]!];
    const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]] as [V3, V3];
    const dot = (u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2];
    this.b?.laid((dot < 0 ? [...p].reverse() : p).map(this.to), what);
  }

  /** Any closed shape in stone or copper. */
  solid(g: THREE.BufferGeometry, at: V3, what: string, turn = 0): void {
    const flat = g.index ? g.toNonIndexed() : g;
    if (turn) flat.rotateY(turn);
    const p = flat.getAttribute('position');
    const q = (i: number): V3 => this.to([p.getX(i) + at[0], p.getY(i) + at[1], p.getZ(i) + at[2]]);
    for (let i = 0; i < p.count; i += 3) {
      const t = [q(i), q(i + 1), q(i + 2)];
      const [u, v] = [[t[1]![0] - t[0]![0], t[1]![1] - t[0]![1], t[1]![2] - t[0]![2]], [t[2]![0] - t[0]![0], t[2]![1] - t[0]![1], t[2]![2] - t[0]![2]]] as [V3, V3];
      if (Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) > 1e-5) this.b?.laid(t, what);
    }
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, what: string): void {
    this.solid(new THREE.BoxGeometry(w, h, d), [x, y, z], what);
  }

  /** Walls round an outline seen from above, without a lid. */
  round(o: Outline, y0: number, y1: number, what: string): void {
    const sign = Math.sign(o.reduce((s, p, i) => s + p[0] * o[(i + 1) % o.length]![1] - o[(i + 1) % o.length]![0] * p[1], 0));
    o.forEach((a, i) => {
      const b = o[(i + 1) % o.length]!;
      this.flat([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], [(b[1] - a[1]) * sign, 0, (a[0] - b[0]) * sign], what);
    });
  }

  lid(o: Outline, y: number, what: string): void {
    for (const t of THREE.ShapeUtils.triangulateShape(o.map(([x, z]) => new THREE.Vector2(x, z)), [])) this.flat(t.map((k): V3 => [o[k]![0], y, o[k]![1]]), [0, 1, 0], what);
  }

  /** Ledge round an outline. */
  ledge(o: Outline, y: number, tall: number, out: number, style: PartStyle): void {
    const mid = o.reduce((s, p): P2 => [s[0] + p[0] / o.length, s[1] + p[1] / o.length], [0, 0] as P2);
    o.forEach((a, i) => {
      const b = o[(i + 1) % o.length]!;
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
      const len = Math.hypot(dx, dz);
      const [cx, cz] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const side = Math.sign(dz * (cx - mid[0]) - dx * (cz - mid[1]));
      this.m.box([cx + (dz / len) * side * out * 0.5, y, cz - (dx / len) * side * out * 0.5], [len + out * 0.85, tall, out], style, [0, -Math.atan2(dz, dx), 0], 0.02);
    });
  }

  /** Window in a wall that looks along the angle `yaw` (0 is south, a quarter turn is towards the altar). `y` is its foot. */
  window(x: number, y: number, z: number, yaw: number, [bay, storey, w, h]: Cell, stone: string, scale = 1, tall = scale): void {
    const [nx, nz] = [Math.sin(yaw), Math.cos(yaw)];
    const at = (s: number, up: number): V3 => this.to([x + nx * 0.05 + nz * s, y + up, z + nz * 0.05 - nx * s]);
    const [a, b] = [(w * scale) / 2, h * tall];
    this.b?.pane([at(-a, 0), at(a, 0), at(a, b), at(-a, b)], stone, bay, storey);
  }

  /** Raised arch over a window or door, open below. `y` is the height of its middle. */
  hood(x: number, y: number, z: number, yaw: number, r0: number, r1: number, deep: number, style: PartStyle | string, from = 0, to = Math.PI): void {
    const s = new THREE.Shape();
    s.absarc(0, 0, r1, from, to, false);
    s.absarc(0, 0, r0, to, from, true);
    const g = new THREE.ExtrudeGeometry(s, { depth: deep, bevelEnabled: false, curveSegments: typeof style === 'string' ? 20 : 14 });
    if (typeof style === 'string') this.solid(g, [x, y, z], style, yaw);
    else this.m.add(g, [x, y, z], [0, yaw, 0], style);
  }

  /** Slender column with base and capital. */
  column(x: number, y0: number, y1: number, z: number, r: number, style = TRIM): void {
    this.m.cyl([x, (y0 + y1) / 2, z], r, r * 0.92, y1 - y0, 'y', style, 10);
    this.m.box([x, y0 + r * 0.6, z], [r * 3, r * 1.2, r * 3], style);
    this.m.cyl([x, y1 - r * 1.4, z], r, r * 1.7, r * 1.6, 'y', style, 10);
    this.m.box([x, y1 - r * 0.3, z], [r * 3.6, r * 0.7, r * 3.6], style);
  }

  /** Row of small blocks under the eaves. */
  teeth(x0: number, z0: number, x1: number, z1: number, y: number, style = TRIM): void {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.round(len / 0.42);
    const yaw = Math.atan2(x1 - x0, z1 - z0);
    for (let i = 0; i < n; i++) this.m.box([x0 + ((x1 - x0) * (i + 0.5)) / n, y, z0 + ((z1 - z0) * (i + 0.5)) / n], [0.3, 0.3, 0.2], style, [0, yaw, 0], 0);
    this.m.box([(x0 + x1) / 2, y + 0.24, (z0 + z1) / 2], [0.42, 0.18, len], style, [0, yaw, 0], 0.02);
  }

  /** Eight-sided shaft with a stone point. */
  shaft(x: number, z: number, y0: number, y1: number, r: number): void {
    const o = ngon(x, z, r);
    this.round(o, y0, y1, MARBLE);
    this.ledge(o, y1 + 0.12, 0.3, 0.16, TRIM);
    this.round(ngon(x, z, r * 0.8), y1 + 0.2, y1 + 1.5, MARBLE);
    this.ledge(ngon(x, z, r * 0.8), y1 + 1.5, 0.22, 0.14, TRIM);
    this.solid(new THREE.CylinderGeometry(0.08, r * 0.82, 1.9, 8, 1).rotateY(Math.PI / 8), [x, y1 + 2.5, z], MARBLE);
    for (const [h, k] of [[2.15, 0.7], [2.8, 0.42]] as const) this.m.cyl([x, y1 + h, z], r * k + 0.05, r * k, 0.12, 'y', TRIM, 8);
    this.m.add(new THREE.SphereGeometry(0.16, 8, 6), [x, y1 + 3.5, z], [0, 0, 0], TRIM);
  }

  cross(x: number, y: number, z: number, h: number, style: PartStyle, yaw = 0): void {
    this.m.box([x, y + h / 2, z], [h * 0.09, h, h * 0.09], style);
    this.m.box([x, y + h * 0.66, z], [h * 0.08, h * 0.09, h * 0.6], style, [0, yaw, 0]);
  }
}

/** Stone tracery of a rose window: twelve round lights outside, twelve drops inside, and a flower in the middle. */
function tracery(r: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.absarc(0, 0, r, 0, Math.PI * 2, false);
  const k = r / 3.35;
  const hole = (x: number, y: number, q: number): void => {
    const h = new THREE.Path();
    h.absarc(x, y, q, 0, Math.PI * 2, true);
    s.holes.push(h);
  };
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const at = (q: number, side = 0): THREE.Vector2 => new THREE.Vector2((Math.cos(a) * q - Math.sin(a) * side) * k, (Math.sin(a) * q + Math.cos(a) * side) * k);
    const o = at(2.72);
    hole(o.x, o.y, 0.575 * k);
    // A drop: narrow at the flower, round at the light.
    const h = new THREE.Path();
    h.moveTo(at(0.86, 0.13).x, at(0.86, 0.13).y);
    for (const [q, w] of [[1.45, 0.24], [1.68, 0.34], [1.86, 0.33], [2, 0.2], [2.05, 0], [2, -0.2], [1.86, -0.33], [1.68, -0.34], [1.45, -0.24], [0.86, -0.13]] as const) h.lineTo(at(q, w).x, at(q, w).y);
    h.closePath();
    s.holes.push(h);
    const b = a + Math.PI / 12;
    hole(Math.cos(b) * 2.13 * k, Math.sin(b) * 2.13 * k, 0.16 * k);
    hole(Math.cos(b) * 3.1 * k, Math.sin(b) * 3.1 * k, 0.12 * k);
  }
  const f = new THREE.Path();
  for (let i = 0; i <= 48; i++) {
    const a = -(i / 48) * Math.PI * 2;
    const q = (0.44 + 0.2 * Math.abs(Math.cos(a * 2))) * k;
    if (i) f.lineTo(Math.cos(a) * q, Math.sin(a) * q);
    else f.moveTo(q, 0);
  }
  s.holes.push(f);
  return new THREE.ExtrudeGeometry(s, { depth: 0.2, bevelEnabled: false, curveSegments: 10 });
}

function rose(w: Mason, x: number, y: number, z: number, yaw: number, r: number): void {
  const [nx, nz] = [Math.sin(yaw), Math.cos(yaw)];
  w.window(x, y - 3.4 * (r / 3.22), z, yaw, ROSE, MARBLE, r / 3.22);
  w.m.add(tracery(r), [x + nx * 0.12, y, z + nz * 0.12], [0, yaw, 0], TRACERY);
  // Round bars give the plate its depth.
  const ring = (q: number, a: number, size: number, thick: number): void => {
    const [s, up] = [Math.cos(a) * q, Math.sin(a) * q];
    w.m.add(new THREE.TorusGeometry(size, thick, 6, size > 2 ? 48 : 20), [x + nx * 0.34 + nz * s, y + up, z + nz * 0.34 - nx * s], [0, yaw, 0], TRACERY);
  };
  const k = r / 3.35;
  ring(0, 0, r, 0.17);
  ring(0, 0, 0.78 * k, 0.09);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ring(2.72 * k, a, 0.62 * k, 0.075);
    const b = a + Math.PI / 12;
    const [q0, q1] = [0.85 * k, 1.95 * k];
    const g = new THREE.CylinderGeometry(0.065, 0.065, q1 - q0, 7).translate(0, (q0 + q1) / 2, 0).rotateZ(b - Math.PI / 2);
    w.m.add(g, [x + nx * 0.36, y, z + nz * 0.36], [0, yaw, 0], TRACERY);
  }
}

/** Slab with a gable on top, `half` wide, that looks along x (`side` -1 or 1) or, turned, along z. Its face can have a hole. */
function gable(w: Mason, at: V3, yaw: number, half: number, y0: number, shoulder: number, apex: number, thick: number, hole?: THREE.Path): void {
  const s = new THREE.Shape([[-half, y0], [half, y0], [half, shoulder], [0, apex], [-half, shoulder]].map(([a, b]) => new THREE.Vector2(a, b)));
  if (hole) s.holes.push(hole);
  w.solid(new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false, curveSegments: 28 }).translate(0, 0, -thick), at, MARBLE, yaw);
  // Coping up both slopes.
  const [run, rise] = [half + 0.1, apex - shoulder];
  const len = Math.hypot(run, rise);
  for (const q of [-1, 1]) {
    const g = new THREE.BoxGeometry(len + 0.3, 0.3, thick + 0.4).rotateZ(-q * Math.atan2(rise, run)).translate((q * run) / 2, (apex + shoulder) / 2 + 0.12, -thick / 2);
    w.m.add(g, at as [number, number, number], [0, yaw, 0], TRIM);
  }
}

function front(w: Mason): void {
  const { m } = w;
  const W = -Math.PI / 2;
  const mid = 14.7;
  // The great arch is open down to the ledge above the doors.
  const open = 4.15;
  const hole = new THREE.Path();
  hole.moveTo(open, 8.3);
  hole.lineTo(-open, 8.3);
  hole.lineTo(-open, mid);
  hole.absarc(0, mid, open, Math.PI, 0, true);
  hole.lineTo(open, 8.3);
  gable(w, [0, 0, 0], W, 6.6, 0, 18.9, 24.9, 1.5, hole);
  const back = 0.95;
  w.flat([[back, 8.2, -4.3], [back, 8.2, 4.3], [back, 19, 4.3], [back, 19, -4.3]], [-1, 0, 0], MARBLE);
  rose(w, back, mid, 0, W, 3.3);
  // Rings that step back towards the window.
  w.hood(0.45, mid, 0, W, 3.75, 4.16, 0.02, MARBLE);
  for (const [r0, r1, x, deep] of [[3.62, 3.9, 0.95, 0.45], [4.12, 4.42, 0.4, 0.55], [4.62, 4.86, 0, 0.2], [5.1, 5.42, 0, 0.3]] as const) w.hood(x, mid, 0, W, r0, r1, deep, TRIM);
  for (const [r0, r1, x, deep] of [[3.88, 4.16, 0.95, 0.72], [4.42, 4.62, 0, 0.1], [4.86, 5.1, 0, 0.14]] as const) w.hood(x, mid, 0, W, r0, r1, deep, MARBLE);
  for (const q of [-1, 1]) {
    for (const [z, x] of [[3.9, 0.55], [4.45, -0.12], [5.1, -0.16]] as const) {
      w.column(x, 8.4, 13.9, z * q, 0.17);
      m.cyl([x, 11.2, z * q], 0.23, 0.23, 0.2, 'y', TRIM, 10);
    }
    m.box([-0.12, 14.4, 4.95 * q], [0.5, 0.7, 1.7], TRIM);
    m.box([0.5, 14.4, 3.95 * q], [0.94, 0.7, 0.56], TRIM);
    // Windows on both sides below the rose.
    w.window(back, 8.45, 2.75 * q, W, SASH, MARBLE, 0.9);
    w.hood(back, 10.35, 2.75 * q, W, 0.6, 0.86, 0.3, TRIM);
    for (const s of [-0.78, 0.78]) w.column(0.8, 8.4, 10.25, 2.75 * q + s, 0.1);
    w.shaft(0.55, 6.75 * q, 0, 19.6, 0.95);
  }
  // Louvre near the top.
  m.box([-0.02, 22, 0], [0.12, 1.5, 0.75], SHADE);
  for (let i = 0; i < 9; i++) m.box([-0.08, 21.35 + i * 0.16, 0], [0.12, 0.05, 0.72], PALE, [0, 0, 0.5], 0);
  w.hood(0, 22.7, 0, W, 0.4, 0.62, 0.18, TRIM);
  m.box([0.6, 25.2, 0], [0.7, 0.8, 0.7], COPPER);
  w.cross(0.6, 25.5, 0, 2, COPPER);
  // Ledge on small brackets above the doors.
  w.box(-0.35, 7.65, 0, 0.7, 0.5, 13, MARBLE);
  m.box([-0.42, 8, 0], [0.95, 0.24, 13.1], TRIM);
  m.box([-0.36, 7.38, 0], [0.76, 0.12, 13.05], TRIM);
  for (let z = -6.1; z <= 6.2; z += 0.55) if (Math.abs(z) > 2.3) m.box([-0.62, 7.62, z], [0.32, 0.42, 0.2], TRIM);
  // Small gable with the pedestal and the statue.
  const s = new THREE.Shape([[-2, 7.4], [2, 7.4], [2, 7.9], [0, 9.75], [-2, 7.9]].map(([a, b]) => new THREE.Vector2(a, b)));
  w.solid(new THREE.ExtrudeGeometry(s, { depth: 0.95, bevelEnabled: false }), [0, 0, 0], MARBLE, W);
  for (const q of [-1, 1]) {
    m.add(new THREE.BoxGeometry(2.8, 0.26, 1.2).rotateZ(-q * Math.atan2(1.85, 2)).translate(q, 8.98, 0.5), [0, 0, 0], [0, W, 0], TRIM);
    m.box([-0.6, 7.75, 2.25 * q], [1.15, 1.5, 0.55], TRIM);
    m.cyl([-0.75, 6.5, 2.25 * q], 0.2, 0.24, 1, 'y', TRIM, 10);
    m.add(new THREE.SphereGeometry(0.28, 10, 8), [-0.75, 5.95, 2.25 * q], [0, 0, 0], TRIM);
  }
  m.box([-0.98, 8.45, 0], [0.06, 0.9, 0.9], PALE, [Math.PI / 4, 0, 0]);
  m.box([-0.55, 10.1, 0], [0.7, 0.95, 0.7], TRIM);
  m.box([-0.55, 10.62, 0], [0.86, 0.14, 0.86], TRIM);
  const robe = [[0.3, 0], [0.31, 0.5], [0.25, 0.95], [0.27, 1.25], [0.2, 1.45], [0.08, 1.52]].map(([r, h]) => new THREE.Vector2(r, h));
  m.add(new THREE.LatheGeometry(robe, 12), [-0.55, 10.68, 0], [0, 0, 0], WHITE);
  m.add(new THREE.SphereGeometry(0.14, 10, 8), [-0.57, 12.33, 0], [0, 0, 0], WHITE);
  for (const q of [-1, 1]) m.cyl([-0.72, 11.75, 0.2 * q], 0.07, 0.06, 0.55, 'y', WHITE, 7);
  // Three doorways: rings on columns, a fan of glass and oak doors.
  const floor = 1.4;
  for (const [z, half, spring] of [[0, 1, 4.35], [-4, 0.78, 4.1], [4, 0.78, 4.1]] as const) {
    m.box([-0.04, (floor + spring) / 2, z], [0.12, spring - floor, half * 2], OAK);
    m.box([-0.12, (floor + spring) / 2, z], [0.05, spring - floor, 0.05], SHADE, undefined, 0);
    for (const q of [-1, 1]) for (let i = 0; i < 4; i++) m.box([-0.12, floor + 0.42 + i * 0.7, z + q * half * 0.5], [0.06, 0.5, half * 0.66], { ...OAK, color: 0x82401d }, undefined, 0.02);
    m.box([-0.12, spring, z], [0.14, 0.14, half * 2], OAK);
    const fan = new THREE.Shape();
    fan.absarc(0, 0, half, 0, Math.PI, false);
    m.add(new THREE.ExtrudeGeometry(fan, { depth: 0.1, bevelEnabled: false, curveSegments: 14 }), [-0.02, spring, z], [0, W, 0], { color: 0x1c2429, rough: 0.12, metal: 0.3 });
    for (const a of [0.6, Math.PI / 2, Math.PI - 0.6]) m.add(new THREE.BoxGeometry(half, 0.06, 0.05).translate(half / 2, 0, 0).rotateZ(a), [-0.14, spring, z], [0, W, 0], OAK);
    const step = 0.27;
    for (let k = 0; k < 3; k++) {
      const r = half + 0.04 + k * step;
      w.hood(0, spring, z, W, r, r + step, 0.24 + k * 0.17, k === 1 ? MARBLE : TRIM);
      for (const q of [-1, 1]) {
        w.column(-0.24 - k * 0.17, floor, spring, z + q * (r + step / 2), 0.105);
        w.box(-0.06 - k * 0.085, (floor + spring) / 2, z + q * (r + step / 2), 0.12 + k * 0.17, spring - floor, step, MARBLE);
      }
    }
  }
  // Steps and handrails.
  for (let i = 0; i < 7; i++) {
    const top = floor - i * 0.2;
    m.box([i ? -1.35 - i * 0.34 + 0.17 : -0.68, top / 2 - 0.2, 0], [i ? 0.36 : 1.4, top + 0.4, 13.4 + (i ? 0.4 : 0)], PALE);
  }
  for (const z of [-5.6, -2.1, 2.1, 5.6]) {
    for (const [x, y] of [[-1.3, floor], [-3.4, 0.2]] as const) m.cyl([x, y + 0.45, z], 0.03, 0.03, 0.9, 'y', IRON, 6);
    m.tube([[-0.5, floor + 0.9, z], [-1.3, floor + 0.9, z], [-3.4, 1.1, z]], 0.03, IRON);
  }
}

/** Eight-sided corner tower, granite below and marble above. */
function turret(w: Mason, x: number, z: number, r: number, change: number, top: number, sides: readonly number[]): void {
  const o = ngon(x, z, r);
  w.round(ngon(x, z, r + 0.14), 0, 1.6, GRANITE);
  w.round(o, 1.6, change, GRANITE);
  w.round(o, change, top, MARBLE);
  w.ledge(ngon(x, z, r), 1.65, 0.3, 0.3, PALE);
  w.ledge(o, change - 2.9, 0.34, 0.2, PALE);
  w.ledge(o, change, 0.3, 0.18, TRIM);
  w.ledge(o, top - 0.5, 0.22, 0.16, TRIM);
  w.ledge(o, top, 0.34, 0.3, TRIM);
  const point = ngon(x, z, r + 0.3);
  point.forEach((a, i) => {
    const b = point[(i + 1) % 8]!;
    w.flat([[a[0], top + 0.17, a[1]], [b[0], top + 0.17, b[1]], [x, top + 0.9, z]], [0, 1, 0], ROOF);
  });
  const flat = r * Math.cos(Math.PI / 8);
  sides.forEach((k) => {
    const a = (k * Math.PI) / 4;
    const [px, pz] = [x + Math.sin(a) * flat, z + Math.cos(a) * flat];
    if (k % 2) {
      // Pairs of narrow windows on the slanted sides.
      for (const s of [-0.42, 0.42]) w.window(px + Math.cos(a) * s, change + 1.35, pz - Math.sin(a) * s, a, SLIM, MARBLE, 0.55, 0.82);
    } else {
      w.window(px, change + 1.2, pz, a, SLIM, MARBLE, 1, 0.95);
      w.window(px, 2.4, pz, a, SLIM, GRANITE, 1.15, 1.3);
      w.hood(px, 5.3, pz, a, 0.55, 0.85, 0.12, PALE);
    }
  });
}

function nave(w: Mason): void {
  const { m } = w;
  const west = 1.4;
  // Windows between the turret and the transept: five bays.
  const bays = Array.from({ length: 5 }, (_, i) => 6.9 + i * 3.35);
  for (const q of [-1, 1]) {
    const yaw = q > 0 ? 0 : Math.PI;
    // Aisle.
    w.flat([[west, -1, 9.9 * q], [46, -1, 9.9 * q], [46, LOW, 9.9 * q], [west, LOW, 9.9 * q]], [0, 0, q], GRANITE);
    w.flat([[west, LOW + 0.1, 10.3 * q], [46, LOW + 0.1, 10.3 * q], [46, 12.4, 6.7 * q], [west, 12.4, 6.7 * q]], [0, 1, 0], ROOF);
    w.flat([[46, -1, 6.7 * q], [46, -1, 9.9 * q], [46, LOW + 0.3, 9.9 * q], [46, 12.4, 6.7 * q]], [1, 0, 0], GRANITE);
    m.box([(west + 46) / 2, LOW, 10 * q], [46 - west, 0.26, 0.4], PALE);
    // Clerestory.
    w.flat([[west, LOW, 6.8 * q], [46, LOW, 6.8 * q], [46, EAVES, 6.8 * q], [west, EAVES, 6.8 * q]], [0, 0, q], MARBLE);
    w.teeth(5.4, 6.9 * q, 23, 6.9 * q, EAVES - 0.45);
    w.teeth(34.8, 6.9 * q, 46, 6.9 * q, EAVES - 0.45);
    w.flat([[west, EAVES - 0.25, 7.2 * q], [46.2, EAVES - 0.25, 7.2 * q], [46.2, RIDGE, 0], [west, RIDGE, 0]], [0, 1, 0], ROOF);
    m.box([(west + 46) / 2, EAVES - 0.24, 7.22 * q], [46 - west, 0.16, 0.14], LEAD);
    bays.forEach((x, i) => {
      if (q < 0) {
        w.window(x, 1.3, 9.9 * q, yaw, AISLE, GRANITE);
        w.hood(x, 6.6, 9.9 * q, yaw, 0.98, 1.24, 0.1, PALE);
        w.teeth(x - 1.3, 9.98 * q, x + 1.3, 9.98 * q, LOW - 0.55, PALE);
        // Buttresses with a sloping foot.
        w.box(x + 1.67, LOW / 2 - 0.2, 10.05 * q, 0.62, LOW - 0.4, 0.5, GRANITE);
        w.box(x + 1.67, 1.9, 10.2 * q, 0.72, 3.8, 0.8, GRANITE);
        m.box([x + 1.67, 3.9, 10.15 * q], [0.8, 0.3, 0.78], PALE);
        m.box([x + 1.67, LOW - 0.6, 10.1 * q], [0.74, 0.3, 0.62], PALE);
      }
      w.window(x, 12.35, 6.8 * q, yaw, UPPER, MARBLE);
      w.hood(x, 14.6, 6.8 * q, yaw, 0.84, 1.08, 0.12, TRIM);
      if (i < 4) w.box(x + 1.67, 14.3, 6.9 * q, 0.5, 3.6, 0.3, MARBLE);
    });
    for (const x of [37.6, 41.6]) {
      w.window(x, 12.35, 6.8 * q, yaw, UPPER, MARBLE);
      w.hood(x, 14.6, 6.8 * q, yaw, 0.84, 1.08, 0.12, TRIM);
    }
  }
  w.box((west + 46) / 2, 0.55, -9.98, 46 - west, 1.1, 0.4, GRANITE);
  m.box([(west + 46) / 2, 1.16, -10.02], [46 - west, 0.16, 0.5], PALE);
  m.box([(west + 46) / 2, RIDGE + 0.05, 0], [46 - west, 0.2, 0.3], COPPER);
}

function transept(w: Mason): void {
  const { m } = w;
  const [x0, x1, end] = [23, 34.8, 14.2];
  const half = (x1 - x0) / 2;
  for (const q of [-1, 1]) {
    const yaw = q > 0 ? 0 : Math.PI;
    for (const [x, out] of [[x0, -1], [x1, 1]] as const) {
      w.flat([[x, -1, 6.8 * q], [x, -1, end * q], [x, LOW + 0.6, end * q], [x, LOW + 0.6, 6.8 * q]], [out, 0, 0], GRANITE);
      w.flat([[x, LOW + 0.6, 6.8 * q], [x, LOW + 0.6, end * q], [x, EAVES, end * q], [x, EAVES, 6.8 * q]], [out, 0, 0], MARBLE);
      m.box([x + out * 0.1, LOW + 0.6, ((6.8 + end) / 2) * q], [0.3, 0.3, end - 6.8], TRIM);
      w.teeth(x + out * 0.1, 7.2 * q, x + out * 0.1, 13.2 * q, EAVES - 0.45);
      w.flat([[CROSS + out * (half + 0.35), EAVES - 0.25, 0], [CROSS + out * (half + 0.35), EAVES - 0.25, end * q], [CROSS, RIDGE, end * q], [CROSS, RIDGE, 0]], [0, 1, 0], ROOF);
      for (const z of [8.7, 12]) {
        w.window(x, 12.35, z * q, (out * Math.PI) / 2, UPPER, MARBLE);
        w.hood(x, 14.6, z * q, (out * Math.PI) / 2, 0.84, 1.08, 0.12, TRIM);
      }
    }
    gable(w, [CROSS, 0, end * q], yaw, half, LOW + 0.6, 17.6, 24.1, 0.9);
    w.flat([[x0, -1, end * q], [x1, -1, end * q], [x1, LOW + 0.6, end * q], [x0, LOW + 0.6, end * q]], [0, 0, q], GRANITE);
    rose(w, CROSS, 14.35, end * q, yaw, 3.05);
    for (const [r0, r1, deep] of [[3.25, 3.55, 0.34], [3.85, 4.1, 0.2]] as const) w.hood(CROSS, 14.35, end * q, yaw, r0, r1, deep, TRIM, 0, Math.PI * 1.999);
    m.box([CROSS, 20.6, (end + 0.03) * q], [0.6, 1.5, 0.12], SHADE);
    for (let i = 0; i < 9; i++) m.box([CROSS, 19.95 + i * 0.16, (end + 0.08) * q], [0.58, 0.05, 0.12], PALE, undefined, 0);
    for (const x of [x0 + 0.5, x1 - 0.5]) {
      w.shaft(x, (end - 0.3) * q, LOW + 0.6, 18.4, 0.85);
      // Round granite buttress with a low cap.
      w.round(ngon(x, (end - 0.3) * q, 1.15, 12), -1, LOW + 0.4, GRANITE);
      m.cyl([x, LOW + 0.5, (end - 0.3) * q], 1.34, 1.34, 0.3, 'y', PALE, 14);
      m.cyl([x, LOW + 0.9, (end - 0.3) * q], 1.3, 0.85, 0.55, 'y', PALE, 14);
    }
    m.box([CROSS, LOW + 0.6, (end + 0.12) * q], [x1 - x0 - 2, 0.32, 0.4], TRIM);
    // Three tall windows under a small gable.
    for (const [x, tall] of [[-2.35, 0.86], [0, 1.04], [2.35, 0.86]] as const) {
      w.window(CROSS + x, 1.4, end * q, yaw, AISLE, GRANITE, 0.72, tall);
      w.hood(CROSS + x, 1.4 + tall * 5.72, end * q, yaw, 0.72, 0.98, 0.16, PALE);
    }
    for (const s of [-1, 1]) m.add(new THREE.BoxGeometry(3.7, 0.3, 0.5).rotateZ(-s * Math.atan2(1.9, 3.4)).translate(s * 1.82, 9.96, 0.2), [CROSS, 0, end * q], [0, yaw, 0], PALE);
    m.box([CROSS, 11, (end + 0.2) * q], [0.62, 0.46, 0.56], PALE);
    const s = new THREE.Shape([[-3.4, 9.05], [3.4, 9.05], [0, 10.95]].map(([a, b]) => new THREE.Vector2(a, b)));
    w.solid(new THREE.ExtrudeGeometry(s, { depth: 0.22, bevelEnabled: false }), [CROSS, 0, end * q], GRANITE, yaw);
  }
  // Side door towards Florida Avenue, with a pair of windows, a round one and a gable above it.
  const [x, z] = [x0, -12.05];
  const W = -Math.PI / 2;
  m.box([x - 0.05, 2.4, z], [0.14, 2.6, 1.5], OAK);
  const top = new THREE.Shape();
  top.absarc(0, 0, 0.75, 0, Math.PI, false);
  m.add(new THREE.ExtrudeGeometry(top, { depth: 0.12, bevelEnabled: false, curveSegments: 12 }), [x, 3.7, z], [0, W, 0], OAK);
  w.hood(x, 3.7, z, W, 0.78, 1.2, 0.2, PALE);
  for (const s of [-1, 1]) m.box([x - 0.1, 2.4, z + s], [0.2, 2.6, 0.4], PALE);
  for (const s of [-0.45, 0.45]) w.window(x, 5, z + s, W, SLIM, GRANITE, 0.6, 0.72);
  w.window(x, 7.35, z, W, ROUND, GRANITE, 0.85);
  for (const s of [-1, 1]) m.add(new THREE.BoxGeometry(1.9, 0.26, 0.42).rotateZ(-s * 0.82).translate(s * 0.62, 9.75, 0.12), [x, 0, z], [0, W, 0], PALE);
  for (let i = 0; i < 5; i++) m.box([x - 0.6 - i * 0.32, (1.1 - i * 0.22) / 2, z], [i ? 0.34 : 1, 1.1 - i * 0.22, 2.2], PALE);
}

/** Vestries and the round choir behind the altar. */
function east(w: Mason): void {
  // Stair tower beside the transept.
  const tower = ngon(36.4, -10.6, 2, 14);
  w.round(tower, -1, 11.2, GRANITE);
  w.ledge(tower, 11.2, 0.36, 0.25, PALE);
  tower.forEach((a, i) => { const b = tower[(i + 1) % 14]!; w.flat([[a[0], 11.3, a[1]], [b[0], 11.3, b[1]], [36.4, 12.4, -10.6]], [0, 1, 0], ROOF); });
  const apse = Array.from({ length: 11 }, (_, i): P2 => { const a = (i / 10) * Math.PI; return [46 + Math.sin(a) * 6.8, -Math.cos(a) * 6.8]; });
  for (let i = 0; i < 10; i++) {
    const [a, b] = [apse[i]!, apse[i + 1]!];
    const n: V3 = [(a[0] + b[0]) / 2 - 46, 0, (a[1] + b[1]) / 2];
    w.flat([[a[0], 4, a[1]], [b[0], 4, b[1]], [b[0], EAVES, b[1]], [a[0], EAVES, a[1]]], n, MARBLE);
    const out = (p: P2): V3 => [46 + (p[0] - 46) * 1.06, EAVES - 0.2, p[1] * 1.06];
    w.flat([out(a), out(b), [46, RIDGE, 0]], [0, 1, 0], ROOF);
    w.teeth(a[0], a[1], b[0], b[1], EAVES - 0.45);
    if (i % 2) w.window((a[0] + b[0]) / 2, 7.6, (a[1] + b[1]) / 2, Math.atan2(n[0], n[2]), AISLE, MARBLE, 0.8, 1.02);
  }
  const low: Outline = [[42, -10], [46.2, -17.7], [59.2, -17.7], [59.2, 17.7], [46, 17.7], [42, 10]];
  w.round(low, -1, 4.9, GRANITE);
  w.ledge(low, 4.9, 0.3, 0.3, PALE);
  // Its roof rises from all sides to the round wall.
  const inner = low.map(([x, z]): P2 => [47 + (x - 47) * 0.42, z * 0.42]);
  low.forEach((a, i) => {
    const j = (i + 1) % low.length;
    const [b, c, d] = [low[j]!, inner[j]!, inner[i]!];
    const o = (p: P2): V3 => [47 + (p[0] - 47) * 1.02, 4.95, p[1] * 1.02];
    w.flat([o(a), o(b), [c[0], 7.4, c[1]]], [0, 1, 0], ROOF);
    w.flat([o(a), [c[0], 7.4, c[1]], [d[0], 7.4, d[1]]], [0, 1, 0], ROOF);
  });
  for (const [x, z, yaw] of [[48.6, -17.7, Math.PI], [50.2, -17.7, Math.PI], [54.4, -17.7, Math.PI], [56, -17.7, Math.PI], [59.2, -13, Math.PI / 2], [59.2, -8, Math.PI / 2], [59.2, -3, Math.PI / 2], [59.2, 3, Math.PI / 2], [59.2, 8, Math.PI / 2], [59.2, 13, Math.PI / 2]] as const) {
    w.window(x, 0.9, z, yaw, SLIM, GRANITE, 1, 0.98);
    w.hood(x, 3, z, yaw, 0.46, 0.7, 0.1, PALE);
  }
  // Lower wing and chapel on the south side, against the neighbour.
  const wing: Outline = [[34, 9], [46, 9], [46, 17.5], [34, 17.5]];
  w.round(wing, -1, LOW, GRANITE);
  w.lid(wing, LOW, ROOF);
  const chapel: Outline = [[7, 9], [23.4, 9], [23.4, 16.9], [7, 16.9]];
  w.round(chapel, -1, LOW, GRANITE);
  w.round(chapel, LOW, 13.9, MARBLE);
  w.lid(chapel, 13.9, ROOF);
  w.ledge(chapel, 13.9, 0.36, 0.3, TRIM);
  for (const x of [11, 15, 19]) {
    w.window(x, 1.4, 16.9, 0, AISLE, GRANITE, 0.9);
    w.window(x, 10.3, 16.9, 0, UPPER, MARBLE);
  }
}

/** Eight-sided white drum with small gables, ribbed copper dome, lantern and cross. */
function dome(w: Mason): void {
  const { m } = w;
  const base = 18.6;
  const top = 26.6;
  const r = 6.75;
  const flat = r * Math.cos(Math.PI / 8);
  const o = ngon(CROSS, 0, r);
  m.loft(ngon(CROSS, 0, r + 0.35), ngon(CROSS, 0, r + 0.35), base - 1.6, base + 3.2, WHITE);
  m.loft(o, o, base + 3.2, top, WHITE);
  w.ledge(o, base + 3.25, 0.24, 0.45, WHITE);
  const side = 2 * r * Math.sin(Math.PI / 8);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const at = (out: number, h: number): [number, number, number] => [CROSS + Math.sin(a) * out, h, Math.cos(a) * out];
    // Gable over each side, running back into the dome.
    const s = new THREE.Shape([[-side / 2, top - 0.2], [side / 2, top - 0.2], [side / 2, top + 0.1], [0, top + 2.9], [-side / 2, top + 0.1]].map(([p, q]) => new THREE.Vector2(p, q)));
    m.add(new THREE.ExtrudeGeometry(s, { depth: 2.2, bevelEnabled: false }).translate(0, 0, -2.2), at(flat, 0), [0, a, 0], WHITE);
    for (const q of [-1, 1]) m.add(new THREE.BoxGeometry(3.95, 0.24, 0.46).rotateZ(-q * Math.atan2(2.8, side / 2)).translate((q * side) / 4, top + 1.58, 0.02), at(flat, 0), [0, a, 0], WHITE);
    const [x, , z] = at(flat, 0);
    w.window(x, base + 3.7, z, a, DRUM, MARBLE, 1.4, 1.5);
    w.hood(x, base + 7.36, z, a, 0.8, 1.1, 0.18, WHITE);
    // Corner strips.
    const c = a + Math.PI / 8;
    m.box([CROSS + Math.sin(c) * (r - 0.05), (base + 3.2 + top + 0.5) / 2, Math.cos(c) * (r - 0.05)], [0.5, top - base - 2.7, 0.5], WHITE, [0, c, 0]);
  }
  const line = Array.from({ length: 13 }, (_, i): P2 => { const a = (i / 12) * 1.27; return [Math.cos(a) * 6.12, Math.sin(a) * 7]; });
  const spin = (p: readonly P2[], y: number, style: PartStyle, sides: number): void => void m.add(new THREE.LatheGeometry(p.map(([q, h]) => new THREE.Vector2(q, h)), sides), [CROSS, y, 0], [0, Math.PI / 8, 0], style);
  spin(line, top, BRONZE, 32);
  for (let i = 1; i < 12; i++) {
    // Seams across, darker where water has run.
    const [q, h] = [(line[i]![0] + line[i - 1]![0]) / 2, (line[i]![1] + line[i - 1]![1]) / 2];
    for (const [k, style] of [[0, STREAK], [0.5, i % 3 ? STREAK : BRONZE]] as const) {
      const [a, b] = [line[i]!, line[Math.min(12, i + 1)]!];
      const [rr, hh] = k ? [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k] : [q, h];
      m.add(new THREE.TorusGeometry(rr + 0.02, 0.055, 5, 40).rotateX(Math.PI / 2), [CROSS, top + hh, 0], [0, 0, 0], style);
    }
  }
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    m.tube(line.filter((_, k) => k % 2 === 0).map(([q, h]) => [CROSS + Math.sin(a) * (q + 0.05), top + h, Math.cos(a) * (q + 0.05)]), 0.13, STREAK, 6);
  }
  const neck = top + line[12]![1] - 0.15;
  spin([[2.3, 0], [2.3, 0.2], [1.75, 0.35], [1.7, 1.2], [2.1, 1.35], [2.15, 1.6], [1.75, 1.75]], neck, LEAD, 24);
  for (let i = 0; i < 16; i++) m.box([CROSS + Math.sin((i / 16) * Math.PI * 2) * 1.74, neck + 0.78, Math.cos((i / 16) * Math.PI * 2) * 1.74], [0.26, 0.8, 0.1], IRON, [0, (i / 16) * Math.PI * 2, 0], 0);
  const cap: P2[] = [[1.75, 0], [1.98, 0.5], [2.02, 1.1], [1.88, 1.9], [1.5, 2.75], [0.95, 3.5], [0.4, 4.05], [0.16, 4.5]];
  spin(cap, neck + 1.7, BRONZE, 24);
  for (let i = 0; i < 12; i++) m.tube(cap.map(([q, h]) => [CROSS + Math.sin((i / 6) * Math.PI) * (q + 0.02), neck + 1.7 + h, Math.cos((i / 6) * Math.PI) * (q + 0.02)]), 0.06, LEAD, 5);
  m.add(new THREE.SphereGeometry(0.24, 10, 8), [CROSS, neck + 6.25, 0], [0, 0, 0], LEAD);
  w.cross(CROSS, neck + 6.3, 0, 1.7, LEAD);
}

/** Lays the walls with `b`, which puts them on the map with `to`, and gives back the model for everything else. */
export function sacredHeart(b: ShellBuilder | null, to: (p: V3) => V3): ModelBuilder {
  const w = new Mason(b, to);
  b?.begin(to([25, 0, 0]), 'sacred-heart', GLASS);
  front(w);
  nave(w);
  transept(w);
  turret(w, 2.7, -10, 2.85, LOW, 15.6, [4, 5, 6, 7, 3]);
  turret(w, 2.7, 10, 2.85, LOW, 15.6, [6, 7, 0, 5]);
  turret(w, 7.2, 14.6, 2.4, LOW, 16.4, [6, 7, 0]);
  east(w);
  dome(w);
  return w.m;
}
