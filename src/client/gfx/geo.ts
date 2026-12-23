// Builds detailed models out of simple solids and merges them into one geometry.

import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface PartStyle {
  /** Base colour. */
  color?: number;
  /** Roughness and metalness from 0 to 1. */
  rough?: number;
  metal?: number;
  /** Glow strength. The colour is used as the glow colour. */
  glow?: number;
  /** How the glow changes over time, as one of Blink. */
  blink?: number;
}

/** Ways in which lamps blink. The shader and the real lights use the same rules. */
export const Blink = { Steady: 0, Lamp: 1, PoliceRed: 2, PoliceBlue: 3, Signal: 4, Neon: 5, Alarm: 6, Sway: 7 } as const;
/** The same number also picks a surface for parts that do not glow. */
export const Skin = { Brick: 8, Concrete: 9, Metal: 10, Wood: 11, Glass: 12 } as const;

type V3 = readonly [number, number, number];

const matrix = new THREE.Matrix4();
const turn = new THREE.Matrix4();
const euler = new THREE.Euler();
const colour = new THREE.Color();
const centre = new THREE.Vector3();

/** Box with its long edges cut off, so that edges catch the light. */
function chamferBox(w: number, h: number, d: number, c: number): THREE.BufferGeometry {
  c = Math.min(c, w * 0.45, h * 0.45, d * 0.45);
  const x = w / 2;
  const y = h / 2;
  const z = d / 2;
  const pos: number[] = [];
  const quad = (a: V3, b: V3, e: V3, f: V3): void => void pos.push(...a, ...b, ...e, ...a, ...e, ...f);
  const tri = (a: V3, b: V3, e: V3): void => void pos.push(...a, ...b, ...e);
  for (const s of [1, -1] as const) {
    // Large faces.
    const q = (a: V3, b: V3, e: V3, f: V3): void => (s === 1 ? quad(a, b, e, f) : quad(f, e, b, a));
    q([s * x, -y + c, z - c], [s * x, -y + c, -z + c], [s * x, y - c, -z + c], [s * x, y - c, z - c]);
    q([-x + c, s * y, z - c], [x - c, s * y, z - c], [x - c, s * y, -z + c], [-x + c, s * y, -z + c]);
    q([-x + c, -y + c, s * z], [x - c, -y + c, s * z], [x - c, y - c, s * z], [-x + c, y - c, s * z]);
    for (const t of [1, -1] as const) {
      // Cut edges.
      const e = (a: V3, b: V3, f: V3, g: V3): void => (s * t === 1 ? quad(a, b, f, g) : quad(g, f, b, a));
      e([s * x, t * (y - c), z - c], [s * x, t * (y - c), -z + c], [s * (x - c), t * y, -z + c], [s * (x - c), t * y, z - c]);
      e([-x + c, s * y, t * (z - c)], [-x + c, s * (y - c), t * z], [x - c, s * (y - c), t * z], [x - c, s * y, t * (z - c)]);
      e([t * (x - c), -y + c, s * z], [t * x, -y + c, s * (z - c)], [t * x, y - c, s * (z - c)], [t * (x - c), y - c, s * z]);
      for (const r of [1, -1] as const) {
        const a: V3 = [s * x, t * (y - c), r * (z - c)];
        const b: V3 = [s * (x - c), t * y, r * (z - c)];
        const g: V3 = [s * (x - c), t * (y - c), r * z];
        if (s * t * r === 1) tri(a, b, g);
        else tri(g, b, a);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

export class ModelBuilder {
  private parts: THREE.BufferGeometry[] = [];
  /** Style for parts that do not set their own. */
  style: Required<PartStyle> = { color: 0x808080, rough: 0.7, metal: 0.2, glow: 0, blink: 0 };
  /** Also stores the centre of each part and its blink rule, for things that can break. */
  private readonly pieces: boolean;

  constructor(pieces = false) {
    this.pieces = pieces;
  }

  add(g: THREE.BufferGeometry, at: V3 = [0, 0, 0], rot: V3 = [0, 0, 0], style: PartStyle = {}): this {
    const flat = g.index ? g.toNonIndexed() : g;
    if (!flat.getAttribute('normal')) flat.computeVertexNormals();
    turn.makeRotationFromEuler(euler.set(rot[0], rot[1], rot[2], 'YXZ'));
    flat.applyMatrix4(matrix.makeTranslation(at[0], at[1], at[2]).multiply(turn));
    const st = { ...this.style, ...style };
    const n = flat.getAttribute('position').count;
    colour.set(st.color);
    const tint = new Float32Array(n * 3);
    const surf = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      tint.set([colour.r, colour.g, colour.b], i * 3);
      surf.set([st.rough, st.metal, st.glow], i * 3);
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', flat.getAttribute('position'));
    out.setAttribute('normal', flat.getAttribute('normal'));
    out.setAttribute('color', new THREE.BufferAttribute(tint, 3));
    out.setAttribute('surf', new THREE.BufferAttribute(surf, 3));
    if (this.pieces) {
      flat.computeBoundingBox();
      const c = flat.boundingBox!.getCenter(centre);
      const centres = new Float32Array(n * 3);
      const blink = new Float32Array(n).fill(st.blink);
      for (let i = 0; i < n; i++) centres.set([c.x, c.y, c.z], i * 3);
      out.setAttribute('pivot', new THREE.BufferAttribute(centres, 3));
      out.setAttribute('blink', new THREE.BufferAttribute(blink, 1));
    }
    this.parts.push(out);
    return this;
  }

  box(at: V3, size: V3, style?: PartStyle, rot?: V3, chamfer = 0.025): this {
    return this.add(chamfer > 0 ? chamferBox(size[0], size[1], size[2], chamfer) : new THREE.BoxGeometry(size[0], size[1], size[2]), at, rot, style);
  }

  /** Cylinder along an axis. */
  cyl(at: V3, r0: number, r1: number, length: number, axis: 'x' | 'y' | 'z' = 'y', style?: PartStyle, sides = 16): this {
    const g = new THREE.CylinderGeometry(r1, r0, length, sides);
    if (axis === 'z') g.rotateX(Math.PI / 2);
    if (axis === 'x') g.rotateZ(-Math.PI / 2);
    return this.add(g, at, [0, 0, 0], style);
  }

  /** Side view outline, given as [z, y] points, stretched across a width. */
  profile(outline: readonly (readonly [number, number])[], width: number, x = 0, style?: PartStyle, bevel = 0.03): this {
    const shape = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1 });
    g.rotateY(-Math.PI / 2);
    g.translate(x + (width - bevel * 2) / 2, 0, 0);
    return this.add(g, [0, 0, 0], [0, 0, 0], style);
  }

  /** Solid between two outlines seen from above, given as [x, z] points in the same order. */
  loft(bottom: readonly (readonly [number, number])[], top: readonly (readonly [number, number])[], y0: number, y1: number, style?: PartStyle): this {
    const pos: number[] = [];
    const n = bottom.length;
    let area = 0;
    for (let i = 0; i < n; i++) {
      const a = bottom[i]!;
      const b = bottom[(i + 1) % n]!;
      area += a[0] * b[1] - b[0] * a[1];
    }
    // Outlines may run either way round.
    const order = Array.from({ length: n }, (_, i) => (area > 0 ? n - 1 - i : i));
    for (let k = 0; k < n; k++) {
      const i = order[k]!;
      const j = order[(k + 1) % n]!;
      const a = bottom[i]!;
      const b = bottom[j]!;
      const c = top[j]!;
      const d = top[i]!;
      pos.push(a[0], y0, a[1], b[0], y0, b[1], c[0], y1, c[1], a[0], y0, a[1], c[0], y1, c[1], d[0], y1, d[1]);
    }
    for (let k = 1; k < n - 1; k++) {
      const a = top[order[0]!]!;
      const b = top[order[k]!]!;
      const c = top[order[k + 1]!]!;
      pos.push(a[0], y1, a[1], b[0], y1, b[1], c[0], y1, c[1]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return this.add(g, [0, 0, 0], [0, 0, 0], style);
  }

  /** Bent tube through points, for cables, rails and pipes. */
  tube(points: readonly V3[], radius: number, style?: PartStyle, sides = 6): this {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    return this.add(new THREE.TubeGeometry(curve, points.length * 6, radius, sides), [0, 0, 0], [0, 0, 0], style);
  }

  build(): THREE.BufferGeometry {
    const g = mergeGeometries(this.parts, false);
    this.parts = [];
    g.computeBoundingSphere();
    return g;
  }
}
