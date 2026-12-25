// The heritage streetcars of Tampa: double-truck cars after the Birney cars of the 1920s, in
// yellow with dark red doors, with their tracks, the wire above and the posts that carry it.

import * as THREE from 'three/webgpu';
import { attribute, float, normalWorldGeometry, positionWorld, texture } from 'three/tsl';
import { isPlace, points } from '../../shared/place.ts';
import type { P } from '../../shared/tram.ts';
import type { World } from '../../shared/world.ts';
import { snowed } from './cover.ts';
import { ModelBuilder, type PartStyle, Skin } from './geo.ts';
import type { Surfaces } from './textures.ts';

type V3 = [number, number, number];

const YELLOW: PartStyle = { color: 0xd08a08, rough: 0.42, metal: 0.05 };
const CREAM: PartStyle = { color: 0xc9b88c, rough: 0.5, metal: 0.05 };
const RED: PartStyle = { color: 0x4e0f0c, rough: 0.4, metal: 0.05 };
const ROOF: PartStyle = { color: 0x4a4742, rough: 0.75, metal: 0.1 };
const IRON: PartStyle = { color: 0x17171a, rough: 0.6, metal: 0.5 };
const STEEL: PartStyle = { color: 0x77756f, rough: 0.35, metal: 0.85 };
const GLASS: PartStyle = { color: 0x14181a, rough: 0.07, metal: 0.2, blink: Skin.Glass };
const LAMPLIGHT: PartStyle = { color: 0xffb860, rough: 0.5, metal: 0, glow: 0.7 };

/** Height of the wire above the rails. */
export const WIRE = 5.9;
/** Where the trolley poles are fixed, and how long they are. */
export const POLE = { y: 3.72, z: 1.1, length: 5.4 } as const;

/** Body and trucks. The front points along +z, and the origin lies between the rails. */
export function streetcar(): THREE.BufferGeometry {
  const m = new ModelBuilder(true);
  const side = 1.24;
  // Underframe with its boxes and air tank.
  m.box([0, 0.82, 0], [2.4, 0.2, 13], IRON, undefined, 0.02);
  m.box([0.55, 0.52, 0.4], [0.8, 0.44, 1.7], IRON);
  m.cyl([-0.6, 0.55, 0.2], 0.2, 0.2, 1.9, 'z', IRON, 12);
  // The body tapers a little at both ends.
  const outline = (w: number, l: number): [number, number][] => [[-w * 0.62, -l], [w * 0.62, -l], [w, -l + 0.95], [w, l - 0.95], [w * 0.62, l], [-w * 0.62, l], [-w, l - 0.95], [-w, -l + 0.95]];
  m.loft(outline(1.27, 6.75), outline(1.27, 6.75), 0.86, 1.86, YELLOW);
  m.loft(outline(1.22, 6.68), outline(1.22, 6.68), 1.86, 2.78, GLASS);
  m.loft(outline(1.27, 6.75), outline(1.27, 6.75), 2.78, 3.12, YELLOW);
  m.loft(outline(1.3, 6.78), outline(1.3, 6.78), 1.84, 1.92, RED);
  m.loft(outline(1.36, 6.88), outline(1.3, 6.78), 3.12, 3.2, RED);
  m.loft(outline(1.3, 6.78), outline(1.05, 6.35), 3.2, 3.44, ROOF);
  m.loft(outline(1.05, 6.35), outline(0.55, 5.8), 3.44, 3.6, ROOF);
  m.box([0, 3.66, 0], [0.62, 0.08, 7.4], { color: 0x5b4a34, rough: 0.8, metal: 0 });
  // Warm lamps behind the windows.
  m.box([0, 2.7, 0], [2.445, 0.05, 11], LAMPLIGHT, undefined, 0);
  for (const s of [-1, 1]) {
    // Eleven windows with their sashes between the two doors.
    for (let i = 0; i <= 11; i++) m.box([s * side, 2.32, -4.62 + i * 0.84], [0.07, 0.94, 0.11], i % 11 ? YELLOW : RED, undefined, 0);
    m.box([s * side, 2.36, 0], [0.05, 0.05, 9.3], RED, undefined, 0);
    m.box([s * 1.275, 1.3, 0], [0.02, 0.05, 9.4], RED, undefined, 0);
    m.box([s * 1.275, 1.72, 0], [0.02, 0.04, 9.4], RED, undefined, 0);
    m.box([s * 1.28, 2.95, 0], [0.02, 0.2, 5.4], CREAM, undefined, 0);
    for (const e of [-1, 1]) {
      // Folding doors with tall panes, and a step below.
      const z = e * 5.24;
      m.box([s * 1.27, 1.82, z], [0.05, 1.92, 1.06], RED, undefined, 0.01);
      for (const k of [-1, 1]) m.box([s * 1.3, 1.98, z + k * 0.26], [0.02, 1.42, 0.34], GLASS, undefined, 0);
      m.box([s * 1.3, 0.52, z], [0.3, 0.06, 1], IRON);
      // Posts at the corners of the platforms.
      m.box([s * 0.79, 2.32, e * 6.7], [0.1, 0.94, 0.1], YELLOW, undefined, 0);
      m.box([s * 1.23, 2.32, e * 5.85], [0.1, 0.94, 0.12], YELLOW, undefined, 0);
      m.box([s * 0.27, 2.32, e * 6.71], [0.08, 0.94, 0.08], RED, undefined, 0);
    }
  }
  for (const e of [-1, 1]) {
    m.cyl([0, 1.42, e * 6.8], 0.19, 0.19, 0.16, 'z', STEEL, 16);
    m.cyl([0, 1.42, e * 6.89], 0.15, 0.15, 0.02, 'z', { color: 0xfff0c4, rough: 0.2, metal: 0, glow: e > 0 ? 5 : 1.6 }, 16);
    for (const s of [-1, 1]) m.box([s * 0.62, 1.08, e * 6.78], [0.14, 0.1, 0.04], { color: 0xff2010, rough: 0.3, metal: 0, glow: e > 0 ? 0.3 : 2.4 }, undefined, 0);
    // Sign with the destination over the middle window.
    m.box([0, 2.95, e * 6.8], [1.1, 0.24, 0.06], { color: 0xffd890, rough: 0.5, metal: 0, glow: 1.1 }, undefined, 0);
    // Bumper and the fender that sweeps the track.
    m.box([0, 0.86, e * 6.84], [1.9, 0.18, 0.2], IRON);
    m.box([0, 0.36, e * 6.55], [2.1, 0.3, 0.06], IRON, [e * -0.4, 0, 0]);
    // Trucks: two axles, side frames and springs.
    const z = e * 3.6;
    for (const a of [-0.95, 0.95]) {
      for (const s of [-1, 1]) {
        m.cyl([s * 0.72, 0.34, z + a], 0.34, 0.34, 0.12, 'x', STEEL, 18);
        m.cyl([s * 0.66, 0.34, z + a], 0.38, 0.38, 0.03, 'x', IRON, 18);
        m.box([s * 0.95, 0.36, z + a], [0.16, 0.26, 0.26], IRON);
      }
      m.cyl([0, 0.34, z + a], 0.06, 0.06, 1.7, 'x', IRON, 8);
    }
    for (const s of [-1, 1]) {
      m.box([s * 0.95, 0.52, z], [0.12, 0.14, 2.5], IRON);
      m.cyl([s * 0.95, 0.62, z], 0.13, 0.13, 0.22, 'y', STEEL, 10);
    }
    m.cyl([0, POLE.y, e * POLE.z], 0.16, 0.2, 0.14, 'y', IRON, 12);
  }
  return m.build();
}

/** What is left of one: a burnt frame on its trucks with stumps of the walls and the fallen roof. */
export function streetcarWreck(): THREE.BufferGeometry {
  const m = new ModelBuilder(true);
  const burnt: PartStyle = { color: 0x1b1512, rough: 0.95, metal: 0.25 };
  const rust: PartStyle = { color: 0x2c1a10, rough: 0.95, metal: 0.2 };
  const scorched: PartStyle = { color: 0x3d2708, rough: 0.85, metal: 0.1 };
  m.box([0, 0.5, 0], [2.4, 0.2, 13], burnt, [0.02, 0, 0.05]);
  for (const e of [-1, 1]) {
    for (const a of [-0.95, 0.95]) for (const s of [-1, 1]) m.cyl([s * 0.72, 0.3, e * 3.6 + a], 0.34, 0.34, 0.12, 'x', IRON, 14);
    m.box([0, 0.86, e * 6.5], [2.1, 0.62, 0.1], scorched, [e * 0.35, 0, 0.06]);
  }
  // Torn walls: narrow strips of many heights, some with a window post left standing.
  for (const s of [-1, 1]) for (let i = 0; i < 26; i++) {
    const n = (k: number): number => Math.abs(Math.sin(i * k + s * 1.3));
    const h = 0.16 + 0.62 * n(2.7) * n(0.6);
    m.box([s * (1.2 + 0.05 * n(5.3)), 0.6 + h / 2, -6.1 + i * 0.49], [0.05, h, 0.5], n(7.7) > 0.88 ? scorched : n(3.1) > 0.5 ? rust : burnt, [0.12 * (n(4.7) - 0.5), 0.2 * (n(6.1) - 0.5), -s * (0.5 * n(4.1) - 0.12)]);
    if (n(9.1) > 0.8) m.box([s * 1.16, 1.05, -6.1 + i * 0.49], [0.06, 0.8, 0.07], burnt, [0.5 * (n(2.3) - 0.5), 0, -s * 0.35]);
  }
  m.box([0.2, 0.86, -2.7], [2.3, 0.09, 6.2], burnt, [0.05, 0.05, 0.09]);
  m.box([-0.3, 0.8, 3.5], [2.2, 0.09, 5.4], burnt, [-0.06, -0.12, -0.13]);
  return m.build();
}

/** The pole that takes the current from the wire. It lies along +z and has a wheel at its end. */
export function trolley(): THREE.BufferGeometry {
  const m = new ModelBuilder(true);
  m.cyl([0, 0, POLE.length / 2], 0.035, 0.022, POLE.length, 'z', IRON, 6);
  m.cyl([0, 0, POLE.length], 0.07, 0.07, 0.05, 'x', STEEL, 10);
  return m.build();
}

/** A post with an arm of this length towards +z, which holds the wire. */
export function wirePost(arm: number): THREE.BufferGeometry {
  const m = new ModelBuilder(true);
  m.cyl([0, 3.3, 0], 0.13, 0.09, 6.6, 'y', IRON, 10);
  m.cyl([0, 0.25, 0], 0.2, 0.17, 0.5, 'y', IRON, 10);
  m.cyl([0, 6.15, arm / 2], 0.035, 0.035, arm, 'z', IRON, 6);
  m.tube([[0, 6.55, 0.05], [0, 6.35, arm * 0.5], [0, 6.17, arm * 0.85]], 0.012, IRON, 4);
  m.cyl([0, 6.68, 0], 0.03, 0.11, 0.16, 'y', IRON, 8);
  return m.build();
}

const along = (line: readonly P[], i: number): P => {
  const [a, b] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
};

/** Rails with the bed around them: paved for streetcars, and stone with sleepers for trains. */
export function rails(world: World, s: Surfaces): THREE.Group {
  const out = new THREE.Group();
  if (!isPlace(world.plan)) return out;
  const land = world.plan.land();
  const pos: number[] = [];
  const tint: number[] = [];
  const height = (x: number, z: number): number => world.terrain(x, z);
  const strip = (line: readonly P[], from: number, to: number, lift: number, color: V3, metal: number): void => {
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1]!, line[i]!];
      if (land.afloat(...a) || land.afloat(...b)) continue;
      const [da, db] = [along(line, i - 1), along(line, i)];
      const c = [[a[0] + da[1] * from, a[1] - da[0] * from], [b[0] + db[1] * from, b[1] - db[0] * from], [b[0] + db[1] * to, b[1] - db[0] * to], [a[0] + da[1] * to, a[1] - da[0] * to]] as const;
      for (const k of [0, 2, 1, 0, 3, 2]) {
        pos.push(c[k]![0], height(...c[k]!) + lift, c[k]![1]);
        tint.push(...color, metal);
      }
    }
  };
  const lay = (raw: readonly P[], paved: boolean): void => {
    // Short steps, so that the rails follow the ground.
    const line = raw.flatMap((p, i): P[] => (i ? [[(raw[i - 1]![0] + p[0]) / 2, (raw[i - 1]![1] + p[1]) / 2], p] : [p]));
    strip(line, -1.35, 1.35, 0.03, paved ? [0.13, 0.125, 0.115] : [0.085, 0.07, 0.058], 0);
    for (const k of [-1, 1]) {
      const at = k * 0.7175;
      if (paved) strip(line, at - 0.09, at + 0.09, 0.036, [0.012, 0.012, 0.012], 0);
      strip(line, at - 0.036, at + 0.036, paved ? 0.044 : 0.13, [0.34, 0.33, 0.32], 1);
    }
    if (paved) return;
    for (let i = 1; i < line.length; i++) {
      const [d, a, b] = [along(line, i), line[i - 1]!, line[i]!];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let t = 0.3; t < len; t += 0.7) {
        const mid: P = [a[0] + d[0] * t, a[1] + d[1] * t];
        strip([[mid[0] - d[0] * 0.12, mid[1] - d[1] * 0.12], [mid[0] + d[0] * 0.12, mid[1] + d[1] * 0.12]], -1.25, 1.25, 0.05, [0.05, 0.034, 0.022], 0);
      }
    }
  };
  for (const t of land.data.tracks) lay(points(t), false);
  if (land.tram) for (const r of [land.tram.there, land.tram.back]) lay(r.points, true);
  if (!pos.length) return out;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('tint', new THREE.Float32BufferAttribute(tint, 4));
  const up = new Float32Array(pos.length);
  for (let i = 1; i < up.length; i += 3) up[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(up, 3));
  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const t = attribute<'vec4'>('tint', 'vec4');
  const worn = texture(s.noise, positionWorld.xz.mul(0.37));
  mat.colorNode = t.xyz.mul(worn.g.mul(0.7).add(0.6));
  mat.roughnessNode = float(0.8).sub(t.w.mul(0.5)).sub(worn.r.mul(0.15));
  mat.metalnessNode = t.w.mul(0.8);
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = mat.polygonOffsetUnits = -3;
  snowed(mat, normalWorldGeometry.y, worn.g, 0.7);
  const mesh = new THREE.Mesh(g, mat);
  mesh.receiveShadow = true;
  out.add(mesh);
  if (land.tram) out.add(wires(world, [land.tram.there.points, land.tram.back.points]));
  return out;
}

/** The wire over each track, a little lower between two posts. */
function wires(world: World, lines: readonly (readonly P[])[]): THREE.Mesh {
  const pos: number[] = [];
  const index: number[] = [];
  for (const line of lines) {
    const first = pos.length / 3;
    line.forEach((p, i) => {
      const [dx, dz] = along(line, i);
      const y = world.plan.height(...p) + WIRE + 0.12 * Math.cos((i / 9) * Math.PI * 2);
      for (let k = 0; k < 3; k++) {
        const a = (k * Math.PI * 2) / 3;
        pos.push(p[0] + dz * Math.cos(a) * 0.016, y + Math.sin(a) * 0.016, p[1] - dx * Math.cos(a) * 0.016);
      }
      if (i) for (let k = 0; k < 3; k++) {
        const [a, b, c, d] = [first + (i - 1) * 3 + k, first + (i - 1) * 3 + ((k + 1) % 3), first + i * 3 + ((k + 1) % 3), first + i * 3 + k];
        index.push(a, b, c, a, c, d);
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardNodeMaterial({ color: 0x0c0c0d, roughness: 0.5, metalness: 0.6, side: THREE.DoubleSide }));
}
