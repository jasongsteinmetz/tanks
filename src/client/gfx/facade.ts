// Walls of the large buildings. Windows, rooms behind them, brick and dirt are worked
// out in the shader, so a building needs very little geometry.

import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, cameraViewMatrix, dot, float, floor, fract, fwidth, int, length, max, min, mix, normalWorld, positionWorld, sign, sin, smoothstep, step, texture, uniformArray, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { bytes, floats, signed } from './grow.ts';
import { env } from './env.ts';
import { snowed } from './cover.ts';
import { movingPieces, type StateStore } from './pieces.ts';
import { KINDS, lattice, type Layout, type Panes, shards } from './panes.ts';
import { either, laid, later } from './photos.ts';
import type { Surfaces } from './textures.ts';

/** Surfaces beyond the building styles 0 to 7. */
export const Face = { Raw: 8, Roof: 9, Trim: 10, Iron: 11 } as const;

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;

// Window spacing, floor height, and half the size of a window.
const GRID = [[1.9, 3.6, 0.86, 1.5], [3, 3.1, 0.62, 0.82], [2.8, 3.4, 0.8, 0.9], [4, 5, 1.4, 0.5], [5, 3.2, 2.3, 0.7], [3, 2.8, 0.55, 0.65], [2.4, 3.5, 0.98, 1], [3, 3.4, 0.8, 0.9]];
/** Seeds are multiples of one part in this many. */
export const SEEDS = 64;
export const FLOOR = GRID.map((g) => g[1]!);
export const BAY = GRID.map((g) => g[0]!);
// Wall colour, and how much of it is brick.
const PAINT = [[0.045, 0.05, 0.058, 0], [0.105, 0.062, 0.045, 1], [0.1, 0.075, 0.058, 1], [0.08, 0.085, 0.085, 0], [0.12, 0.115, 0.105, 0], [0.12, 0.105, 0.085, 0.6], [0.125, 0.118, 0.105, 0], [0.12, 0.11, 0.1, 0]];
// Share of lit windows, glass share, and brightness of the rooms.
const LIFE = [[0.1, 1, 0.8, 0], [0.17, 0.97, 1, 0], [0.2, 0.96, 1, 0], [0.05, 0.6, 0.7, 0], [0, 0, 0, 0], [0.25, 0.9, 1, 0], [0.1, 0.97, 0.85, 0], [0.1, 0.9, 1, 0]];

const rows = (t: number[][]) => uniformArray<'vec4'>(t.map((r) => new THREE.Vector4(...(r as [number, number, number, number]))), 'vec4');

// Shops on the ground floor of most styles.
const SHOP = { w: 4.6, h: 3.9, up: -0.35, hu: 1.98, hv: 1.35 };
const SILL = 0.08;

export const facadeLayout: Layout = {
  has: (kind) => kind < 8 && LIFE[kind]![1]! > 0,
  loose: () => false,
  within(kind, u0, v0, u1, v1) {
    const [w, h, hu, hv] = GRID[kind] as [number, number, number, number];
    if (kind > 6 || Math.abs(kind - 3.5) < 1) return lattice(u0, v0, u1, v1, w, h, SILL, hu, hv);
    const shops = v0 < SHOP.h ? lattice(u0, v0, u1, Math.min(v1, SHOP.h - 0.01), SHOP.w, SHOP.h, SHOP.up, SHOP.hu, SHOP.hv) : [];
    return v1 > SHOP.h ? [...shops, ...lattice(u0, Math.max(v0, SHOP.h), u1, v1, w, h, SILL, hu, hv)] : shops;
  },
};

export function facadeMaterial(s: Surfaces, store: StateStore | null, panes: Panes): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  if (store) mat.positionNode = movingPieces(store).position;
  const w = varying(attribute<'vec4'>('wall', 'vec4'));
  const N = varying(attribute<'vec4'>('normal', 'vec4').xyz).normalize();
  const code = floor(w.z.add(0.5));
  const number = floor(code.add(0.5).div(KINDS));
  const kind = code.sub(number.mul(KINDS));
  const style = int(min(kind, 7));
  const grid = rows(GRID).element(style);
  const paint = rows(PAINT).element(style);
  const life = rows(LIFE).element(style);
  // The same number at every corner still differs by a hair from pixel to pixel, which would
  // give each pixel of a window its own idea of what is behind it.
  const seed = floor(w.w.mul(SEEDS).add(0.5)).div(SEEDS);
  const upright = step(abs(N.y), 0.5);
  const windowed = step(kind, 7.5).mul(upright);

  // Which window this is, and where in it, in metres from its middle.
  const street = step(w.y, 3.9).mul(step(kind, 6.5)).mul(step(abs(kind.sub(3.5)), 1).oneMinus());
  const size = mix(grid.xy, vec2(SHOP.w, SHOP.h), street);
  const half = mix(grid.zw, vec2(SHOP.hu, SHOP.hv), street);
  const cell = floor(w.xy.div(size));
  const q = w.xy.div(size).sub(cell).sub(0.5).mul(size).sub(vec2(0, mix(float(SILL), float(SHOP.up), street)));
  const h = fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9))).add(seed.mul(71.3)).add(street.mul(9.1))).mul(43758.5453));
  const aa = max(max(fwidth(w.x), fwidth(w.y)), 0.004);
  const outside = max(abs(q.x).sub(half.x), abs(q.y).sub(half.y));
  const opening = smoothstep(aa, aa.negate(), outside).mul(windowed).mul(step(h.y.mul(0.999), life.y));

  const shot = panes.broken(number as never, cell.x as never, cell.y as never).mul(windowed);

  // Follow the view through the opening: the reveal, the glass, then a room.
  const V = positionWorld.sub(cameraPosition).normalize();
  const T = vec3(N.z, 0, N.x.negate());
  const vt = vec3(dot(V, T), V.y, dot(V, N));
  const k = float(1).div(max(vt.z.negate(), 0.08));
  const g = q.add(vt.xy.mul(k).mul(0.24));
  const reveal = step(0, max(abs(g.x).sub(half.x), abs(g.y).sub(half.y)));
  const bar = max(smoothstep(0.045, 0.03, abs(g.x)), max(smoothstep(0.045, 0.03, abs(g.y.sub(half.y.mul(0.3)))), smoothstep(0.08, 0.06, min(half.x.sub(abs(g.x)), half.y.sub(abs(g.y))))));
  const edge = min(half.x.sub(abs(g.x)), half.y.sub(abs(g.y)));
  // A window that was shot out keeps its outer frame, with sharp bits of glass in it.
  const jagged = shards(edge as never, mix(g.x, g.y.add(9), step(half.x.sub(abs(g.x)), half.y.sub(abs(g.y)))) as never, h.x as never).mul(shot).mul(reveal.oneMinus());
  const frame = mix(bar.mul(street.oneMinus()), smoothstep(0.08, 0.06, edge), shot);
  const roomX = size.x.mul(0.5);
  const roomY = size.y.mul(0.48);
  const safe = (v: THREE.Node<'float'>) => sign(v.add(1e-5)).mul(max(abs(v), 1e-4));
  const tx = sign(vt.x.add(1e-5)).mul(roomX).sub(g.x).div(safe(vt.x));
  const ty = sign(vt.y.add(1e-5)).mul(roomY).sub(g.y).div(safe(vt.y));
  const tz = k.mul(4.4);
  const reach = max(min(tx, min(ty, tz)), 0);
  const inRoom = vec3(g.add(vt.xy.mul(reach)), reach.mul(max(vt.z.negate(), 0.08)));
  const bulb = inRoom.sub(vec3(h.z.sub(0.5).mul(roomX), roomY.mul(0.8), 2));
  const near = float(1).div(dot(bulb, bulb).mul(0.42).add(1));
  // Furniture along the walls, as dark blocks of different heights.
  const shelf = fract(sin(floor(inRoom.x.add(inRoom.z).mul(1.6)).mul(12.7).add(h.x.mul(311))).mul(43758.5));
  const low = step(inRoom.y, roomY.negate().add(shelf.mul(1.5).add(0.15))).mul(0.72);
  const cool = step(0.82, h.z);
  const tint = mix(mix(vec3(1, 0.62, 0.3), vec3(1, 0.78, 0.5), h.y), vec3(0.55, 0.78, 1), cool);
  const curtain = step(0.45, h.y).mul(smoothstep(half.x.mul(h.z.mul(0.8).add(0.1)), half.x.mul(h.z.mul(0.8).add(0.16)), abs(g.x)));
  // Somebody is still up there.
  const lean = sin(env.time.mul(0.35).add(h.x.mul(60))).mul(0.32);
  const pf = g.add(vt.xy.mul(k).mul(0.8));
  const body = step(abs(pf.x.sub(lean)), 0.21).mul(step(pf.y, 0.12)).max(step(length(pf.sub(vec2(lean, 0.3))), 0.14));
  const somebody = body.mul(step(0.86, fract(h.x.mul(17.3).add(h.z)))).mul(street.oneMinus());
  const stutter = step(0.12, h.y).max(step(0, sin(env.time.mul(9).add(h.x.mul(90))).add(sin(env.time.mul(23)))));
  const lit = step(h.x, life.x.mul(mix(float(1), float(0.12), env.dark)).mul(env.day.mul(-0.7).add(1)).mul(mix(float(1), float(0.5), street))).mul(stutter).mul(shot.mul(step(0.3, h.z)).oneMinus());
  const room = tint.mul(near).mul(float(1).sub(low)).mul(mix(float(1), float(0.45), curtain)).mul(float(1).sub(somebody.mul(0.96))).mul(life.z);

  const smashed = step(0.62, h.y).mul(step(lit, 0.5)).max(shot);
  const shutter = street.mul(step(0.42, h.x)).mul(step(lit, 0.5)).mul(shot.oneMinus());
  const slats = smoothstep(0.35, 0.65, fract(w.y.mul(7)));

  // The wall itself.
  const wallUv = vec2(w.x, w.y);
  const blotch = texture(s.noise, wallUv.mul(0.021).add(seed.mul(0.37)));
  const spots = texture(s.noise, wallUv.mul(0.16).add(seed));
  const runs = texture(s.noise, vec2(w.x.mul(0.32).add(seed), w.y.mul(0.018))).g;
  const brickN = texture(s.brick, wallUv.mul(vec2(1 / 1.5, 1)));
  const plasterN = texture(s.concrete, wallUv.mul(0.31));
  const brick = paint.w.mul(windowed).mul(smoothstep(0.42, 0.5, spots.r.mul(0.6).add(blotch.g.mul(0.5))));
  const hue = fract(seed.mul(vec3(3.17, 5.71, 7.93))).mul(0.45).add(0.78);
  const bare = mix(vec3(0.115, 0.108, 0.098), vec3(0.07, 0.066, 0.06), spots.b);
  const roofing = vec3(0.035, 0.034, 0.034).mul(spots.a.add(0.5));
  const trim = vec3(0.14, 0.13, 0.115);
  const iron = vec3(0.045, 0.04, 0.036);
  const is = (n: number) => step(abs(kind.sub(n)), 0.5);
  const plain = bare.mul(is(8)).add(roofing.mul(is(9))).add(trim.mul(is(10))).add(iron.mul(is(11)));
  const plaster = paint.xyz.mul(hue).mul(1.25);
  let wall: Vec3 = mix(plaster, paint.xyz.mul(hue).mul(brickN.w.mul(0.6).add(0.48)), brick) as Vec3;
  wall = mix(plain, wall, step(kind, 7.5)) as Vec3;
  // With photos: real brick, and concrete or plaster with its cracks and stains.
  const real = later(() => {
    const smooth = is(1).add(is(2)).add(is(5)).add(is(6)).add(is(7)).add(is(10)).clamp(0, 1).mul(brick.oneMinus());
    const flat = mix(plain, plaster, step(kind, 7.5)).mul(brick.oneMinus());
    const skin = laid(vec2(w.x.add(seed.mul(9)), w.y.negate()) as Vec2, spots.g as THREE.Node<'float'>, [
      { photo: 'brick', metres: 1.15, share: brick as THREE.Node<'float'>, colour: paint.xyz.mul(hue).mul(0.92) as Vec3, own: 0.3, rows: true, rough: 0.88 },
      { photo: 'plaster', metres: 2.6, share: smooth as THREE.Node<'float'>, colour: flat as Vec3, own: 0, bump: 1.2 },
      { photo: 'concrete', metres: 2.9, share: float(1).sub(brick).sub(smooth).clamp(0, 1) as THREE.Node<'float'>, colour: flat as Vec3, own: 0, rough: 0.85 },
    ]);
    return { ...skin, slope: vec2(skin.slope.x, skin.slope.y.negate()) as Vec2 };
  });
  wall = either('vec3', () => real().colour, wall);
  const soot = smoothstep(half.y.add(1.5), half.y, q.y).mul(step(half.y, q.y)).mul(smoothstep(half.x.add(0.25), half.x.mul(0.6), abs(q.x))).mul(step(0.8, fract(h.y.mul(7.7)))).mul(windowed);
  const drips = smoothstep(half.y.negate().sub(1.6), half.y.negate(), q.y).mul(step(q.y, half.y.negate())).mul(step(abs(q.x), half.x)).mul(windowed);
  const dirt = float(1).sub(runs.mul(0.42)).mul(float(1).sub(drips.mul(0.3).mul(runs))).mul(blotch.r.mul(0.5).add(0.62)).mul(float(1).sub(soot.mul(0.85)));
  const grounded = smoothstep(-0.4, 2.4, w.y).mul(0.45).add(0.55);
  const wallColour = wall.mul(dirt).mul(grounded);

  const hole = opening;
  const inner = mix(vec3(0.012, 0.013, 0.015), vec3(0.05, 0.047, 0.042), reveal);
  const pane = mix(mix(inner, vec3(0.16, 0.19, 0.2), jagged), vec3(0.05, 0.048, 0.044), frame.mul(reveal.oneMinus()));
  const shut = vec3(0.075, 0.072, 0.068).mul(slats.mul(0.55).add(0.5)).mul(hue).mul(spots.g.mul(0.6).add(0.6));
  mat.colorNode = mix(wallColour, mix(pane, shut, shutter), hole);
  const glassy = hole.mul(reveal.oneMinus()).mul(frame.oneMinus()).mul(shutter.oneMinus()).mul(smashed.oneMinus()).max(hole.mul(jagged).mul(frame.oneMinus()));
  const wet = smoothstep(0.45, 0.7, runs).mul(0.35).add(is(9).mul(0.4));
  mat.roughnessNode = mix(mix(either('float', () => real().rough, float(0.92)), float(0.5), wet).sub(is(11).mul(0.3)), mix(float(0.75), float(0.045), glassy), hole);
  mat.metalnessNode = is(11).mul(0.5).add(hole.mul(shutter).mul(0.4));
  const shine = hole.mul(reveal.oneMinus()).mul(shutter.oneMinus()).mul(frame.oneMinus()).mul(lit).mul(jagged.mul(0.55).oneMinus());
  mat.emissiveNode = room.mul(shine).mul(1.5).add(tint.mul(hole).mul(reveal).mul(lit).mul(0.05));

  const relief = either('vec2', () => real().slope.mul(1.1), mix(plasterN.xy, brickN.xy, brick).mul(2).sub(1).mul(mix(float(0.5), float(0.9), brick))).mul(float(1).sub(hole)) as Vec2;
  const slat = slats.sub(0.5).mul(hole).mul(shutter).mul(0.9);
  // Pieces that turned while falling keep their bumps but use the turned direction.
  const nw = store ? normalWorld : N;
  const n = nw.add(T.mul(relief.x).mul(upright)).add(vec3(0, 1, 0).mul(relief.y.add(slat)).mul(upright)).normalize();
  mat.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  snowed(mat, N.y, spots.g);
  return mat;
}

const emptyBin = () => ({ position: floats(), normal: signed(), wall: floats(), surf: bytes(), piv: floats() });
type FaceBinData = ReturnType<typeof emptyBin>;

const CHUNK = 100;

/** Six flags or kinds, one for each side of a box: +x, -x, +y, -y, +z, -z. -1 leaves the side out. */
export type Sides = readonly [number, number, number, number, number, number];

/** Collects wall faces, sorted into tiles of the map. */
export class FaceBins {
  private readonly bins = new Map<string, FaceBinData>();
  private readonly pieces: boolean;
  private bin!: FaceBinData;
  private id = 0;
  private pivot: [number, number, number] = [0, 0, 0];
  private rnd = 0;
  /** How black the next faces are from fire, up to 1. Only the village shows it. */
  soot = 0;

  private readonly panes: Panes;
  private x = 0;
  private z = 0;

  constructor(pieces: boolean, panes: Panes) {
    this.pieces = pieces;
    this.panes = panes;
  }

  /** Chooses where the next faces go, and which breakable thing they belong to. */
  at(x: number, z: number, id = 0): this {
    const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let bin = this.bins.get(key);
    if (!bin) this.bins.set(key, (bin = emptyBin()));
    this.bin = bin;
    this.x = x;
    this.z = z;
    this.id = id;
    return this;
  }

  piece(x: number, y: number, z: number, rnd: number): this {
    this.pivot = [x, y, z];
    this.rnd = rnd;
    return this;
  }

  /** Quad from four corners in counter-clockwise order. `uv` holds two numbers for each corner. */
  quad(p: readonly number[], n: readonly [number, number, number], uv: readonly number[], kind: number, seed: number): void {
    const b = this.bin;
    const turned = Math.round(seed * SEEDS) / SEEDS;
    const code = kind + this.panes.number(kind, this.x, this.z, n, turned) * KINDS;
    for (let i = 0; i < 4; i++) {
      b.position.push(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!);
      b.normal.push(n[0] * 127, n[1] * 127, n[2] * 127, 0);
      b.wall.push(uv[i * 2]!, uv[i * 2 + 1]!, code, turned);
      if (this.pieces) {
        b.surf.push(this.soot * 255, 0, 0, this.rnd * 255);
        b.piv.push(this.pivot[0], this.pivot[1], this.pivot[2], this.id);
      }
    }
  }

  /**
   * Upright box. Wall coordinates start at `ox`, `oy`, `oz` and are stretched by `su`
   * and `sv`, so that whole windows fit on each side.
   */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, sides: Sides, seed: number, map = { ox0: x0, ox1: x1, oy: y0, oz0: z0, oz1: z1, sx: 1, sz: 1, sv: 1 }): void {
    const { ox0, ox1, oy, oz0, oz1, sx, sz, sv } = map;
    const va = (y0 - oy) * sv;
    const vb = (y1 - oy) * sv;
    const [px, nx, py, ny, pz, nz] = sides;
    // Seen from outside, u always runs along (N.z, 0, -N.x).
    if (px >= 0) this.quad([x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1], [1, 0, 0], [(oz1 - z1) * sz, va, (oz1 - z0) * sz, va, (oz1 - z0) * sz, vb, (oz1 - z1) * sz, vb], px, seed);
    if (nx >= 0) this.quad([x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0], [-1, 0, 0], [(z0 - oz0) * sz, va, (z1 - oz0) * sz, va, (z1 - oz0) * sz, vb, (z0 - oz0) * sz, vb], nx, seed);
    if (pz >= 0) this.quad([x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1], [0, 0, 1], [(x0 - ox0) * sx, va, (x1 - ox0) * sx, va, (x1 - ox0) * sx, vb, (x0 - ox0) * sx, vb], pz, seed);
    if (nz >= 0) this.quad([x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0], [0, 0, -1], [(ox1 - x1) * sx, va, (ox1 - x0) * sx, va, (ox1 - x0) * sx, vb, (ox1 - x1) * sx, vb], nz, seed);
    if (py >= 0) this.quad([x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0], [0, 1, 0], [x0, z1, x1, z1, x1, z0, x0, z0], py, seed);
    if (ny >= 0) this.quad([x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1], [0, -1, 0], [x0, z0, x1, z0, x1, z1, x0, z1], ny, seed);
  }

  build(material: THREE.Material): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const b of this.bins.values()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(b.position.done(), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(b.normal.done(), 4, true));
      g.setAttribute('wall', new THREE.BufferAttribute(b.wall.done(), 4));
      if (this.pieces) {
        g.setAttribute('surf', new THREE.BufferAttribute(b.surf.done(), 4, true));
        g.setAttribute('piv', new THREE.BufferAttribute(b.piv.done(), 4));
      }
      // Two triangles for every four corners.
      const n = b.position.length / 12;
      const index = n * 4 > 65535 ? new Uint32Array(n * 6) : new Uint16Array(n * 6);
      for (let i = 0; i < n; i++) index.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
      g.setIndex(new THREE.BufferAttribute(index, 1));
      g.computeBoundingSphere();
      g.boundingSphere!.radius += this.pieces ? 12 : 0;
      this.panes.add(g);
      const mesh = new THREE.Mesh(g, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      out.push(mesh);
    }
    this.bins.clear();
    return out;
  }
}
