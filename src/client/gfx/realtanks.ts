// The outlines of the real tanks that players drive: hull, turret and gun. Wheels and tracks are built with those of the machines.

import * as THREE from 'three/webgpu';
import { SPECS, TankClass, type TankSpec, Team } from '../../shared/config.ts';
import type { ModelBuilder, PartStyle } from './geo.ts';
import type { Look } from './tankmodel.ts';

type P2 = [number, number];
type P3 = [number, number, number];

export interface Shapes {
  hull: THREE.BufferGeometry;
  turret: THREE.BufferGeometry;
  gun: THREE.BufferGeometry;
  lamps: THREE.Vector3[];
  exhausts: THREE.Vector3[];
}

interface Kit extends Omit<Shapes, 'hull' | 'turret' | 'gun'> {
  m: ModelBuilder;
  spec: TankSpec;
  look: Look;
  /** Height at which the hull widens over the tracks. */
  deck: number;
  team: Team;
  mark: number;
}

const steel = { color: 0x55565a, rough: 0.42, metal: 0.85 };
const rubber = { color: 0x101010, rough: 0.92, metal: 0 };
const glass = { color: 0x0a1418, rough: 0.08, metal: 0.3 };
const canvas = { color: 0x3a3527, rough: 0.96, metal: 0 };
const wood = { color: 0x5a4630, rough: 0.9, metal: 0 };
const hole = { color: 0x010101, rough: 1, metal: 0 };
const rust = { color: 0x3a302a, rough: 0.75, metal: 0.7 };
const SIDES = [-1, 1] as const;

export const REAL = (cls: TankClass): boolean => cls === TankClass.Player || cls >= TankClass.Leopard;

const shade = (hex: number, k: number): number => new THREE.Color(hex).multiplyScalar(k).getHex();
/** Closes an outline seen from above. `right` runs from the front to the rear. */
const both = (right: readonly P2[]): P2[] => [...right, ...[...right].reverse().map(([x, z]): P2 => [-x, z])];

/** Bars of the digits 0 to 9: top, upper right, lower right, bottom, lower left, upper left, middle. */
const DIGITS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];
const BARS: readonly (readonly [number, number, boolean])[] = [[0, 1, false], [0.5, 0.5, true], [0.5, -0.5, true], [0, -1, false], [-0.5, -0.5, true], [-0.5, 0.5, true], [0, 0, false]];

/** Stencilled number on a plate. `right` and `up` span the plate, `h` is half the height of a digit. */
export function stencil(m: ModelBuilder, value: string, at: THREE.Vector3, right: THREE.Vector3, up: THREE.Vector3, h: number, style: PartStyle): void {
  const turn = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, right.clone().cross(up)), 'YXZ');
  [...value].forEach((d, k) => {
    const x0 = (k - (value.length - 1) / 2) * h * 1.6;
    BARS.forEach(([x, y, tall], i) => {
      if (!(DIGITS[Number(d)]! & (1 << i))) return;
      const p = at.clone().addScaledVector(right, x0 + x * h).addScaledVector(up, y * h);
      m.box([p.x, p.y, p.z], tall ? [h * 0.24, h * 0.84, 0.01] : [h * 0.8, h * 0.24, 0.01], style, [turn.x, turn.y, turn.z], 0);
    });
  });
}

// ---- parts that several tanks share ----

/** Number on a side of the turret that leans in by `lean`. */
function number(k: Kit, x: number, y: number, z: number, lean: number, h = 0.13): void {
  for (const s of SIDES) {
    const up = new THREE.Vector3(-s * Math.sin(lean), Math.cos(lean), 0);
    stencil(k.m, k.team === Team.A ? '27' : '64', new THREE.Vector3(s * x, y, z), new THREE.Vector3(0, 0, -s), up, h, { color: 0xc9c4b4, rough: 0.8, metal: 0, glow: 0.015 });
  }
}

/** Colour of the team on the turret's sides and roof. */
function badges(k: Kit, x: number, y: number, z: number, lean: number, roof: P3): void {
  for (const s of SIDES) k.m.box([s * x, y, z], [0.04, 0.2, 0.46], { color: k.mark, rough: 0.5, metal: 0, glow: 0.07 }, [0, 0, s * lean], 0.006);
  k.m.cyl(roof, 0.045, 0.04, 0.09, 'y', { color: k.mark, rough: 0.3, metal: 0, glow: 1.5 }, 12);
}

const stripe = (k: Kit, at: P3, size: P3, tilt = 0): void => void k.m.box(at, size, { color: k.mark, rough: 0.6, metal: 0, glow: 0.05 }, [tilt, 0, 0], 0.004);

function headlamps(k: Kit, x: number, y: number, z: number, r = 0.095): void {
  for (const s of SIDES) {
    k.m.cyl([s * x, y, z], r, r * 1.15, 0.13, 'z', steel);
    k.m.cyl([s * x, y, z + 0.07], r * 0.95, r * 0.95, 0.012, 'z', { color: 0xfff0d0, rough: 0.1, metal: 0, glow: 0.12 });
    for (const a of [-0.15, 0.15]) k.m.tube([[s * x + a, y - 0.12, z + 0.02], [s * x + a, y + 0.05, z + 0.15], [s * x + a, y + 0.14, z - 0.04]], 0.013, steel);
    k.lamps.push(new THREE.Vector3(s * x, y, z + 0.12));
  }
}

function tailLamps(k: Kit, x: number, y: number, z: number): void {
  // They carry the team colour, so friends are easy to recognise from behind.
  for (const s of SIDES) k.m.box([s * x, y, z], [0.16, 0.07, 0.04], { color: k.mark, rough: 0.3, metal: 0, glow: 1.1 }, undefined, 0.01);
}

/** The hull between the tracks. */
function tub(k: Kit, nose: number, tail: number, low: number, lip: number): void {
  const { hx, hz } = k.spec;
  k.m.profile([[-hz + 0.1, k.deck], [-hz + tail, low], [hz - nose, low], [hz - 0.04, lip], [hz - 0.2, k.deck + 0.05], [-hz + 0.1, k.deck + 0.05]], (hx - k.look.trackW - 0.05) * 2, 0, { color: shade(k.look.body, 0.72) });
}

/** Side skirts from `z0` at the rear to `z1`. The plates from `heavy` on are thick. */
function skirts(k: Kit, z0: number, z1: number, top: number, bottom: number, n: number, heavy = n, thick = 0.1): void {
  const len = (z1 - z0) / n;
  for (const s of SIDES) {
    for (let i = 0; i < n; i++) {
      const t = i >= heavy ? thick : 0.035;
      const z = z0 + len * (i + 0.5);
      k.m.box([s * (k.spec.hx - 0.02 + (t - 0.035) / 2), (top + bottom) / 2, z], [t, top - bottom, len - 0.025], i % 3 === 1 ? { color: shade(k.look.body, 0.9) } : {}, undefined, 0.012);
      for (const a of [-0.36, 0.36]) k.m.cyl([s * (k.spec.hx + t - 0.03), top - 0.09, z + len * a], 0.022, 0.022, 0.04, 'x', steel, 6);
    }
  }
}

function mudflaps(k: Kit, y: number): void {
  const { hx, hz } = k.spec;
  const w = k.look.trackW;
  for (const s of SIDES) {
    k.m.box([s * (hx - w / 2 - 0.02), y, -hz + 0.02], [w, 0.34, 0.025], rubber);
    k.m.box([s * (hx - w / 2 - 0.02), y + 0.06, hz - 0.08], [w, 0.22, 0.025], rubber);
  }
}

function louvres(m: ModelBuilder, at: P3, w: number, d: number, n: number): void {
  m.box(at, [w, 0.04, d], { color: 0x1a1b18, rough: 0.85, metal: 0.3 }, undefined, 0.008);
  for (let i = 0; i < n; i++) m.box([at[0], at[1] + 0.028, at[2] - d / 2 + (d * (i + 0.5)) / n], [w * 0.96, 0.02, (d / n) * 0.45], steel, undefined, 0.004);
}

/** Bars of a grille in the rear plate. */
function grille(m: ModelBuilder, at: P3, w: number, h: number, n: number): void {
  m.box(at, [w, h, 0.05], { color: 0x15130f, rough: 0.9, metal: 0.3 }, undefined, 0.01);
  for (let i = 0; i < n; i++) m.box([at[0], at[1] - h / 2 + (h * (i + 0.5)) / n, at[2] - 0.035], [w * 0.97, (h / n) * 0.42, 0.03], steel, [0.4, 0, 0], 0.004);
}

function hatch(m: ModelBuilder, at: P3, r: number, dark: PartStyle): void {
  m.cyl(at, r, r * 0.93, 0.05, 'y', dark, 20);
  m.box([at[0], at[1] + 0.04, at[2] + r * 0.3], [r * 0.6, 0.03, 0.04], steel, undefined, 0.006);
}

/** Commander's cupola with vision blocks all around. */
function cupola(k: Kit, x: number, y: number, z: number, r: number, h: number, blocks = 8): void {
  k.m.cyl([x, y + h / 2, z], r, r * 0.92, h, 'y', {}, 22);
  for (let i = 0; i < blocks; i++) {
    const a = ((i + 0.5) / blocks) * Math.PI * 2;
    k.m.box([x + Math.sin(a) * r * 0.93, y + h * 0.6, z + Math.cos(a) * r * 0.93], [r * 0.42, 0.07, 0.06], glass, [0, a, 0], 0.01);
  }
  hatch(k.m, [x, y + h + 0.02, z], r * 0.72, { color: shade(k.look.body, 0.85) });
}

function machineGun(m: ModelBuilder, x: number, y: number, z: number, big: boolean): void {
  const s = big ? 1.25 : 0.95;
  m.cyl([x, y + 0.09, z], 0.03, 0.03, 0.18, 'y', steel, 8);
  m.box([x, y + 0.22, z], [0.09 * s, 0.12 * s, 0.42 * s], { color: 0x1c1d1e, rough: 0.6, metal: 0.6 });
  m.cyl([x, y + 0.23, z + 0.55 * s], 0.02 * s, 0.017 * s, 0.72 * s, 'z', steel, 8);
  m.box([x - 0.13 * s, y + 0.19, z + 0.02], [0.13 * s, 0.16 * s, 0.24 * s], { color: 0x33382a, rough: 0.8, metal: 0.3 });
  m.box([x, y + 0.24, z - 0.27 * s], [0.13, 0.03, 0.03], steel, undefined, 0);
}

function aerial(m: ModelBuilder, x: number, y: number, z: number, h = 1.9): void {
  m.cyl([x, y + 0.06, z], 0.04, 0.03, 0.12, 'y', { color: 0x1a1b18, rough: 0.8, metal: 0.2 }, 8);
  m.cyl([x, y + 0.1 + h / 2, z], 0.011, 0.004, h, 'y', { color: 0x1a1b18, rough: 0.8, metal: 0.2 }, 5);
}

/** Smoke launchers in rows on both sides of the turret, pointing forward and out by `out`. */
function smokers(m: ModelBuilder, x: number, y: number, z: number, cols: number, rows: number, out: number, step: P3 = [0.05, 0, -0.13]): void {
  for (const s of SIDES) {
    for (let i = 0; i < cols * rows; i++) {
      const c = i % cols;
      const g = new THREE.CylinderGeometry(0.05, 0.05, 0.24, 9);
      g.rotateX(Math.PI / 2 - 0.4);
      m.add(g, [s * (x + step[0] * c), y + Math.floor(i / cols) * 0.13 + step[1] * c, z + step[2] * c], [0, s * (out + c * 0.12), 0], { color: 0x24271f, rough: 0.8, metal: 0.25 });
    }
  }
}

/** Open basket of tubes at the back of the turret, filled with the crew's things. */
function basket(k: Kit, w: number, y: number, z: number, d: number, h: number): void {
  const { m } = k;
  for (const [n, yy] of [[0, y], [1, y + h / 2], [2, y + h]] as const) {
    m.tube([[-w, yy, z], [-w, yy, z - d * 0.96], [-w * 0.96, yy, z - d], [w * 0.96, yy, z - d], [w, yy, z - d * 0.96], [w, yy, z]], n === 1 ? 0.012 : 0.018, steel, 5);
  }
  for (const x of [-1, -0.5, 0, 0.5, 1]) m.cyl([x * w, y + h / 2, z - d], 0.013, 0.013, h, 'y', steel, 5);
  m.box([0, y, z - d / 2], [w * 1.96, 0.02, d * 0.96], { color: 0x1d1f1a, rough: 0.85, metal: 0.4 }, undefined, 0);
  m.cyl([-w * 0.42, y + h * 0.42, z - d / 2], h * 0.4, h * 0.37, w * 0.95, 'x', canvas, 10);
  m.box([w * 0.3, y + h * 0.4, z - d / 2], [w * 0.42, h * 0.74, d * 0.7], { color: 0x33382a, rough: 0.8, metal: 0.2 }, [0, 0.05, 0], 0.03);
  m.box([w * 0.76, y + h * 0.36, z - d / 2], [w * 0.36, h * 0.64, d * 0.66], { color: 0x43402f, rough: 0.9, metal: 0 }, [0, -0.06, 0], 0.04);
}

/** Barrel from `from` to the muzzle with the sleeve against heat and the thick part that clears the smoke. */
function barrel(k: Kit, from: number, bore: number, clear: number, clearLen: number, clearR: number): void {
  const { m, spec: { gunLen } } = k;
  const len = gunLen - from;
  const dark = { color: k.look.dark, rough: 0.8, metal: 0.25 };
  const plain = { color: shade(k.look.body, 0.92), rough: 0.6, metal: 0.35 };
  m.cyl([0, 0, from + len / 2], bore * 1.6, bore * 1.22, len, 'z', plain, 20);
  for (const f of [0.1, 0.3, 0.72, 0.88]) m.cyl([0, 0, from + len * f], bore * (1.72 - f * 0.34), bore * (1.72 - f * 0.34), 0.045, 'z', dark, 18);
  if (clearLen) {
    const z = from + len * clear;
    m.cyl([0, 0, z], clearR, clearR, clearLen, 'z', plain, 20);
    m.cyl([0, 0, z - clearLen / 2 - 0.05], bore * 1.55, clearR, 0.1, 'z', plain, 20);
    m.cyl([0, 0, z + clearLen / 2 + 0.05], clearR, bore * 1.45, 0.1, 'z', plain, 20);
  }
  muzzle(k, bore);
}

function muzzle(k: Kit, bore: number): void {
  k.m.cyl([0, 0, k.spec.gunLen - 0.08], bore * 1.36, bore * 1.36, 0.16, 'z', steel, 18);
  k.m.cyl([0, 0, k.spec.gunLen + 0.001], bore * 0.92, bore * 0.92, 0.012, 'z', hole, 16);
}

/** Five-pointed star that lies on the xy plane. */
function star(r: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(Array.from({ length: 10 }, (_, i) => {
    const a = (i / 10) * Math.PI * 2;
    const l = i % 2 ? r * 0.382 : r;
    return new THREE.Vector2(Math.sin(a) * l, Math.cos(a) * l);
  }));
  return new THREE.ExtrudeGeometry(shape, { depth: 0.006, bevelEnabled: false });
}

/** Explosive bricks in rows. */
function bricks(m: ModelBuilder, at: (u: number, v: number) => { p: P3; r: P3 }, cols: number, rows: number, size: P3, color: number): void {
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const { p, r: turn } = at(cols > 1 ? c / (cols - 1) : 0.5, rows > 1 ? r / (rows - 1) : 0.5);
    m.box(p, size, { color: shade(color, 0.9 + ((c * 7 + r * 3) % 4) * 0.045) }, turn, 0.018);
  }
}

// ---- the tanks ----

interface Draw {
  hull: (k: Kit) => void;
  turret: (k: Kit) => void;
  gun: (k: Kit) => void;
}

const abrams: Draw = {
  hull(k) {
    const { m, deck, look, spec: { hx, hz } } = k;
    const dark = { color: look.dark, rough: 0.8, metal: 0.25 };
    tub(k, 0.85, 0.5, 0.43, 0.92);
    // A long, nearly flat front plate, a low middle and a raised engine deck.
    const front = 1.14;
    m.profile([[-hz, deck - 0.02], [-hz + 0.03, 1.42], [-1.55, 1.45], [-1.42, 1.38], [front, 1.38], [hz - 0.12, 1.07], [hz, 0.96], [hz - 0.1, 0.9], [hz - 0.5, deck - 0.02]], hx * 2 - 0.06);
    const slope = Math.atan2(0.31, hz - 0.12 - front);
    const on = (x: number, z: number, lift = 0.02): P3 => [x, 1.38 - (z - front) * Math.tan(slope) + lift, z];
    skirts(k, -hz + 0.75, hz - 0.28, 1.12, 0.6, 7, 3, 0.09);
    mudflaps(k, 0.82);
    headlamps(k, hx * 0.68, on(0, hz * 0.86)[1] + 0.13, hz * 0.86);
    // Driver in the middle, tow cable and lifting eyes.
    hatch(m, on(0, front + 0.42, 0.03), 0.3, { color: shade(look.body, 0.86) });
    for (const a of [-0.24, 0, 0.24]) m.box(on(a, front + 0.78 - Math.abs(a) * 0.25, 0.05), [0.19, 0.08, 0.09], glass, [0, a * 1.4, 0], 0.012);
    m.box(on(0, 2.55, 0.05), [hx * 1.7, 0.09, 0.03], dark, [-0.5, 0, 0]);
    for (const s of SIDES) {
      m.add(new THREE.TorusGeometry(0.075, 0.026, 6, 12), [s * hx * 0.4, 0.84, hz - 0.03], [0, 0, 0], steel);
      m.add(new THREE.TorusGeometry(0.06, 0.017, 5, 10, Math.PI), on(s * hx * 0.74, 2.1, 0), [0, 0, 0], steel);
      m.box([s * hx * 0.72, 1.4, 0.5], [0.5, 0.03, 0.72], { color: shade(look.body, 0.86) }, undefined, 0.01);
      for (const z of [-2.1, -3]) m.cyl([s * hx * 0.84, 1.46, z], 0.1, 0.09, 0.04, 'y', dark, 12);
    }
    m.tube([on(-1.25, 1.6, 0.04), on(-1.3, 2.2, 0.04), on(-0.8, 2.75, 0.04), on(0, 2.86, 0.04), on(0.8, 2.75, 0.04), on(1.3, 2.2, 0.04), on(1.25, 1.6, 0.04)], 0.024, steel);
    // Turbine: covers on the deck and the wide grille of its exhaust in the rear plate.
    louvres(m, [0, 1.45, -2.05], hx * 1.1, 0.6, 7);
    for (const s of SIDES) louvres(m, [s * hx * 0.42, 1.45, -3.05], hx * 0.68, 0.95, 9);
    grille(m, [0, 1.17, -hz - 0.01], 1.35, 0.4, 6);
    for (const s of SIDES) {
      grille(m, [s * 1.15, 1.17, -hz - 0.01], 0.82, 0.4, 6);
      k.exhausts.push(new THREE.Vector3(s * 0.4, 1.15, -hz - 0.2));
    }
    m.box([-0.95, 0.78, -hz + 0.02], [0.3, 0.26, 0.1], dark);
    tailLamps(k, hx * 0.88, 1.36, -hz - 0.03);
    stripe(k, [0, 1.462, -1.72], [hx * 1.5, 0.02, 0.14]);
    stripe(k, on(-hx * 0.62, 2.15, 0.012), [0.16, 0.02, 1.3], slope);
  },
  turret(k) {
    const { m, look, spec: { hullH } } = k;
    const dark = { color: look.dark, rough: 0.8, metal: 0.25 };
    const y0 = hullH - 0.01;
    const roof = 2.23;
    m.cyl([0, hullH - 0.03, 0], 1.25, 1.25, 0.08, 'y', dark, 28);
    // Flat slabs: two long cheeks beside the gun, straight sides and a deep bustle.
    m.loft(both([[0.36, 2.12], [1.62, 1.1], [1.62, -1.5], [1.42, -2.3]]), both([[0.36, 1.82], [1.34, 0.98], [1.36, -1.5], [1.22, -2.26]]), y0, roof);
    // Seams of the armour boxes in the cheeks.
    for (const s of SIDES) {
      m.box([s * 1.5, (y0 + roof) / 2, 0.86], [0.02, 0.74, 0.03], dark, [0, 0, s * 0.33], 0);
      // Stowage boxes and rails along the sides.
      m.box([s * 1.56, y0 + 0.3, -0.72], [0.22, 0.42, 1.15], { color: shade(look.body, 0.93) }, [0, 0, s * 0.33]);
      m.box([s * 1.58, y0 + 0.3, -0.72], [0.235, 0.03, 1.12], dark, [0, 0, s * 0.33], 0);
      m.tube([[s * 1.5, y0 + 0.62, -1.38], [s * 1.62, y0 + 0.62, -1.42], [s * 1.6, y0 + 0.62, -2.2], [s * 1.36, y0 + 0.62, -2.28]], 0.016, steel);
    }
    basket(k, 1.32, y0 + 0.16, -2.28, 0.46, 0.5);
    // Panels over the shells, which blow off instead of the turret.
    for (const x of [-0.62, 0, 0.62]) m.box([x, roof + 0.012, -1.68], [0.56, 0.025, 0.95], { color: shade(look.body, 0.88) }, undefined, 0.01);
    // Gunner's sight in its box, the commander and the loader.
    m.box([0.56, roof + 0.13, 0.62], [0.42, 0.28, 0.62]);
    for (const s of [-0.1, 0.1]) m.box([0.56 + s, roof + 0.14, 0.935], [0.15, 0.17, 0.012], glass, undefined, 0.004);
    cupola(k, 0.58, roof, -0.42, 0.42, 0.17);
    machineGun(m, 0.6, roof + 0.19, 0.02, true);
    hatch(m, [-0.6, roof + 0.025, -0.36], 0.36, { color: shade(look.body, 0.86) });
    m.add(new THREE.TorusGeometry(0.42, 0.018, 5, 22), [-0.6, roof + 0.05, -0.36], [Math.PI / 2, 0, 0], steel);
    machineGun(m, -0.62, roof + 0.05, 0.12, false);
    // Wind sensor on its mast, aerials and six smoke tubes a side.
    m.cyl([0, roof + 0.32, -1.02], 0.022, 0.016, 0.62, 'y', steel, 8);
    m.cyl([0, roof + 0.66, -1.02], 0.05, 0.05, 0.08, 'y', dark, 10);
    for (const s of SIDES) aerial(m, s * 1.02, roof, -2.02);
    smokers(m, 1.36, y0 + 0.36, 1.34, 3, 2, 0.6, [0.075, 0, -0.075]);
    badges(k, 1.44, y0 + 0.56, 0.35, 0.33, [0.02, roof + 0.05, -0.62]);
    number(k, 1.465, y0 + 0.42, -1.84, 0.3, 0.13);
  },
  gun(k) {
    const { m } = k;
    m.box([0, 0.02, 1.86], [0.7, 0.58, 0.52], {}, undefined, 0.07);
    m.cyl([0, 0, 2.22], 0.24, 0.17, 0.34, 'z', { color: k.look.dark, rough: 0.9, metal: 0.1 }, 18);
    m.cyl([0.24, 0.06, 2.18], 0.03, 0.028, 0.3, 'z', steel, 10);
    barrel(k, 2.3, 0.082, 0.4, 0.62, 0.17);
    m.box([0, 0.14, k.spec.gunLen - 0.1], [0.07, 0.06, 0.12], steel);
  },
};

const leopard: Draw = {
  hull(k) {
    const { m, deck, look, spec: { hx, hz } } = k;
    const dark = { color: look.dark, rough: 0.8, metal: 0.25 };
    tub(k, 0.95, 0.45, 0.45, 0.88);
    const front = 1.5;
    m.profile([[-hz, deck - 0.05], [-hz + 0.02, 1.45], [-0.9, 1.49], [front, 1.45], [hz - 0.08, 0.98], [hz, 0.88], [hz - 0.55, deck - 0.06]], hx * 2 - 0.08);
    const slope = Math.atan2(0.47, hz - 0.08 - front);
    const on = (x: number, z: number, lift = 0.02): P3 => [x, 1.45 - (z - front) * Math.tan(slope) + lift, z];
    // Thick blocks over the first third, thin sheets with a stepped edge behind them.
    skirts(k, -hz + 0.35, 1.3, 1.24, 0.72, 6);
    for (const s of SIDES) {
      for (let i = 0; i < 3; i++) m.box([s * (hx + 0.01), 0.99, 1.62 + i * 0.66], [0.16, 0.6, 0.63], { color: shade(look.body, 0.95) }, undefined, 0.03);
      for (let i = 0; i < 6; i++) m.box([s * (hx - 0.03), 0.68, -hz + 0.62 + i * 0.8], [0.02, 0.12, 0.4], rubber, undefined, 0.004);
    }
    mudflaps(k, 0.8);
    headlamps(k, hx * 0.66, on(0, hz * 0.87)[1] + 0.12, hz * 0.87);
    // Driver on the right, spare links and tools on the front plate.
    hatch(m, [0.62, 1.49, 1.22], 0.28, { color: shade(look.body, 0.86) });
    for (const a of [-0.2, 0, 0.2]) m.box([0.62 + a, 1.51, 1.56 - Math.abs(a) * 0.3], [0.16, 0.08, 0.08], glass, [0, a * 1.4, 0], 0.012);
    for (let i = 0; i < 5; i++) m.box(on(-0.98 + i * 0.32, 2.62, 0.03), [0.28, 0.06, 0.17], rust, [slope, 0, 0]);
    for (const s of SIDES) {
      m.add(new THREE.TorusGeometry(0.08, 0.028, 6, 12), [s * hx * 0.42, 0.82, hz - 0.04], [0, 0, 0], steel);
      m.tube([[s * 1.5, 1.5, 1.2], [s * 1.56, 1.5, 0], [s * 1.52, 1.5, -1.2], [s * 1.3, 1.5, -2.2]], 0.024, steel);
      // Two round fans in the engine deck, which only this tank has.
      m.cyl([s * 0.82, 1.49, -2.85], 0.62, 0.62, 0.05, 'y', dark, 28);
      for (const r of [0.56, 0.42, 0.28, 0.14]) m.add(new THREE.TorusGeometry(r, 0.016, 4, 26), [s * 0.82, 1.52, -2.85], [Math.PI / 2, 0, 0], steel);
      for (let i = 0; i < 4; i++) m.box([s * 0.82, 1.52, -2.85], [1.16, 0.018, 0.03], steel, [0, (i * Math.PI) / 4, 0], 0);
      // Exhausts sit in long slats at the corners of the rear plate.
      grille(m, [s * 1.18, 1.2, -hz - 0.01], 0.95, 0.34, 5);
      k.exhausts.push(new THREE.Vector3(s * 1.18, 1.2, -hz - 0.2));
      m.box([s * 0.45, 0.76, -hz + 0.02], [0.26, 0.24, 0.12], dark);
    }
    m.box([0, 1.2, -hz - 0.03], [1.1, 0.34, 0.07], { color: shade(look.body, 0.9) });
    louvres(m, [0, 1.49, -1.75], hx * 1.3, 0.5, 6);
    tailLamps(k, hx * 0.9, 1.4, -hz - 0.02);
    stripe(k, [0, 1.505, -1.38], [hx * 1.5, 0.02, 0.14]);
    stripe(k, on(-hx * 0.72, 2.1, 0.012), [0.16, 0.02, 0.9], slope);
  },
  turret(k) {
    const { m, look, spec: { hullH } } = k;
    const dark = { color: look.dark, rough: 0.8, metal: 0.25 };
    const body = { color: shade(look.body, 0.94) };
    const y0 = hullH + 0.02;
    const roof = 2.32;
    m.cyl([0, hullH, 0], 1.25, 1.25, 0.08, 'y', dark, 28);
    // The box of the turret itself.
    m.loft(both([[0.4, 1.35], [1.36, 1.1], [1.4, -1.4], [1.28, -2.25]]), both([[0.4, 1.28], [1.27, 1.05], [1.3, -1.4], [1.18, -2.22]]), y0, roof, body);
    // Arrow-shaped armour in front of it, sharpest at half its height.
    const mid = y0 + 0.42;
    const base = both([[0.36, 1.42], [1.38, 1.0], [1.4, 0.1]]);
    const edge = both([[0.36, 2.42], [1.6, 1.32], [1.62, 0.02]]);
    m.loft(base, edge, y0 + 0.06, mid);
    m.loft(edge, both([[0.36, 1.32], [1.28, 0.92], [1.3, 0.06]]), mid, roof + 0.02);
    for (const s of SIDES) {
      m.box([s * 1.4, y0 + 0.42, -0.72], [0.1, 0.62, 1.3], {}, [0, 0, s * 0.12]);
      m.box([s * 1.35, y0 + 0.42, -1.86], [0.16, 0.54, 0.76], body, [0, s * 0.1, 0]);
    }
    basket(k, 1.16, y0 + 0.2, -2.24, 0.36, 0.42);
    // Gunner's sight, the tall one of the commander, hatches and the gun on the ring.
    m.box([0.62, roof + 0.13, 0.55], [0.44, 0.26, 0.56]);
    m.box([0.62, roof + 0.14, 0.835], [0.3, 0.15, 0.012], glass, undefined, 0.004);
    m.cyl([0.56, roof + 0.1, -0.72], 0.17, 0.17, 0.2, 'y', {}, 18);
    m.box([0.56, roof + 0.33, -0.72], [0.28, 0.3, 0.3]);
    m.box([0.56, roof + 0.34, -0.565], [0.19, 0.18, 0.012], glass, undefined, 0.004);
    cupola(k, 0.58, roof, -0.16, 0.34, 0.12, 6);
    hatch(m, [-0.56, roof + 0.025, -0.3], 0.34, { color: shade(look.body, 0.84) });
    m.add(new THREE.TorusGeometry(0.4, 0.018, 5, 22), [-0.56, roof + 0.06, -0.3], [Math.PI / 2, 0, 0], steel);
    machineGun(m, -0.58, roof + 0.06, 0.16, false);
    for (const x of [-0.5, 0.5]) m.box([x, roof + 0.012, -1.7], [0.8, 0.025, 0.8], { color: shade(look.body, 0.86) }, undefined, 0.01);
    for (const s of SIDES) aerial(m, s * 1, roof, -2.02);
    smokers(m, 1.5, y0 + 0.36, -0.36, 4, 2, 0.75, [0, 0, -0.15]);
    badges(k, 1.45, y0 + 0.62, -1.02, 0.12, [0, roof + 0.05, -1.1]);
    number(k, 1.45, y0 + 0.42, -1.78, 0, 0.12);
  },
  gun(k) {
    const { m } = k;
    m.box([0, 0.01, 1.5], [0.66, 0.54, 0.72], {}, undefined, 0.08);
    m.cyl([0, 0, 1.98], 0.24, 0.17, 0.36, 'z', { color: k.look.dark, rough: 0.9, metal: 0.1 }, 18);
    m.cyl([-0.22, 0.04, 1.96], 0.03, 0.028, 0.3, 'z', steel, 10);
    barrel(k, 2.1, 0.082, 0.42, 0.7, 0.165);
  },
};

const t72: Draw = {
  hull(k) {
    const { m, deck, look, spec: { hx, hz } } = k;
    const dark = { color: look.dark, rough: 0.8, metal: 0.25 };
    tub(k, 0.75, 0.5, 0.45, 0.78);
    const front = 1.62;
    const w = (hx - look.trackW - 0.04) * 2;
    m.profile([[-hz + 0.06, deck - 0.2], [-hz + 0.02, 1.14], [-2.2, 1.24], [front, 1.24], [hz - 0.04, 0.76], [hz - 0.4, 0.6]], w + 0.3);
    // Boxes for fuel and tools over the tracks.
    for (const s of SIDES) m.profile([[-hz, deck - 0.02], [-hz + 0.02, 1.12], [-hz + 0.5, 1.18], [front + 0.35, 1.18], [hz - 0.2, deck + 0.06], [hz - 0.1, deck - 0.02]], look.trackW + 0.02, s * (hx - 0.05 - look.trackW / 2), { color: shade(look.body, 0.95) });
    for (const s of SIDES) for (let i = 0; i < 6; i++) m.box([s * (hx - 0.32), 1.19, -2.7 + i * 0.86], [0.56, 0.04, 0.8], { color: shade(look.body, i % 2 ? 0.86 : 0.93) }, undefined, 0.012);
    const slope = Math.atan2(0.48, hz - 0.04 - front);
    const on = (x: number, z: number, lift = 0.02): P3 => [x, 1.24 - (z - front) * Math.tan(slope) + lift, z];
    skirts(k, -hz + 0.25, hz - 0.4, 1.02, 0.62, 6);
    // Explosive bricks on the front plate and along the sides.
    bricks(m, (u, v) => ({ p: on(-0.92 + u * 1.84, 1.98 + v * 1.0, 0.06), r: [slope, 0, 0] }), 7, 4, [0.27, 0.08, 0.27], look.body);
    for (const s of SIDES) bricks(m, (u, v) => ({ p: [s * (hx + 0.03), 0.78 + v * 0.17, -0.5 + u * 3.1], r: [0, 0, 0] }), 11, 2, [0.08, 0.15, 0.28], look.body);
    // Board that keeps water off the driver, bent like a V.
    for (const s of SIDES) m.box(on(s * 0.55, 1.8, 0.06), [1.16, 0.12, 0.03], dark, [0, s * 0.18, 0]);
    hatch(m, [0, 1.27, 1.32], 0.27, { color: shade(look.body, 0.86) });
    m.box([0, 1.29, 1.6], [0.26, 0.08, 0.08], glass, undefined, 0.012);
    headlamps(k, hx * 0.62, on(0, hz * 0.8)[1] + 0.2, hz * 0.8, 0.085);
    for (const s of SIDES) m.add(new THREE.TorusGeometry(0.075, 0.026, 6, 12), [s * 0.7, 0.72, hz - 0.03], [0, 0, 0], steel);
    // Engine deck, exhaust on the left side, two drums of fuel and the log for deep mud at the rear.
    louvres(m, [0, 1.23, -2.95], 1.9, 0.5, 6);
    m.box([0, 1.25, -2.3], [1.9, 0.05, 0.62], { color: shade(look.body, 0.88) });
    m.box([hx + 0.02, 1.05, -2.45], [0.1, 0.2, 0.62], { color: 0x2a2019, rough: 0.9, metal: 0.4 });
    for (let i = 0; i < 5; i++) m.box([hx + 0.075, 1.05, -2.68 + i * 0.115], [0.02, 0.15, 0.03], dark, undefined, 0);
    k.exhausts.push(new THREE.Vector3(hx + 0.2, 1.05, -2.45));
    for (const s of SIDES) {
      m.cyl([s * 0.68, 1.26, -hz - 0.2], 0.28, 0.28, 1.04, 'x', {}, 20);
      for (const a of [-0.36, 0, 0.36]) m.cyl([s * 0.68 + a, 1.26, -hz - 0.2], 0.292, 0.292, 0.035, 'x', dark, 20);
      m.box([s * 0.68, 0.98, -hz - 0.1], [0.06, 0.24, 0.34], steel);
    }
    m.cyl([0, 0.84, -hz - 0.13], 0.12, 0.11, 2.5, 'x', wood, 10);
    for (const x of [-0.8, 0.8]) m.cyl([x, 0.84, -hz - 0.13], 0.128, 0.128, 0.05, 'x', dark, 10);
    mudflaps(k, 0.72);
    tailLamps(k, hx * 0.88, 1.07, -hz - 0.03);
    stripe(k, [0, 1.285, -2.3], [1.7, 0.02, 0.14]);
    stripe(k, [-hx * 0.86, 1.215, 1.05], [0.16, 0.02, 1.1]);
  },
  turret(k) {
    const { m, look, spec: { hullH } } = k;
    const dark = { color: look.dark, rough: 0.8, metal: 0.25 };
    const y0 = hullH + 0.01;
    const roof = 1.96;
    m.cyl([0, hullH - 0.01, 0], 1.12, 1.12, 0.06, 'y', dark, 28);
    // A cast dome, thickest beside the gun.
    const ring = (rx: number, front: number, back: number): P2[] => Array.from({ length: 26 }, (_, i): P2 => {
      const a = (i / 26) * Math.PI * 2;
      const c = Math.cos(a);
      return [Math.sin(a) * rx * (1 + 0.1 * Math.max(0, c) * (1 - c)), c * (c > 0 ? front : back)];
    });
    const levels: [number, P2[]][] = [[y0, ring(1.2, 1.32, 1.18)], [y0 + 0.24, ring(1.28, 1.38, 1.24)], [y0 + 0.47, ring(1.16, 1.2, 1.1)], [y0 + 0.62, ring(0.94, 0.95, 0.9)], [roof, ring(0.68, 0.66, 0.66)]];
    for (let i = 1; i < levels.length; i++) m.loft(levels[i - 1]![1], levels[i]![1], levels[i - 1]![0], levels[i]![0]);
    // Bricks around the front and on the roof.
    for (const s of SIDES) {
      for (let row = 0; row < 2; row++) for (let i = 0; i < 6; i++) {
        const a = s * (0.34 + i * 0.2);
        const r = 1.41 - row * 0.12;
        m.box([Math.sin(a) * r * 0.97, y0 + 0.17 + row * 0.24, Math.cos(a) * r], [0.25, 0.21, 0.09], { color: shade(look.body, 0.9 + ((i + row) % 3) * 0.05) }, [row ? -0.45 : 0.12, a, 0], 0.016);
      }
      for (let i = 0; i < 3; i++) m.box([s * 0.62, roof - 0.07 - i * 0.03, 0.42 + i * 0.22], [0.26, 0.06, 0.2], { color: shade(look.body, 0.94) }, [0.24, 0, -s * 0.34], 0.014);
    }
    // Stowage around the back, with the tube for deep water tied across it.
    for (const s of SIDES) {
      m.box([s * 1.1, y0 + 0.34, -0.62], [0.3, 0.36, 0.7], { color: shade(look.body, 0.92) }, [0, s * 0.42, 0]);
      m.box([s * 0.52, y0 + 0.34, -1.2], [0.8, 0.36, 0.3], { color: shade(look.body, 0.88) }, [0, s * 0.2, 0]);
    }
    m.cyl([0, y0 + 0.4, -1.48], 0.13, 0.13, 1.9, 'x', dark, 14);
    m.cyl([0.2, y0 + 0.62, -1.24], 0.12, 0.12, 0.95, 'x', canvas, 10);
    // Commander on the right with the heavy machine gun, gunner on the left, and the lamp beside the gun.
    cupola(k, 0.5, roof - 0.06, -0.16, 0.36, 0.17, 6);
    machineGun(m, 0.52, roof + 0.13, 0.12, true);
    hatch(m, [-0.5, roof + 0.01, -0.1], 0.29, { color: shade(look.body, 0.86) });
    m.box([-0.52, roof + 0.04, 0.42], [0.3, 0.2, 0.34]);
    m.box([-0.52, roof + 0.05, 0.595], [0.2, 0.11, 0.012], glass, undefined, 0.004);
    m.cyl([0.46, y0 + 0.56, 1.32], 0.17, 0.17, 0.2, 'z', dark, 18);
    m.cyl([0.46, y0 + 0.56, 1.425], 0.15, 0.15, 0.012, 'z', { color: 0x2a0d0a, rough: 0.12, metal: 0.2 }, 18);
    smokers(m, 1.02, y0 + 0.36, 0.86, 4, 1, 0.35, [0.075, 0.015, -0.13]);
    aerial(m, -0.72, y0 + 0.6, -0.72);
    badges(k, 1.31, y0 + 0.26, -0.06, 0.1, [0, roof + 0.03, -0.42]);
    number(k, 1.29, y0 + 0.38, -0.72, 0, 0.1);
  },
  gun(k) {
    const { m } = k;
    m.box([0, 0.01, 1.28], [0.52, 0.46, 0.36], {}, undefined, 0.08);
    m.cyl([0, 0, 1.52], 0.23, 0.16, 0.3, 'z', { color: 0x1f201c, rough: 0.95, metal: 0 }, 16);
    m.cyl([0.2, 0.05, 1.5], 0.03, 0.028, 0.3, 'z', steel, 10);
    barrel(k, 1.6, 0.086, 0.62, 0.6, 0.165);
  },
};

const panzer: Draw = {
  hull(k) {
    const { m, deck, look, spec: { hx, hz } } = k;
    const dark = { color: look.dark, rough: 0.8, metal: 0.25 };
    const pale = { color: shade(look.body, 0.92) };
    const w = (hx - look.trackW - 0.04) * 2;
    // Narrow tub with a stepped nose, and the upright box over the tracks behind it.
    m.profile([[-hz + 0.1, deck], [-hz + 0.35, 0.42], [hz - 0.7, 0.42], [hz - 0.12, 0.66], [hz - 0.1, 0.92], [hz - 0.42, 1.06], [1.3, 1.24], [-hz + 0.1, 1.24]], w, 0, { color: shade(look.body, 0.9) });
    m.profile([[-hz + 0.04, 1.1], [-hz + 0.16, 1.56], [-1.05, 1.66], [1.26, 1.66], [1.36, deck + 0.03], [-hz + 0.08, deck + 0.03]], 2.56);
    const slope = Math.atan2(0.18, 1.24);
    const on = (x: number, z: number, lift = 0.02): P3 => [x, 1.24 - (z - 1.3) * Math.tan(slope) + lift, z];
    // Driver's slit and the ball of the hull gun in the front plate.
    m.box([0.62, 1.47, 1.35], [0.42, 0.17, 0.09], pale, [-0.17, 0, 0], 0.02);
    m.box([0.62, 1.44, 1.405], [0.27, 0.025, 0.012], hole, [-0.17, 0, 0], 0);
    m.add(new THREE.SphereGeometry(0.16, 14, 10), [-0.6, 1.45, 1.33], [0, 0, 0], pale);
    m.cyl([-0.6, 1.45, 1.6], 0.024, 0.02, 0.36, 'z', steel, 8);
    for (const s of SIDES) {
      hatch(m, [s * 0.62, 1.68, 0.98], 0.24, { color: shade(look.body, 0.86) });
      // Hatches over the brakes, spare links on the nose and long covers over the tracks.
      m.box(on(s * 0.5, 1.95, 0.03), [0.52, 0.04, 0.5], pale, [slope, 0, 0], 0.012);
      m.box([s * (hx - 0.21), deck + 0.03, 0], [0.43, 0.035, hz * 2 - 0.1], pale);
      m.box([s * (hx - 0.21), deck - 0.07, hz + 0.01], [0.42, 0.03, 0.26], pale, [0.9, 0, 0]);
      // Four small rollers carry the upper run of the track, and leaf springs sit between pairs of wheels.
      for (const z of [-1.6, -0.62, 0.38, 1.36]) m.cyl([s * (hx - look.trackW / 2), 0.7, z], 0.11, 0.11, 0.3, 'x', rubber, 14);
      for (const z of [-1.61, -0.61, 0.39, 1.39]) {
        m.box([s * (w / 2 + 0.03), 0.52, z], [0.1, 0.16, 0.5], dark);
        m.box([s * (w / 2 + 0.03), 0.4, z + 0.12], [0.08, 0.05, 0.66], steel, [0.08, 0, 0], 0.01);
      }
      // Thin skirts hang from a rail beside the tracks. One plate has gone missing.
      m.box([s * (hx + 0.06), 1.52, -0.3], [0.025, 0.03, 4.7], steel, undefined, 0);
      for (const z of [-2.2, -0.9, 0.4, 1.7]) m.box([s * (hx - 0.08), 1.5, z], [0.32, 0.03, 0.04], steel, undefined, 0);
      for (let n = 0; n < 5; n++) {
        if (s > 0 && n === 4) continue;
        m.box([s * (hx + 0.085), 1.04, -2.14 + n * 0.93], [0.016, 0.94, 0.91], n % 2 ? { color: shade(look.body, 0.9) } : {}, [0, 0, s * 0.015], 0.004);
      }
      m.add(new THREE.TorusGeometry(0.075, 0.026, 6, 12), [s * 0.72, 0.66, hz - 0.08], [0, 0, 0], steel);
    }
    for (let n = 0; n < 6; n++) m.box([-0.75 + n * 0.3, 0.8, hz - 0.06], [0.27, 0.16, 0.06], { color: 0x3a302a, rough: 0.75, metal: 0.7 }, [-0.05, 0, 0]);
    headlamps(k, hx - 0.24, deck + 0.2, hz - 0.5, 0.08);
    // Engine deck, the big silencer across the rear plate, and tools.
    for (const s of SIDES) louvres(m, [s * 0.55, 1.615, -2.1], 0.86, 0.95, 8);
    m.cyl([-0.25, 1.0, -hz - 0.1], 0.2, 0.2, 1.3, 'x', { color: 0x4a2f20, rough: 0.95, metal: 0.4 }, 18);
    m.cyl([0.72, 0.98, -hz - 0.08], 0.13, 0.13, 0.45, 'x', { color: 0x4a2f20, rough: 0.95, metal: 0.4 }, 14);
    k.exhausts.push(new THREE.Vector3(-0.25, 1.2, -hz - 0.2));
    m.box([hx - 0.2, deck + 0.14, -1.6], [0.3, 0.18, 0.8], pale);
    m.cyl([-hx + 0.2, deck + 0.1, 1.9], 0.022, 0.022, 1.2, 'z', wood, 6);
    m.tube([[-1.16, 1.69, 0.9], [-1.2, 1.69, 0], [-1.14, 1.67, -1.0], [-0.98, 1.64, -2.2]], 0.022, steel);
    for (const s of SIDES) cross(m, [s * 1.29, 1.42, -1.3], s);
    tailLamps(k, 1.04, 1.46, -hz + 0.08);
    stripe(k, [0, 1.675, -1.4], [2.1, 0.02, 0.13]);
    stripe(k, on(0, 2.25, 0.02), [0.13, 0.02, 0.5], slope);
  },
  turret(k) {
    const { m, look, spec: { hullH } } = k;
    const dark = { color: look.dark, rough: 0.8, metal: 0.25 };
    const pale = { color: shade(look.body, 0.92) };
    const y0 = hullH + 0.02;
    const roof = 2.42;
    m.cyl([0, hullH, 0], 0.88, 0.88, 0.06, 'y', dark, 28);
    // Flat plates: a narrow front, flanks that widen to the hatches, and a short bin behind.
    m.loft(both([[0.72, 0.92], [0.96, 0.3], [0.94, -0.45], [0.62, -0.95]]), both([[0.58, 0.74], [0.8, 0.24], [0.78, -0.42], [0.54, -0.86]]), y0, roof);
    m.box([0, y0 + 0.33, -1.12], [1.3, 0.44, 0.4], pale, undefined, 0.03);
    for (const s of SIDES) {
      // Side hatches, seen through the doors of the skirt that surrounds the turret on three sides.
      m.box([s * 0.9, y0 + 0.36, -0.05], [0.03, 0.44, 0.56], pale, [0, 0, s * 0.22], 0.012);
      const ring: [number, number][] = [[1.02, 0.72], [1.17, 0.35], [1.17, -0.45], [0.98, -1.05], [0.55, -1.42], [0, -1.46]];
      for (let n = 1; n < ring.length; n++) {
        const [[x0, z0], [x1, z1]] = [ring[n - 1]!, ring[n]!];
        const long = Math.hypot(x1 - x0, z1 - z0);
        m.box([(s * (x0 + x1)) / 2, y0 + 0.36, (z0 + z1) / 2], [0.016, 0.62, long + 0.01], n === 2 ? { color: shade(look.body, 0.9) } : {}, [0, Math.atan2(s * (x0 - x1), z0 - z1), 0], 0.003);
      }
      m.box([s * 1.182, y0 + 0.36, -0.05], [0.012, 0.5, 0.012], dark, undefined, 0);
      for (const z of [0.2, -0.75]) m.box([s * 0.98, y0 + 0.6, z], [0.32, 0.03, 0.04], steel, undefined, 0);
    }
    cupola(k, 0, roof - 0.03, -0.48, 0.34, 0.24, 5);
    hatch(m, [-0.34, roof + 0.01, 0.16], 0.22, { color: shade(look.body, 0.86) });
    m.cyl([0.34, roof + 0.03, 0.3], 0.12, 0.13, 0.08, 'y', pale, 14);
    machineGun(m, 0.26, roof + 0.02, -0.08, false);
    aerial(m, -0.72, roof - 0.12, -1.1, 1.8);
    badges(k, 1.185, y0 + 0.36, 0.2, 0, [0.4, roof + 0.05, -0.3]);
    number(k, 1.185, y0 + 0.36, -0.28, 0, 0.13);
  },
  gun(k) {
    const { m, look, spec: { gunLen } } = k;
    // Square shield, the sleeve of the recoil gear and a slim gun with a brake of two chambers.
    m.box([0, 0, 0.9], [1.0, 0.5, 0.22], { color: shade(look.body, 0.94) }, undefined, 0.04);
    m.box([0, 0, 1.06], [0.44, 0.38, 0.2], {}, undefined, 0.05);
    m.cyl([-0.33, 0.02, 1.12], 0.026, 0.022, 0.34, 'z', steel, 10);
    m.cyl([0.33, 0.06, 1.02], 0.04, 0.04, 0.03, 'z', glass, 10);
    const plain = { color: shade(look.body, 0.92), rough: 0.6, metal: 0.35 };
    m.cyl([0, 0, 1.36], 0.13, 0.115, 0.5, 'z', plain, 18);
    const len = gunLen - 1.9;
    m.cyl([0, 0, 1.6 + len / 2], 0.086, 0.062, len, 'z', plain, 18);
    for (const z of [0.05, 0.25]) m.cyl([0, 0, gunLen - z], 0.108, 0.108, 0.07, 'z', plain, 16);
    m.box([0, 0, gunLen - 0.15], [0.06, 0.17, 0.26], plain);
    m.cyl([0, 0, gunLen - 0.15], 0.05, 0.05, 0.28, 'z', hole, 12);
    m.cyl([0, 0, gunLen + 0.001], 0.045, 0.045, 0.012, 'z', hole, 14);
  },
};

/** Black beam cross with a white edge, as the army painted it on its vehicles. */
function cross(m: ModelBuilder, at: P3, s: number): void {
  const [white, black] = [{ color: 0xd2cdbd, rough: 0.85, metal: 0, glow: 0.01 }, { color: 0x14130f, rough: 0.9, metal: 0 }];
  for (const [size, off, style] of [[0.13, 0, white], [0.075, 0.004, black]] as const) {
    m.box([at[0] + s * off, at[1], at[2]], [0.008, size, 0.34], style, undefined, 0);
    m.box([at[0] + s * off, at[1], at[2]], [0.008, 0.34, size], style, undefined, 0);
  }
}

const sherman: Draw = {
  hull(k) {
    const { m, deck, look, spec: { hx, hz } } = k;
    const dark = { color: look.dark, rough: 0.8, metal: 0.25 };
    const white = { color: 0xcfcabb, rough: 0.85, metal: 0, glow: 0.01 };
    const w = (hx - look.trackW - 0.03) * 2;
    // Rounded casting over the gears in the nose, with its bolted seams.
    m.profile([[-hz + 0.15, deck], [-hz + 0.42, 0.44], [hz - 0.62, 0.44], [hz - 0.24, 0.56], [hz - 0.04, 0.78], [hz - 0.06, 0.98], [hz - 0.25, 1.12], [-hz + 0.15, 1.12]], w, 0, { color: shade(look.body, 0.88) });
    for (const x of [-0.32, 0.32]) m.box([x, 0.8, hz - 0.1], [0.05, 0.56, 0.1], { color: shade(look.body, 0.8) }, [-0.1, 0, 0]);
    // Tall, straight sides and the famous sloped front plate.
    const front = 1.55;
    m.profile([[-hz, 1.0], [-hz + 0.14, 1.72], [-1.2, 1.88], [front, 1.88], [hz - 0.12, 1.1], [hz - 0.2, deck + 0.04], [-hz + 0.05, deck + 0.04]], 2.62);
    const slope = Math.atan2(0.78, hz - 0.12 - front);
    const on = (x: number, z: number, lift = 0.02): P3 => [x, 1.88 - (z - front) * Math.tan(slope) + lift * Math.cos(slope), z + lift * Math.sin(slope)];
    // Covers over the wide tracks.
    for (const s of SIDES) {
      m.box([s * (hx - 0.13), deck + 0.05, 0], [0.4, 0.04, hz * 2 - 0.2], { color: shade(look.body, 0.9) });
      m.box([s * (hx + 0.03), deck - 0.01, 0], [0.025, 0.13, hz * 2 - 0.24], { color: shade(look.body, 0.9) }, undefined, 0.006);
      m.box([s * (hx - 0.28), deck - 0.05, hz - 0.02], [0.6, 0.04, 0.34], { color: shade(look.body, 0.9) }, [0.6, 0, 0]);
      // Suspension: a bracket with springs lying between each pair of arms.
      for (const z of [-1.5, 0.02, 1.54]) {
        m.box([s * (w / 2 + 0.05), 0.72, z], [0.14, 0.34, 0.34], dark);
        m.cyl([s * (hx - look.trackW / 2), 0.76, z], 0.085, 0.085, 0.62, 'z', steel, 12);
        for (const e of SIDES) m.box([s * (hx - look.trackW / 2), 0.56, z + e * 0.3], [0.12, 0.5, 0.13], dark, [e * -0.42, 0, 0]);
      }
      hatch(m, [s * 0.62, 1.9, 1.24], 0.3, { color: shade(look.body, 0.86) });
      m.box([s * 0.62, 1.95, 1.42], [0.2, 0.09, 0.08], glass, undefined, 0.012);
      m.add(new THREE.TorusGeometry(0.075, 0.026, 6, 12), [s * 0.72, 0.66, hz - 0.06], [0, 0, 0], steel);
      m.cyl([s * 1.0, 1.9, -1.45], 0.1, 0.09, 0.05, 'y', dark, 12);
      // White star on each side.
      m.add(star(0.3), [s * 1.312, 1.5, -0.35], [0, (s * Math.PI) / 2, 0], white);
    }
    m.add(star(0.22), on(0, 2.05, 0.02), [slope - Math.PI / 2, 0, 0], white);
    // Hull gunner's ball mount and spare links across the front.
    m.add(new THREE.SphereGeometry(0.17, 14, 10), on(-0.66, 2.2, 0.03), [0, 0, 0], { color: shade(look.body, 0.9) });
    m.cyl([-0.66, on(0, 2.2, 0.03)[1] + 0.04, 2.55], 0.022, 0.02, 0.5, 'z', steel, 8);
    for (let i = 0; i < 6; i++) m.box(on(-0.86 + i * 0.345, 2.68, 0.05), [0.3, 0.07, 0.16], rust, [slope, 0, 0]);
    headlamps(k, 0.98, on(0, 2.35)[1] + 0.12, 2.42, 0.08);
    // Engine deck, tools, and the crew's packs tied on at the back.
    louvres(m, [0, 1.84, -1.95], 1.9, 0.55, 7);
    m.box([0, 1.87, -1.25], [1.7, 0.05, 0.42], dark);
    for (const s of SIDES) k.exhausts.push(new THREE.Vector3(s * 0.45, 1.1, -hz - 0.15));
    m.box([0, 1.12, -hz + 0.04], [1.4, 0.3, 0.12], { color: 0x2a2019, rough: 0.9, metal: 0.4 });
    for (let i = 0; i < 7; i++) m.box([-0.6 + i * 0.2, 1.12, -hz - 0.03], [0.03, 0.26, 0.03], steel, undefined, 0);
    m.box([0, 1.94, -2.62], [2.0, 0.05, 0.5], steel, undefined, 0.006);
    m.cyl([-0.5, 2.08, -2.62], 0.16, 0.15, 0.95, 'x', canvas, 10);
    m.box([0.4, 2.1, -2.62], [0.5, 0.28, 0.36], { color: 0x5a4a30, rough: 0.9, metal: 0 }, [0, 0.06, 0], 0.015);
    m.box([0.82, 2.13, -2.62], [0.17, 0.36, 0.32], { color: 0x33382a, rough: 0.75, metal: 0.35 }, undefined, 0.035);
    m.cyl([1.2, 1.86, -0.3], 0.022, 0.022, 1.5, 'z', wood, 6);
    m.box([1.2, 1.87, 0.55], [0.18, 0.03, 0.26], steel);
    m.tube([[-1.18, 1.9, 1.3], [-1.24, 1.9, 0.2], [-1.2, 1.88, -1.2], [-1.0, 1.84, -2.2]], 0.024, steel);
    tailLamps(k, 1.08, 1.56, -hz + 0.06);
    stripe(k, [0, 1.9, -1.55], [2.2, 0.02, 0.13]);
    stripe(k, on(1.08, 1.98, 0.012), [0.13, 0.02, 0.55], slope);
  },
  turret(k) {
    const { m, look, spec: { hullH } } = k;
    const dark = { color: look.dark, rough: 0.8, metal: 0.25 };
    const white = { color: 0xcfcabb, rough: 0.85, metal: 0, glow: 0.01 };
    const y0 = hullH + 0.02;
    const roof = 2.68;
    m.cyl([0, hullH, 0], 0.95, 0.95, 0.06, 'y', dark, 28);
    // Rounded casting with nearly upright walls and a long box for the radio behind.
    const ring = (rx: number, front: number, back: number): P2[] => Array.from({ length: 28 }, (_, i): P2 => {
      const a = (i / 28) * Math.PI * 2;
      const c = Math.cos(a);
      const n = Math.sin(a);
      // Between a circle and a square, narrower towards the back.
      const sq = 1 / (Math.abs(n) ** 3 + Math.abs(c) ** 3) ** (1 / 3);
      return [n * sq * rx * (c < 0 ? 1 + 0.2 * c : 1 - 0.14 * c), c * sq * (c > 0 ? front : back)];
    });
    const levels: [number, P2[]][] = [[y0, ring(0.98, 0.98, 1.0)], [y0 + 0.16, ring(1.08, 1.08, 1.42)], [y0 + 0.52, ring(1.05, 1.02, 1.5)], [y0 + 0.68, ring(0.94, 0.88, 1.4)], [roof, ring(0.76, 0.7, 1.2)]];
    for (let i = 1; i < levels.length; i++) m.loft(levels[i - 1]![1], levels[i]![1], levels[i - 1]![0], levels[i]![0]);
    cupola(k, 0.44, roof - 0.03, -0.3, 0.36, 0.17, 6);
    hatch(m, [-0.42, roof + 0.01, -0.34], 0.3, { color: shade(look.body, 0.86) });
    m.cyl([0.05, roof + 0.05, -0.92], 0.16, 0.14, 0.1, 'y', { color: shade(look.body, 0.9) }, 16);
    machineGun(m, 0.02, roof + 0.02, -0.62, true);
    m.box([0.42, roof + 0.06, 0.32], [0.14, 0.14, 0.16]);
    m.box([0.42, roof + 0.08, 0.405], [0.1, 0.06, 0.012], glass, undefined, 0.004);
    aerial(m, -0.5, roof - 0.05, -1.12, 2.2);
    m.cyl([0, y0 + 0.4, -1.62], 0.14, 0.13, 1.1, 'x', canvas, 10);
    for (const x of [-0.35, 0.35]) m.cyl([x, y0 + 0.4, -1.62], 0.148, 0.148, 0.04, 'x', { color: 0x15120d, rough: 0.9, metal: 0 }, 10);
    for (const s of SIDES) m.add(star(0.2), [s * 1.055, y0 + 0.34, 0.12], [0, (s * Math.PI) / 2, 0], white);
    badges(k, 1.02, y0 + 0.34, -0.42, 0, [0, roof + 0.03, 0.1]);
    number(k, 0.985, y0 + 0.36, -0.92, 0, 0.11);
  },
  gun(k) {
    const { m, look, spec: { gunLen } } = k;
    // Broad shield around a slim gun that ends in a brake with two openings.
    m.box([0, 0, 1.1], [1.1, 0.56, 0.2], { color: shade(look.body, 0.96) }, undefined, 0.07);
    m.box([0, 0, 1.24], [0.6, 0.42, 0.24], {}, undefined, 0.08);
    m.cyl([0.36, 0.04, 1.3], 0.028, 0.024, 0.34, 'z', steel, 10);
    m.cyl([-0.36, 0.08, 1.21], 0.04, 0.04, 0.03, 'z', glass, 10);
    const plain = { color: shade(look.body, 0.92), rough: 0.6, metal: 0.35 };
    m.cyl([0, 0, 1.5], 0.15, 0.12, 0.4, 'z', plain, 18);
    const len = gunLen - 1.95;
    m.cyl([0, 0, 1.65 + len / 2], 0.1, 0.066, len, 'z', plain, 18);
    m.cyl([0, 0, gunLen - 0.3], 0.085, 0.085, 0.06, 'z', plain, 16);
    for (const z of [0.02, 0.17]) m.cyl([0, 0, gunLen - z - 0.03], 0.105, 0.105, 0.05, 'z', plain, 16);
    m.box([0, 0, gunLen - 0.13], [0.07, 0.16, 0.24], plain);
    m.cyl([0, 0, gunLen - 0.14], 0.05, 0.05, 0.26, 'z', hole, 12);
    m.cyl([0, 0, gunLen + 0.001], 0.046, 0.046, 0.012, 'z', hole, 14);
  },
};

const DRAW: Partial<Record<TankClass, Draw>> = {
  [TankClass.Player]: abrams, [TankClass.Leopard]: leopard, [TankClass.T72]: t72, [TankClass.Sherman]: sherman, [TankClass.Panzer]: panzer,
};

export function realTank(cls: TankClass, team: Team, look: Look, deck: number, mark: number, m: ModelBuilder): Shapes {
  const k: Kit = { m, spec: SPECS[cls]!, look, deck, team, mark, lamps: [], exhausts: [] };
  const draw = DRAW[cls]!;
  draw.hull(k);
  const hull = m.build();
  draw.turret(k);
  const turret = m.build();
  draw.gun(k);
  return { hull, turret, gun: m.build(), lamps: k.lamps, exhausts: k.exhausts };
}
