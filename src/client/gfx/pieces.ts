// Everything in the city that can break is drawn from a few large meshes. A small
// texture holds when and how each thing broke, and the vertex shader works out where
// its pieces are now. Nothing has to be simulated, and every player sees the same rubble.

import * as THREE from 'three/webgpu';
import {
  attribute, cos, cross, dot, exp, float, Fn, fract, If, int, ivec2, max, min, mix, normalLocal, positionLocal, saturate, sin, smoothstep, sqrt, textureLoad, varying, vec3,
} from 'three/tsl';
import { bytes, counts, floats, signed } from './grow.ts';
import { env } from './env.ts';

/** A tower loses parts like other buildings, and then falls over to one side. */
export const Move = { Still: 0, Shatter: 1, Topple: 2, Crumple: 3, Module: 4, Tower: 5 } as const;
export type Move = (typeof Move)[keyof typeof Move];

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

const WIDTH = 128;
const NEVER = 1e9;

/** Two texels for each thing: when and how it broke, then its ground height, movement and burn. */
export class StateStore {
  readonly tex: THREE.DataTexture;
  private readonly data: Float32Array;
  private dirty = true;

  constructor(count: number) {
    const rows = Math.max(1, Math.ceil((count * 2) / WIDTH));
    this.data = new Float32Array(WIDTH * rows * 4);
    for (let i = 0; i < this.data.length; i += 8) this.data[i] = NEVER;
    this.tex = new THREE.DataTexture(this.data, WIDTH, rows, THREE.RGBAFormat, THREE.FloatType);
    this.tex.needsUpdate = true;
  }

  define(i: number, base: number, move: Move): void {
    const o = i * 8;
    this.data[o] = NEVER;
    this.data[o + 4] = base;
    this.data[o + 5] = move;
    this.data[o + 6] = this.data[o + 7] = move >= Move.Module ? NEVER : 0;
    this.dirty = true;
  }

  /** `burn` is 1 for things that end up charred. For a tower, `speed` tells how far along (dx, dz) it stands. */
  break(i: number, time: number, dx: number, dz: number, speed: number, burn = 0): void {
    const o = i * 8;
    if (this.data[o]! < NEVER) return;
    this.data[o] = time;
    this.data[o + 1] = dx;
    this.data[o + 2] = dz;
    this.data[o + 3] = speed;
    if (this.data[o + 5]! < Move.Module) this.data[o + 6] = burn;
    this.dirty = true;
  }

  /** Starts one of the two early stages in which a building loses its outer parts. */
  damage(i: number, stage: 1 | 2, time: number): void {
    const o = i * 8 + 5 + stage;
    if (this.data[o]! < NEVER) return;
    this.data[o] = time;
    this.dirty = true;
  }

  /** Takes the glass out of a wall panel. False if it has none left. */
  unglaze(i: number): boolean {
    const o = i * 8;
    if (this.data[o]! < NEVER || this.data[o + 5] !== Move.Shatter || this.data[o + 7]) return false;
    this.data[o + 7] = 1;
    this.dirty = true;
    return true;
  }

  /** Makes a thing whole again. */
  mend(i: number): void {
    const o = i * 8;
    this.data[o] = NEVER;
    this.data[o + 6] = this.data[o + 7] = this.data[o + 5]! >= Move.Module ? NEVER : 0;
    this.dirty = true;
  }

  burn(i: number, amount: number): void {
    this.data[i * 8 + 6] = amount;
    this.dirty = true;
  }

  flush(): void {
    if (this.dirty) this.tex.needsUpdate = true;
    this.dirty = false;
  }
}

const spin = Fn(([v, axis, angle]: [Vec3, Vec3, Float]) => {
  const c = cos(angle);
  return v.mul(c).add(cross(axis, v).mul(sin(angle))).add(axis.mul(dot(axis, v)).mul(float(1).sub(c)));
});

/** Three random numbers that belong to one piece. */
const dice = Fn(([p, r]: [Vec3, Float]) => fract(sin(vec3(p.x.mul(12.9).add(p.y.mul(78.2)).add(r.mul(37.7)), p.z.mul(39.4).add(p.y.mul(11.1)).add(r.mul(93.1)), p.x.add(p.z).mul(26.6).add(r.mul(51.3)))).mul(43758.5)));

/**
 * Position of a vertex after its thing broke. Needs the attributes `piv` (centre of the
 * piece and number of the thing) and `surf`, whose last value is random for each piece.
 * Returns how badly it burnt as well.
 */
export function movingPieces(store: StateStore): { position: Vec3; burn: Float; unglazed: Float } {
  const piv = attribute<'vec4'>('piv', 'vec4');
  const surf = attribute<'vec4'>('surf', 'vec4');
  const at = int(piv.w.add(0.5)).mul(2);
  const a = textureLoad(store.tex, ivec2(at.mod(WIDTH), at.div(WIDTH)));
  const b = textureLoad(store.tex, ivec2(at.add(1).mod(WIDTH), at.add(1).div(WIDTH)));
  const position = Fn(() => {
    const p = positionLocal.toVar();
    const n = normalLocal.toVar();
    const move = b.y;
    const rnd = dice(piv.xyz as Vec3, surf.w as Float).toVar();
    const base = b.x;
    const dir = vec3(a.y, 0, a.z);
    // Buildings lose outer parts in two stages before everything falls.
    const early = rnd.x.lessThan(0.1).select(b.z, rnd.x.lessThan(0.26).select(b.w, float(NEVER)));
    const whole = move.greaterThan(4.5).select(a.x, a.x.add(rnd.y.mul(0.5)).add(p.y.sub(base).mul(0.028)));
    const start = move.greaterThan(3.5).select(min(early, whole), a.x);
    const t = env.time.sub(start).toVar();
    If(t.greaterThan(0), () => {
      const local = p.sub(piv.xyz).toVar();
      If(move.lessThan(1.5), () => {
        // Flies off, falls, slides a little and stays where it is.
        const push = a.w.mul(rnd.x.mul(0.75).add(0.25));
        const vy = rnd.y.mul(2.6).add(0.4).add(a.w.mul(0.12));
        const side = vec3(rnd.z.sub(0.5), 0, rnd.x.sub(0.5)).mul(a.w.mul(0.28).add(1.4));
        const drop = max(piv.y.sub(base).sub(0.1), 0);
        const land = vy.add(sqrt(vy.mul(vy).add(drop.mul(19.6)))).div(9.8);
        const air = min(t, land);
        const slide = float(1).sub(exp(max(t.sub(land), 0).mul(-5))).mul(0.16);
        const axis = rnd.sub(0.5).normalize();
        const angle = air.mul(rnd.z.mul(7).add(2)).add(slide.mul(3));
        local.assign(spin(local as Vec3, axis as Vec3, angle as Float));
        n.assign(spin(n as Vec3, axis as Vec3, angle as Float));
        const y = piv.y.add(vy.mul(air)).sub(air.mul(air).mul(4.9));
        const out = dir.mul(push).add(side).mul(air.add(slide));
        p.assign(vec3(piv.x, y, piv.z).add(out).add(local));
        p.y.assign(max(p.y, base.add(0.015)));
      }).ElseIf(move.lessThan(2.5), () => {
        // Falls over around its foot and bounces once.
        const axis = vec3(dir.z, 0, dir.x.negate());
        const fall = float(1.1).add(a.w.mul(0.09));
        const lean = t.mul(t).mul(fall).mul(1.25);
        const bounce = sin(max(t.sub(1.06), 0).mul(9)).abs().mul(exp(max(t.sub(1.06), 0).mul(-4.5))).mul(0.12);
        const angle = min(lean, float(1.5).sub(bounce));
        const foot = vec3(piv.x, base, piv.z);
        const arm = p.sub(foot);
        p.assign(foot.add(spin(arm as Vec3, axis as Vec3, angle as Float)).add(dir.mul(min(t, 0.5).mul(a.w).mul(0.18))));
        p.y.assign(max(p.y, base.add(0.03).add(surf.w.mul(0.06))));
        n.assign(spin(n as Vec3, axis as Vec3, angle as Float));
      }).ElseIf(move.lessThan(3.5), () => {
        // Sheet metal folds down under the tank.
        const k = saturate(t.mul(5));
        const dent = fract(sin(dot(p, vec3(12.9, 78.2, 37.7))).mul(43758.5)).sub(0.5);
        const high = p.y.sub(base);
        const crushed = high.mul(mix(float(1), rnd.x.mul(0.16).add(0.34), k)).add(dent.mul(0.22).mul(k).mul(saturate(high)));
        const wide = mix(float(1), float(1.09), k);
        p.assign(vec3(piv.x.add(local.x.mul(wide)).add(dent.mul(0.2).mul(k)), base.add(crushed), piv.z.add(local.z.mul(wide)).add(dent.mul(0.16).mul(k))).add(dir.mul(min(t, 0.4).mul(a.w).mul(0.35))));
        n.assign(n.add(vec3(dent, dent.mul(1.7), dent.negate()).mul(k)).normalize());
      }).ElseIf(move.greaterThan(4.5).and(early.greaterThan(env.time)), () => {
        // The foot gives way on one side. The shaft leans over, bends, and breaks up where it lands.
        const high = piv.y.sub(base).toVar();
        const lean = min(t.mul(t).mul(0.085).add(t.mul(0.05)), float(1.62)).mul(saturate(high.div(9)).mul(0.22).add(0.78));
        const sink = min(t.mul(t).mul(0.5), float(3.2)).mul(saturate(high.div(4)));
        const across = piv.xyz.dot(dir).sub(a.w);
        const c = cos(lean);
        const s = sin(lean);
        const stand = high.sub(sink);
        // Once it lies there, the walls cave in.
        const cave = max(t.sub(3.7).sub(rnd.y.mul(0.35)), 0);
        const y = stand.mul(c).sub(across.mul(s)).sub(cave.mul(cave).mul(4.9));
        const out = across.mul(c).add(stand.mul(s));
        const heap = rnd.z.mul(rnd.z).mul(1.9).add(0.3);
        const hit = smoothstep(heap.add(1.2), heap, y);
        const spread = vec3(rnd.x.sub(0.5), 0, rnd.y.sub(0.5)).mul(4.4).mul(hit);
        const tilt = cross(vec3(0, 1, 0), dir);
        const turned = spin(local as Vec3, tilt as Vec3, lean as Float).toVar();
        const tumble = rnd.sub(0.5).normalize();
        turned.assign(spin(turned as Vec3, tumble as Vec3, hit.mul(rnd.x.sub(0.3)).mul(1.8) as Float));
        n.assign(spin(spin(n as Vec3, tilt as Vec3, lean as Float) as Vec3, tumble as Vec3, hit.mul(rnd.x.sub(0.3)).mul(1.8) as Float));
        p.assign(vec3(piv.x, base, piv.z).add(dir.mul(out.sub(across))).add(vec3(0, max(y, heap), 0)).add(spread).add(turned.mul(mix(vec3(1), vec3(0.8, 0.5, 0.8), hit))));
      }).Else(() => {
        // Storeys of a building drop, turn and break up on the heap.
        const heap = base.add(rnd.z.mul(1.1)).add(piv.y.sub(base).mul(0.05));
        const drop = max(piv.y.sub(heap), 0.05);
        const land = sqrt(drop.div(3.6));
        const f = saturate(t.div(land));
        const down = f.mul(f).mul(drop);
        const spread = vec3(rnd.x.sub(0.5), 0, rnd.y.sub(0.5)).mul(drop.mul(0.22).add(1.5)).mul(f);
        const angle = f.mul(f).mul(rnd.y.sub(0.35)).mul(1.9);
        const axis = vec3(rnd.z.sub(0.5), rnd.x.mul(0.3), rnd.y.sub(0.5)).normalize();
        const broken = smoothstep(0.75, 1, f);
        const small = local.mul(mix(vec3(1), vec3(0.72, 0.24, 0.72), broken));
        p.assign(vec3(piv.x, piv.y.sub(down), piv.z).add(spread).add(spin(small as Vec3, axis as Vec3, angle as Float)));
        n.assign(spin(n as Vec3, axis as Vec3, angle as Float));
      });
    });
    normalLocal.assign(n);
    return p;
  })();
  const burnt = b.y.greaterThan(3.5).select(float(0), b.z.mul(smoothstep(0, 2.5, env.time.sub(a.x))));
  const unglazed = b.y.sub(Move.Shatter).abs().lessThan(0.5).select(b.w, float(0));
  return { position: position as Vec3, burn: varying(burnt) as Float, unglazed: unglazed as Float };
}

/** Model that is copied into the city many times. */
export interface Template {
  geometry: THREE.BufferGeometry;
  /** True when each part flies off by itself. */
  loose: boolean;
}

/** Colour that is swapped for the paint of each copy. */
export const PAINT = 0xff00ff;

const CHUNK = 100;
/** Small parts are only drawn nearby, so their tiles are smaller. */
const NEAR_CHUNK = 50;

const emptyBin = (near: boolean) => ({ near, position: floats(), normal: signed(), color: bytes(), surf: bytes(), piv: floats(), index: counts() });
type Bin = ReturnType<typeof emptyBin>;

/** Corners and triangles of one part of a template. */
interface Share {
  corners: number[];
  index: number[];
  /** Filled when the first copy is made. */
  flat?: Float64Array;
}

/**
 * Sorts the triangles of a template into large parts and small fittings, such as mirrors,
 * bolts and twigs, and joins corners that are the same in every way.
 */
function split(g: THREE.BufferGeometry): { large: Share; small: Share } {
  const names = ['position', 'normal', 'color', 'surf', 'pivot', 'blink'].map((n) => g.getAttribute(n));
  const pos = names[0]!;
  // Everything about each corner in thousandths, side by side.
  const wide = names.reduce((n, a) => n + a.itemSize, 0);
  const all = new Float64Array(pos.count * wide);
  let from = 0;
  for (const a of names) {
    for (let i = 0; i < pos.count; i++) for (let k = 0; k < a.itemSize; k++) all[i * wide + from + k] = Math.round(a.getComponent(i, k) * 1000);
    from += a.itemSize;
  }
  const alike = (a: number, b: number, n: number): boolean => {
    for (let k = 0; k < n; k++) if (all[a * wide + k] !== all[b * wide + k]) return false;
    return true;
  };
  /** The different corners at each place, by a number made from the place. Different places may share one. */
  const spots = new Map<number, number[]>();
  const up: number[] = [];
  const find = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]!]!;
    return i;
  };
  const corner: number[] = [];
  const place: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const o = i * wide;
    const key = (Math.imul(all[o]!, 73856093) ^ Math.imul(all[o + 1]!, 19349663) ^ Math.imul(all[o + 2]!, 83492791)) | 0;
    let there = spots.get(key);
    if (!there) spots.set(key, (there = []));
    let p = -1;
    let c = -1;
    for (const k of there) {
      if (!alike(k, i, 3)) continue;
      p = place[k]!;
      if (!alike(k, i, wide)) continue;
      c = k;
      break;
    }
    if (p < 0) up.push((p = up.length));
    if (c < 0) there.push((c = i));
    place.push(p);
    corner.push(c);
  }
  const order = g.index ? Array.from(g.index.array) : corner.map((_, i) => i);
  // Triangles that share a corner belong to the same part.
  for (let i = 0; i < order.length; i += 3) {
    const a = find(place[order[i]!]!);
    up[find(place[order[i + 1]!]!)] = a;
    up[find(place[order[i + 2]!]!)] = a;
  }
  const box = new Map<number, number[]>();
  place.forEach((p, i) => {
    const r = find(p);
    let b = box.get(r);
    if (!b) box.set(r, (b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]));
    for (let k = 0; k < 3; k++) {
      const v = pos.getComponent(i, k);
      b[k] = Math.min(b[k]!, v);
      b[k + 3] = Math.max(b[k + 3]!, v);
    }
  });
  const little = new Map<number, boolean>();
  for (const [r, b] of box) {
    const size = [b[3]! - b[0]!, b[4]! - b[1]!, b[5]! - b[2]!].sort((x, y) => y - x);
    little.set(r, size[0]! < 0.6 || size[1]! < 0.12);
  }
  const large: Share = { corners: [], index: [] };
  const small: Share = { corners: [], index: [] };
  const given = new Map<number, number>();
  for (let i = 0; i < order.length; i += 3) {
    const share = little.get(find(place[order[i]!]!)) ? small : large;
    for (let k = 0; k < 3; k++) {
      const c = corner[order[i + k]!]!;
      let n = given.get(c);
      if (n === undefined) {
        given.set(c, (n = share.corners.length));
        share.corners.push(c);
      }
      share.index.push(n);
    }
  }
  return { large, small };
}

/** Numbers for each corner in `flatten`. */
const FLAT = 16;

/** The numbers of all corners in one row, ready to be copied many times. A red below zero stands for the paint of the copy. */
function flatten(g: THREE.BufferGeometry, corners: number[]): Float64Array {
  const [pos, nor, col, srf, blk, pvt] = ['position', 'normal', 'color', 'surf', 'blink', 'pivot'].map((n) => g.getAttribute(n)) as THREE.BufferAttribute[];
  const out = new Float64Array(corners.length * FLAT);
  corners.forEach((i, k) => {
    const [r, gr, b] = [col!.getX(i), col!.getY(i), col!.getZ(i)];
    const painted = r > 0.99 && gr < 0.01 && b > 0.99;
    // Square roots keep dark colours precise in eight bits.
    out.set([pos!.getX(i), pos!.getY(i), pos!.getZ(i), nor!.getX(i), nor!.getY(i), nor!.getZ(i),
      painted ? -1 : Math.sqrt(r) * 255, Math.sqrt(gr) * 255, Math.sqrt(b) * 255, Math.min(255, srf!.getZ(i) * 25),
      srf!.getX(i) * 255, srf!.getY(i) * 255, blk!.getX(i) * 16, pvt!.getX(i), pvt!.getY(i), pvt!.getZ(i)], k * FLAT);
  });
  return out;
}

/** Collects copies of templates, sorted into tiles of the map. */
export class PieceBins {
  private readonly bins = new Map<string, Bin>();
  private readonly shares = new Map<Template, { large: Share; small: Share }>();
  private readonly v = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly nm = new THREE.Matrix3();
  private readonly foot = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly tint = new THREE.Color();

  /** Adds a copy. A `little` one counts as a fitting as a whole. */
  place(t: Template, m: THREE.Matrix4, id: number, paint: number, rnd: number, little = false): void {
    let s = this.shares.get(t);
    if (!s) this.shares.set(t, (s = split(t.geometry)));
    this.foot.setFromMatrixPosition(m);
    this.nm.getNormalMatrix(m);
    this.tint.set(paint);
    if (s.large.index.length) this.copy(t, s.large, little, m, id, rnd);
    if (s.small.index.length) this.copy(t, s.small, true, m, id, rnd);
  }

  private copy(t: Template, share: Share, near: boolean, m: THREE.Matrix4, id: number, rnd: number): void {
    const { v, n, c, nm, tint, foot } = this;
    const size = near ? NEAR_CHUNK : CHUNK;
    const key = `${near},${Math.floor(foot.x / size)},${Math.floor(foot.z / size)}`;
    let bin = this.bins.get(key);
    if (!bin) this.bins.set(key, (bin = emptyBin(near)));
    const { loose } = t;
    const count = share.corners.length;
    const d = (share.flat ??= flatten(t.geometry, share.corners));
    const first = bin.position.length / 3;
    const list = bin.index.room(share.index.length);
    for (let i = 0; i < share.index.length; i++) list.data[list.at + i] = first + share.index[i]!;
    const position = bin.position.room(count * 3);
    const normal = bin.normal.room(count * 4);
    const color = bin.color.room(count * 4);
    const piv = bin.piv.room(count * 4);
    const surf = bin.surf.room(count * 4);
    const tr = Math.sqrt(tint.r) * 255;
    const tg = Math.sqrt(tint.g) * 255;
    const tb = Math.sqrt(tint.b) * 255;
    c.copy(foot);
    let last = -1;
    let part = rnd;
    for (let i = 0, o = 0, p = position.at, q = 0; i < count; i++, o += FLAT, p += 3, q += 4) {
      v.set(d[o]!, d[o + 1]!, d[o + 2]!).applyMatrix4(m);
      n.set(d[o + 3]!, d[o + 4]!, d[o + 5]!).applyMatrix3(nm).normalize();
      position.data[p] = v.x;
      position.data[p + 1] = v.y;
      position.data[p + 2] = v.z;
      normal.data[normal.at + q] = n.x * 127;
      normal.data[normal.at + q + 1] = n.y * 127;
      normal.data[normal.at + q + 2] = n.z * 127;
      normal.data[normal.at + q + 3] = 0;
      const painted = d[o + 6]! < 0;
      color.data[color.at + q] = painted ? tr : d[o + 6]!;
      color.data[color.at + q + 1] = painted ? tg : d[o + 7]!;
      color.data[color.at + q + 2] = painted ? tb : d[o + 8]!;
      color.data[color.at + q + 3] = d[o + 9]!;
      if (loose) {
        const id2 = d[o + 13]! * 7.1 + d[o + 14]! * 13.7 + d[o + 15]! * 3.3;
        if (id2 !== last) {
          last = id2;
          part = (Math.abs(Math.sin(id2 * 91.7 + rnd * 17)) * 43758.5) % 1;
          c.set(d[o + 13]!, d[o + 14]!, d[o + 15]!).applyMatrix4(m);
        }
      }
      piv.data[piv.at + q] = c.x;
      piv.data[piv.at + q + 1] = c.y;
      piv.data[piv.at + q + 2] = c.z;
      piv.data[piv.at + q + 3] = id;
      surf.data[surf.at + q] = d[o + 10]!;
      surf.data[surf.at + q + 1] = d[o + 11]!;
      surf.data[surf.at + q + 2] = d[o + 12]!;
      surf.data[surf.at + q + 3] = (loose ? part : rnd) * 255;
    }
  }

  build(material: THREE.Material): { large: THREE.Mesh[]; near: THREE.Mesh[] } {
    const out = { large: [] as THREE.Mesh[], near: [] as THREE.Mesh[] };
    for (const b of this.bins.values()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(b.position.done(), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(b.normal.done(), 4, true));
      g.setAttribute('color', new THREE.BufferAttribute(b.color.done(), 4, true));
      g.setAttribute('surf', new THREE.BufferAttribute(b.surf.done(), 4, true));
      g.setAttribute('piv', new THREE.BufferAttribute(b.piv.done(), 4));
      g.setIndex(new THREE.BufferAttribute(b.index.done(), 1));
      g.computeBoundingSphere();
      // Broken pieces may lie outside the tile.
      g.boundingSphere!.radius += 12;
      const mesh = new THREE.Mesh(g, material);
      mesh.castShadow = !b.near;
      mesh.receiveShadow = true;
      out[b.near ? 'near' : 'large'].push(mesh);
    }
    this.bins.clear();
    this.shares.clear();
    return out;
  }
}

/** Unpacks the colour that `place` squeezed into eight bits. */
export const unpackColour = (): { base: Vec3; glow: Float } => {
  const c = attribute<'vec4'>('color', 'vec4');
  return { base: c.xyz.mul(c.xyz) as Vec3, glow: c.w.mul(10.2) as Float };
};
