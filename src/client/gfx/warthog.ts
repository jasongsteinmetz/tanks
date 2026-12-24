// The A-10 that answers a call for air support. Its nose points along +z.

import * as THREE from 'three/webgpu';
import { ModelBuilder, type PartStyle, Skin } from './geo.ts';

type V3 = [number, number, number];

const SKIN: PartStyle = { color: 0x5f676c, rough: 0.7, metal: 0.15 };
const BELLY: PartStyle = { color: 0x858d92, rough: 0.7, metal: 0.15 };
const DARK: PartStyle = { color: 0x16181a, rough: 0.7, metal: 0.4 };
const HOT: PartStyle = { color: 0xff7a30, rough: 0.8, metal: 0, glow: 3 };
const GLASS: PartStyle = { color: 0x0b0f12, rough: 0.07, metal: 0.2, blink: Skin.Glass };
const STORE: PartStyle = { color: 0x4d5438, rough: 0.6, metal: 0.2 };

/** Length 16.3 m, span 17.5 m. The origin is the middle of the fuselage. */
export function warthog(): THREE.BufferGeometry {
  const m = new ModelBuilder(true);
  const tube = (z0: number, z1: number, r0: number, r1: number, at: V3, style: PartStyle, sides = 16): void => {
    const g = new THREE.CylinderGeometry(r1, r0, z1 - z0, sides);
    g.rotateX(Math.PI / 2);
    m.add(g, [at[0], at[1], at[2] + (z0 + z1) / 2], [0, 0, 0], style);
  };
  /** A flat shape of the plan view, seen from above, with x to the side and y along the plane. */
  const blade = (points: readonly (readonly [number, number])[], thick: number, at: V3, rot: V3, style: PartStyle): void => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(points.map(([a, b]) => new THREE.Vector2(a, b))), { depth: thick, bevelEnabled: false });
    m.add(g, at, rot, style);
  };
  const flat: V3 = [Math.PI / 2, 0, 0];

  // Fuselage: a blunt nose, a deep middle and a thin tail.
  tube(6.6, 7.7, 0.62, 0.3, [0, -0.05, 0], SKIN);
  tube(3.6, 6.6, 0.8, 0.62, [0, 0, 0], SKIN);
  tube(-2.6, 3.6, 0.82, 0.8, [0, 0, 0], SKIN);
  tube(-7.6, -2.6, 0.34, 0.82, [0, 0.1, 0], SKIN);
  // The cannon sits a little to one side under the nose.
  tube(6.4, 8.35, 0.2, 0.18, [0.08, -0.42, 0], DARK, 10);
  const canopy = new THREE.SphereGeometry(0.6, 14, 8);
  canopy.scale(0.85, 0.95, 2.1);
  m.add(canopy, [0, 0.55, 4.7], [0, 0, 0], GLASS);

  for (const s of [-1, 1]) {
    // Straight wings: level inside, raised outside.
    blade([[s * 0.6, 1.55], [s * 3.2, 1.55], [s * 3.2, -1.5], [s * 0.6, -1.5]], 0.32, [0, -0.35, 0], flat, SKIN);
    blade([[0, 1.55], [s * 5.4, 1.05], [s * 5.4, -1], [0, -1.5]], 0.24, [s * 3.2, -0.38, 0], [Math.PI / 2, s * -0.12, 0], SKIN);
    m.box([s * 8.6, 0.12, 0], [0.12, 0.42, 2], SKIN);
    // Wheel pods in front of the wing.
    tube(-0.9, 2.5, 0.36, 0.26, [s * 2.7, -0.8, 0], BELLY, 12);
    // Two engines high on the tail.
    tube(-4.6, -1.7, 0.6, 0.74, [s * 1.45, 1.2, 0], SKIN, 18);
    tube(-1.74, -1.6, 0.6, 0.6, [s * 1.45, 1.2, 0], DARK, 18);
    tube(-4.95, -4.6, 0.36, 0.5, [s * 1.45, 1.2, 0], DARK, 16);
    tube(-5, -4.93, 0.28, 0.28, [s * 1.45, 1.2, 0], HOT, 12);
    m.box([s * 0.85, 0.9, -3], [0.9, 0.26, 1.7], SKIN, [0, 0, s * 0.5]);
    // Tailplane with a fin at each end.
    blade([[0, -6], [s * 2.9, -6.2], [s * 2.9, -7.7], [0, -7.8]], 0.16, [0, 0.3, 0], flat, SKIN);
    m.box([s * 2.9, 0.75, -7], [0.14, 2.7, 1.7], SKIN);
    m.box([s * 2.9, 1.75, -7.05], [0.16, 0.4, 1.72], DARK);
    // Bombs, missiles and lamps.
    for (const [x, len] of [[1.6, 2.5], [4.1, 2.1], [5.6, 2.4]] as const) {
      m.box([s * x, -0.7 + (x - 3.2 > 0 ? (x - 3.2) * 0.12 : 0), 0.1], [0.1, 0.3, 1.2], DARK);
      tube(-len / 2, len / 2, 0.17, 0.12, [s * x, -0.92 + (x - 3.2 > 0 ? (x - 3.2) * 0.12 : 0), 0.3], STORE, 10);
    }
    m.box([s * 8.68, 0.2, 0.4], [0.08, 0.1, 0.4], { color: s > 0 ? 0xff2214 : 0x20ff50, rough: 0.3, metal: 0, glow: 8 });
  }
  return m.build();
}
