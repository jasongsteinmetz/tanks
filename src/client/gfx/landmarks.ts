// What makes a landmark more than its walls. Models stand with their feet at the ground, x and z in
// the axes that `src/shared/landmarks.ts` describes.

import * as THREE from 'three/webgpu';
import { ModelBuilder, type PartStyle } from './geo.ts';
import type { ShellBuilder } from '../templates/shell.ts';
import { sacredHeart } from './church.ts';
import type { Template } from './pieces.ts';

const SILVER: PartStyle = { color: 0xaab2b8, rough: 0.34, metal: 0.85 };
const GILT: PartStyle = { color: 0xb08a4a, rough: 0.35, metal: 0.9 };
const BRICK: PartStyle = { color: 0x95614e, rough: 0.92, metal: 0 };
const WHITE: PartStyle = { color: 0xd6ccb6, rough: 0.7, metal: 0 };
const DARK: PartStyle = { color: 0x14161a, rough: 0.3, metal: 0.1 };
const RED: PartStyle = { color: 0x5c2f27, rough: 0.8, metal: 0.05 };

type P2 = readonly [number, number];

/** Something turned on a lathe: radius and height from bottom to top. */
function turned(m: ModelBuilder, x: number, y: number, z: number, line: readonly P2[], style: PartStyle, scale = 1, sides = 24): void {
  m.add(new THREE.LatheGeometry(line.map(([r, h]) => new THREE.Vector2(r * scale, h * scale)), sides), [x, y, z], [0, 0, 0], style);
}

/** Crescent moon on a stem, tips up. */
function moon(m: ModelBuilder, x: number, y: number, z: number, size: number): void {
  const s = new THREE.Shape();
  s.absarc(0, 0, size, Math.PI * 0.72, Math.PI * 2.28, false);
  s.absarc(0, size * 0.34, size * 0.78, Math.PI * 2.16, Math.PI * 0.84, true);
  const g = new THREE.ExtrudeGeometry(s, { depth: size * 0.24, bevelEnabled: false, curveSegments: 10 });
  g.translate(0, 0, -size * 0.12);
  m.add(g, [x, y + size, z], [0, Math.PI / 2, 0], GILT);
}

const ONION: readonly P2[] = [[1.42, 0], [1.75, 0.14], [2.1, 0.55], [2.16, 0.95], [1.95, 1.5], [1.45, 2.15], [0.9, 2.75], [0.5, 3.35], [0.3, 4], [0.2, 4.4]];

/** Ribs down a dome or a bell. */
function ribs(m: ModelBuilder, x: number, y: number, z: number, line: readonly P2[], n: number, wide: number, scale = 1): void {
  for (let i = 0; i < n; i++) for (let k = 1; k < line.length; k++) {
    const [[r0, h0], [r1, h1]] = [line[k - 1]!, line[k]!];
    const len = Math.hypot(r1 - r0, h1 - h0) * scale;
    const a = (i / n) * Math.PI * 2;
    const g = new THREE.BoxGeometry(wide, len * 1.04, wide);
    g.rotateZ(Math.atan2(r0 - r1, h1 - h0));
    g.translate(((r0 + r1) / 2) * scale, ((h0 + h1) / 2) * scale, 0);
    m.add(g, [x, y, z], [0, a, 0], SILVER);
  }
}

/** Dome like an onion, with a tall point and a moon. */
function onion(m: ModelBuilder, x: number, y: number, z: number, scale: number, point: number): void {
  turned(m, x, y, z, ONION, SILVER, scale);
  ribs(m, x, y, z, ONION.slice(0, 7), 16, 0.07, scale);
  const top = y + 4.3 * scale;
  m.cyl([x, top + point / 2, z], 0.17 * Math.sqrt(scale), 0.08, point, 'y', SILVER, 8);
  m.add(new THREE.SphereGeometry(0.3 * Math.sqrt(scale), 10, 8), [x, top + point * 0.32, z], [0, 0, 0], SILVER);
  m.add(new THREE.SphereGeometry(0.2 * Math.sqrt(scale), 10, 8), [x, top + point * 0.86, z], [0, 0, 0], SILVER);
  moon(m, x, top + point, z, 0.55 * Math.sqrt(scale));
}

/** Brick drum, silver bell with round windows, open lantern, onion. `y` is where the drum begins. */
function minaret(m: ModelBuilder, x: number, y: number, z: number): void {
  const drum = 5.2;
  m.cyl([x, y + drum / 2, z], 3.55, 3.55, drum, 'y', BRICK, 20);
  for (const [h, r, tall] of [[0.35, 3.75, 0.35], [3.9, 3.7, 0.22], [4.95, 4.05, 0.5]] as const) m.cyl([x, y + h, z], r, r, tall, 'y', WHITE, 20);
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    const at = (r: number, h: number): [number, number, number] => [x + Math.sin(a) * r, y + h, z + Math.cos(a) * r];
    m.box(at(3.5, 2.1), [1.35, 2.5, 0.34], WHITE, [0, a, 0]);
    m.box(at(3.56, 1.9), [0.86, 1.9, 0.34], DARK, [0, a, 0], 0);
    m.add(new THREE.CylinderGeometry(0.56, 0.56, 0.36, 14).rotateX(Math.PI / 2), at(3.56, 2.85), [0, a, 0], DARK);
  }
  const base = y + drum;
  const bell: readonly P2[] = [[3.9, 0], [4.45, 0.12], [4.55, 0.7], [4.3, 1.5], [3.75, 2.7], [3.1, 4.1], [2.45, 5.6], [2, 6.7], [1.8, 7.3]];
  turned(m, x, base, z, bell, SILVER);
  ribs(m, x, base, z, bell.slice(1), 20, 0.09);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2 + Math.PI / 4;
    const at = (r: number, h: number): [number, number, number] => [x + Math.sin(a) * r, base + h, z + Math.cos(a) * r];
    m.add(new THREE.BoxGeometry(1.35, 1.35, 1.5), at(3.55, 2.5), [0, a, Math.PI / 4], SILVER);
    m.add(new THREE.CylinderGeometry(0.42, 0.42, 0.1, 14).rotateX(Math.PI / 2), at(4.32, 2.5), [0, a, 0], DARK);
  }
  const lantern = base + 7.3;
  m.cyl([x, lantern + 0.12, z], 2.1, 2.1, 0.26, 'y', SILVER, 20);
  m.cyl([x, lantern + 1.2, z], 0.55, 0.55, 2.1, 'y', DARK, 10);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    m.cyl([x + Math.sin(a) * 1.5, lantern + 1.2, z + Math.cos(a) * 1.5], 0.15, 0.15, 2.1, 'y', SILVER, 7);
    m.box([x + Math.sin(a) * 1.5, lantern + 2.1, z + Math.cos(a) * 1.5], [0.8, 0.4, 0.2], SILVER, [0, a, 0]);
  }
  m.cyl([x, lantern + 2.35, z], 1.75, 1.75, 0.24, 'y', SILVER, 20);
  onion(m, x, lantern + 2.45, z, 0.98, 3.6);
}

function cupola(m: ModelBuilder, x: number, y: number, z: number): void {
  m.box([x, y + 0.9, z], [3.4, 1.8, 3.4], BRICK);
  m.box([x, y + 1.9, z], [3.9, 0.3, 3.9], WHITE);
  const base: readonly P2[] = [[2, 0], [2.3, 0.1], [2, 0.9], [1.35, 1.8], [1, 2.3]];
  turned(m, x, y + 2, z, base, SILVER);
  m.cyl([x, y + 4.7, z], 0.75, 0.75, 0.9, 'y', DARK, 10);
  onion(m, x, y + 5, z, 0.55, 2.6);
}

/** Round dome on a low ring, with the same point as the minarets. */
function dome(m: ModelBuilder, x: number, y: number, z: number, r: number): void {
  m.cyl([x, y + 0.6, z], r * 1.04, r * 1.04, 1.2, 'y', WHITE, 28);
  const line = Array.from({ length: 9 }, (_, i): P2 => { const a = (i / 8) * 1.42; return [Math.cos(a) * r, 1.2 + Math.sin(a) * r * 0.72]; });
  turned(m, x, y, z, line, SILVER, 1, 32);
  ribs(m, x, y, z, line, 24, 0.12);
  const top = y + 1.2 + Math.sin(1.42) * r * 0.72;
  m.cyl([x, top + 0.7, z], r * 0.16, r * 0.14, 1.6, 'y', SILVER, 14);
  onion(m, x, top + 1.4, z, Math.min(1, r * 0.075), 2.8);
}

/** Screen with a horseshoe cut out of it, `w` wide, between two columns. It hangs from `y1`. */
function arch(m: ModelBuilder, x: number, z: number, w: number, y0: number, y1: number): void {
  const r = w * 0.42;
  const half = w * 0.33;
  const mid = y1 - 0.38 - r;
  const low = mid - Math.sqrt(r * r - half * half);
  const s = new THREE.Shape([[-w / 2, low], [-half, low]].map(([a, b]) => new THREE.Vector2(a!, b!)));
  s.absarc(0, mid, r, Math.PI + Math.acos(half / r), -Math.acos(half / r), true);
  for (const [a, b] of [[half, low], [w / 2, low], [w / 2, y1], [-w / 2, y1]] as const) s.lineTo(a, b);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.14, bevelEnabled: false, curveSegments: 14 });
  g.translate(0, 0, -0.07);
  m.add(g, [x, 0, z], [0, Math.PI / 2, 0], WHITE);
  // Handrail on thin bars.
  m.box([x, y0 + 0.95, z], [0.12, 0.1, w - 0.2], WHITE);
  const n = Math.floor(w / 0.32);
  for (let i = 1; i < n; i++) m.box([x, y0 + 0.48, z - w / 2 + (w * i) / n], [0.05, 0.9, 0.05], WHITE, undefined, 0);
}

/** Porch along a wall that faces the river, on the deck from z0 to z1. */
function porch(m: ModelBuilder, wall: number, out: number, z0: number, z1: number, y: number): void {
  const n = Math.max(2, Math.round((z1 - z0) / 3));
  const w = (z1 - z0) / n;
  const front = out - 0.3;
  const top = 5.6;
  for (let i = 0; i <= n; i++) {
    const z = z0 + w * i;
    m.cyl([front, y + 0.25, z], 0.24, 0.24, 0.5, 'y', WHITE, 10);
    m.cyl([front, (y + top) / 2, z], 0.13, 0.11, top - y, 'y', WHITE, 10);
    if (i < n) arch(m, front, z + w / 2, w, y, top);
  }
  m.box([(wall + out) / 2, top + 0.14, (z0 + z1) / 2], [out - wall + 0.5, 0.28, z1 - z0 + 0.6], WHITE);
  // Sloping roof with a row of small teeth under its edge.
  const deep = out - wall + 0.5;
  m.add(new THREE.BoxGeometry(Math.hypot(deep, 0.9), 0.14, z1 - z0 + 0.6), [(wall + out) / 2, top + 0.72, (z0 + z1) / 2], [0, 0, -Math.atan2(0.9, deep)], RED);
  for (let z = z0; z < z1; z += 0.6) m.box([out + 0.22, top - 0.12, z + 0.3], [0.06, 0.36, 0.26], WHITE, undefined, 0);
}

/** Raised piece of the parapet, with a small gable of steps. */
function crest(m: ModelBuilder, x: number, y: number, z: number, w: number, h: number): void {
  m.box([x, y + h / 2, z], [0.9, h, w], BRICK);
  m.box([x, y + h + 0.12, z], [1.15, 0.26, w + 0.3], WHITE);
  m.box([x, y + h + 0.75, z], [0.8, 1.1, w * 0.5], BRICK);
  m.box([x, y + h + 1.36, z], [1.05, 0.24, w * 0.5 + 0.3], WHITE);
}

function plantHall(): ModelBuilder {
  const m = new ModelBuilder(true);
  const roof = 22;
  // Six minarets: one at each corner and two in the front.
  for (const [x, z] of [[-5.2, 75.8], [21.6, 75.6], [-6.4, -75.8], [19.7, -75.8], [21.4, 24.4], [21.2, -24.4]] as const) minaret(m, x, roof - 0.3, z);
  for (const [x, z] of [[13, 62], [1, 62], [12, -62], [0, -62]] as const) cupola(m, x, roof, z);
  for (const z of [18.2, -18.2]) dome(m, -17.4, roof - 0.3, z, 6.2);
  crest(m, 23.6, roof - 0.4, 0, 13, 2.6);
  for (const [x, z, w] of [[18.8, 40.8, 6], [18.4, -41, 6], [15.4, 58.5, 4], [14.4, -58.8, 4], [21.3, 67, 5], [19.7, -66.5, 5]] as const) crest(m, x + 0.3, roof - 0.4, z, w, 1.4);
  const deck = 1.1;
  porch(m, 22.5, 26.3, -21.2, -10, deck);
  porch(m, 22.5, 26.3, 10, 21.2, deck);
  porch(m, 24.2, 28, -9.9, 9.9, deck);
  porch(m, 19.7, 23.5, 45.1, 57.3, deck);
  porch(m, 19.7, 23.5, -57.1, -44.9, deck);
  // Steps from the middle down to the lawn.
  for (let i = 0; i < 5; i++) m.box([28.2 + i * 0.38, (deck - i * 0.22) / 2, 0], [0.42, deck - i * 0.22, 5.4], WHITE);
  return m;
}

function fletcherLounge(): ModelBuilder {
  const m = new ModelBuilder(true);
  dome(m, 14, 25.4, -1, 11);
  return m;
}

/** Buildings that lay their own walls. `to` leads from the axes of the model to the map. */
type Lay = (b: ShellBuilder | null, to: (p: readonly [number, number, number]) => readonly [number, number, number]) => ModelBuilder;
const OWN: Readonly<Record<string, Lay>> = { 'sacred-heart': sacredHeart };

const MODELS: Readonly<Record<string, () => ModelBuilder>> = { 'plant-hall': plantHall, 'fletcher-lounge': fletcherLounge };

export const landmark = (key: string, ...lay: Parameters<Lay>): Template | null => {
  const own = OWN[key];
  const make = own ? () => own(...lay) : MODELS[key];
  return make ? { geometry: make().build(), loose: false } : null;
};
