// The P-47D Thunderbolt that answers a call for air support in the war years. Its nose points along +z.

import * as THREE from 'three/webgpu';
import { ModelBuilder, type PartStyle, Skin } from './geo.ts';

type P3 = readonly [number, number, number];

const OLIVE: PartStyle = { color: 0x4a4d33, rough: 0.8, metal: 0.1 };
const GREY: PartStyle = { color: 0x868c8e, rough: 0.75, metal: 0.1 };
const WHITE: PartStyle = { color: 0xc9c8bf, rough: 0.8, metal: 0 };
const BLACK: PartStyle = { color: 0x17181a, rough: 0.8, metal: 0 };
const BLUE: PartStyle = { color: 0x1c2c4c, rough: 0.8, metal: 0 };
const NOSE: PartStyle = { color: 0xa3271c, rough: 0.6, metal: 0.1 };
const STEEL: PartStyle = { color: 0x35373a, rough: 0.5, metal: 0.7 };
const TIP: PartStyle = { color: 0xd8a824, rough: 0.7, metal: 0 };
const GLASS: PartStyle = { color: 0x0b0f12, rough: 0.07, metal: 0.2, blink: Skin.Glass };
const STORE: PartStyle = { color: 0x4d5438, rough: 0.6, metal: 0.2 };

/** Middle of the propeller, 4 m across. */
export const HUB: P3 = [0, 0.12, 4.62];
/** Where the four guns of each wing end, on one side. */
export const GUNS: readonly P3[] = [2.2, 2.42, 2.64, 2.86].map((x) => [x, -0.36, 1.9] as const);

/** A skin between two rings with the same number of points. */
function skin(a: readonly P3[], b: readonly P3[]): THREE.BufferGeometry {
  const n = a.length;
  const g = new THREE.BufferGeometry();
  const index: number[] = [];
  for (let i = 0; i < n; i++) index.push(i, i + 1, n + 1 + i, i + 1, n + 2 + i, n + 1 + i);
  g.setAttribute('position', new THREE.Float32BufferAttribute([...a, a[0]!, ...b, b[0]!].flat(), 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Turns a skin inside out, for the other side of the plane. */
const swap = (left: boolean, a: readonly P3[], b: readonly P3[]): THREE.BufferGeometry => (left ? skin(b, a) : skin(a, b));

/** Cross-section of a wing, from the trailing edge over the top to the front and back below. */
const FOIL = [[1, 0], [0.7, 0.32], [0.4, 0.5], [0.15, 0.42], [0.03, 0.2], [0, 0], [0.03, -0.16], [0.15, -0.32], [0.4, -0.38], [0.7, -0.24]] as const;

const star = (r: number): THREE.Shape => new THREE.Shape(Array.from({ length: 10 }, (_, i) => new THREE.Vector2(Math.sin((i * Math.PI) / 5) * r * (i % 2 ? 0.4 : 1), Math.cos((i * Math.PI) / 5) * r * (i % 2 ? 0.4 : 1))));

/** Length 11 m, span 12.4 m. The origin is the middle of the fuselage, and the propeller is separate. */
export function thunderbolt(): THREE.BufferGeometry {
  const m = new ModelBuilder(true);

  // Fuselage: rings along the plane as [z, height of the middle, half width, half height].
  const body: readonly (readonly [number, number, number, number])[] = [
    [4.3, 0.02, 0.6, 0.72], [4.05, 0, 0.7, 0.86], [3.5, -0.02, 0.73, 0.92], [2.75, -0.02, 0.72, 0.92], [1.6, -0.04, 0.68, 0.9], [0.2, -0.04, 0.64, 0.87],
    [-1.2, 0, 0.57, 0.77], [-2.3, 0.05, 0.47, 0.64], [-2.65, 0.07, 0.44, 0.6], [-3, 0.09, 0.4, 0.56], [-3.35, 0.11, 0.37, 0.52], [-3.7, 0.13, 0.33, 0.47], [-4.05, 0.15, 0.29, 0.43], [-5.4, 0.24, 0.14, 0.27], [-6.1, 0.3, 0.05, 0.14],
  ];
  const ring = ([z, y, rx, ry]: readonly [number, number, number, number], from: number, to: number): P3[] => Array.from({ length: 13 }, (_, i) => {
    const a = from + ((to - from) * i) / 12;
    return [Math.cos(a) * rx, y + Math.sin(a) * ry, z] as const;
  });
  for (let i = 1; i < body.length; i++) {
    const [a, b] = [body[i - 1]!, body[i]!];
    // Five bands around the tail, as every Allied plane wore them from the summer of 1944.
    const band = i >= 8 && i <= 12 ? (i % 2 ? BLACK : WHITE) : null;
    for (const [from, to, paint] of [[-0.35, Math.PI + 0.35, OLIVE], [Math.PI + 0.35, Math.PI * 2 - 0.35, GREY]] as const) m.add(skin(ring(b, from, to), ring(a, from, to)), undefined, undefined, band ?? (i < 3 ? NOSE : paint));
  }
  // The open cowling with the round engine in it.
  m.cyl([0, 0.02, 4.0], 0.6, 0.6, 0.08, 'z', BLACK, 20);
  m.cyl([0, 0.1, 4.2], 0.24, 0.2, 0.5, 'z', STEEL, 14);
  for (let i = 0; i < 9; i++) m.box([Math.sin(i * 0.698) * 0.4, 0.08 + Math.cos(i * 0.698) * 0.42, 4.1], [0.13, 0.28, 0.16], STEEL, [0, 0, -i * 0.698], 0);
  // The bubble canopy with its frame, and the exhaust of the turbocharger under the tail.
  const bubble = new THREE.SphereGeometry(0.5, 16, 10);
  bubble.scale(0.78, 0.98, 2.1);
  m.add(bubble, [0, 0.78, 0.35], undefined, GLASS);
  m.box([0, 1.02, 1.08], [0.5, 0.05, 0.05], OLIVE, [0.5, 0, 0], 0);
  m.cyl([0, -0.62, -2.6], 0.17, 0.2, 0.5, 'z', BLACK, 12);

  for (const s of [-1, 1]) {
    const left = s > 0;
    // A broad wing with rounded ends. The strips make room for the bands.
    const at = [0.4, 1.4, 2.1, 2.9, 3.3, 3.36, 3.82, 4.28, 4.74, 5.2, 5.66, 5.95, 6.12, 6.2];
    const cut = (x: number): P3[] => {
      const k = Math.min(1, x / 6.22);
      const chord = 2.95 * Math.sqrt(1 - k ** 2.6);
      const front = 1.62 - 0.32 * k - (2.95 - chord) * 0.32;
      const thick = chord * 0.15 * (1 - k * 0.35);
      return FOIL.map(([c, h]) => [s * x, -0.42 + x * 0.075 + h * thick, front - c * chord] as const);
    };
    for (let i = 1; i < at.length; i++) {
      const [a, b] = [cut(at[i - 1]!), cut(at[i]!)];
      const band = i >= 6 && i <= 10 ? (i % 2 ? BLACK : WHITE) : null;
      // Dark above, light below.
      m.add(swap(left, a.slice(0, 6), b.slice(0, 6)), undefined, undefined, band ?? OLIVE);
      m.add(swap(left, [...a.slice(5), a[0]!], [...b.slice(5), b[0]!]), undefined, undefined, band ?? GREY);
    }
    for (const [x, y, z] of GUNS) m.cyl([s * x, y + x * 0.075, z - 0.5], 0.035, 0.035, 0.6, 'z', STEEL, 8);
    // Tailplane.
    const tail = (x: number): P3[] => {
      const k = Math.min(1, x / 2.44);
      const chord = 1.5 * Math.sqrt(1 - k ** 3);
      return FOIL.map(([c, h]) => [s * x, 0.36 + h * chord * 0.1, -4.35 - k * 0.3 - c * chord] as const);
    };
    const across = [0.05, 1, 1.7, 2.15, 2.36, 2.43];
    for (let i = 1; i < across.length; i++) m.add(swap(left, tail(across[i - 1]!), tail(across[i]!)), undefined, undefined, OLIVE);
    // A bomb under each wing.
    m.box([s * 1.9, -0.66, 0.5], [0.09, 0.34, 0.8], GREY);
    m.cyl([s * 1.9, -0.98, 0.5], 0.2, 0.2, 1, 'z', STORE, 12);
    m.cyl([s * 1.9, -0.98, 1.2], 0.2, 0.05, 0.4, 'z', STORE, 12);
    m.cyl([s * 1.9, -0.98, -0.3], 0.08, 0.2, 0.6, 'z', STORE, 12);
    for (const turn of [0.785, -0.785]) m.box([s * 1.9, -0.98, -0.5], [0.42, 0.02, 0.24], STORE, [0, 0, turn], 0);
    // White stars on blue, on both sides of the fuselage and of the left wing above and the right wing below.
    const sign = (at0: P3, rot: P3, size: number): void => {
      const flat = (shape: THREE.Shape, out: number, paint: PartStyle): void => void m.add(new THREE.ShapeGeometry(shape, 16).translate(0, 0, out), at0, rot, paint);
      flat(new THREE.Shape().absarc(0, 0, size, 0, Math.PI * 2, false), 0, BLUE);
      for (const t of [-1, 1]) flat(new THREE.Shape([[size, -0.25 * size], [2 * size, -0.25 * size], [2 * size, 0.25 * size], [size, 0.25 * size]].map(([x, y]) => new THREE.Vector2(t * x!, t * y!))), 0.004, WHITE);
      flat(star(size * 0.98), 0.008, WHITE);
    };
    sign([s * 0.6, 0.08, -1.65], [0, s * (Math.PI / 2 + 0.09), 0], 0.36);
    if (left) sign([s * 2.35, 0.03, 0.15], [-Math.PI / 2, s * 0.075, 0], 0.55);
    else sign([s * 2.95, -0.41, 0.1], [Math.PI / 2, s * 0.075, 0], 0.4);
  }
  // Fin and rudder.
  m.profile([[-4.1, 0.5], [-4.65, 1.35], [-5, 1.95], [-5.35, 2.12], [-5.85, 2.05], [-6.2, 1.5], [-6.3, 0.9], [-6.1, 0.3], [-5.6, 0.2]], 0.13, 0, OLIVE);
  m.profile([[-5.72, 2.0], [-5.95, 2.02], [-6.2, 1.5], [-6.3, 0.9], [-6.12, 0.34], [-5.72, 0.34]], 0.15, 0, NOSE);
  return m.build();
}

/** Four blades around the origin. */
export function airscrew(): THREE.BufferGeometry {
  const m = new ModelBuilder(true);
  m.cyl([0, 0, 0.05], 0.16, 0.05, 0.4, 'z', STEEL, 12);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const out = (r: number): [number, number, number] => [-Math.sin(a) * r, Math.cos(a) * r, 0];
    m.box(out(0.95), [0.26, 1.7, 0.05], BLACK, [0, 0, a]);
    m.box(out(1.9), [0.22, 0.2, 0.05], TIP, [0, 0, a]);
  }
  return m.build();
}
