// Windows that were shot out. Windows are only drawn, not built: the shader works them out
// from the coordinates on each wall. So every wall gets a number, and a small texture holds
// one bit for each of its windows.

import * as THREE from 'three/webgpu';
import { exp2, float, floor, ivec2, max, min, mod, step, textureLoad } from 'three/tsl';

type Float = THREE.Node<'float'>;

/** One window in wall coordinates: its column and row, its middle, and half its size. */
export interface Opening {
  i: number;
  j: number;
  u: number;
  v: number;
  hu: number;
  hv: number;
}

/** Where the windows of a surface are. It must agree with the shader that draws them. */
export interface Layout {
  has(kind: number): boolean;
  /** Loose panes are walls of their own. */
  loose(kind: number): boolean;
  /** All windows of a surface that reach into a part of the wall. */
  within(kind: number, u0: number, v0: number, u1: number, v1: number): Opening[];
}

/** Windows on a regular grid that reach into a part of the wall. */
export function lattice(u0: number, v0: number, u1: number, v1: number, w: number, h: number, up: number, hu: number, hv: number): Opening[] {
  const out: Opening[] = [];
  for (let j = Math.floor(v0 / h); j <= Math.floor(v1 / h); j++) {
    for (let i = Math.floor(u0 / w); i <= Math.floor(u1 / w); i++) {
      const o = { i, j, u: (i + 0.5) * w, v: (j + 0.5) * h + up, hu, hv };
      if (o.u + hu > u0 && o.u - hu < u1 && o.v + hv > v0 && o.v - hv < v1) out.push(o);
    }
  }
  return out;
}

/** A window that just broke, in world space. */
export interface Broken {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  /** Half its size in metres. */
  hw: number;
  hh: number;
}

/** Rows and columns of windows that one wall can have. Larger ones repeat. */
const SPAN = 32;
const WALLS_PER_ROW = 4;
/** The number of the wall is stored above the kind of surface. */
export const KINDS = 32;

export class Panes {
  readonly layout: Layout;
  readonly tex: THREE.DataTexture;
  private data: Uint8Array<ArrayBuffer>;
  private readonly numbers = new Map<string, number>();
  private next = 1;
  private readonly walls: { sphere: THREE.Sphere; position: ArrayLike<number>; normal: ArrayLike<number>; wall: ArrayLike<number>; quads: Uint32Array }[] = [];

  constructor(layout: Layout) {
    this.layout = layout;
    this.data = new Uint8Array(SPAN * WALLS_PER_ROW * 4);
    this.tex = new THREE.DataTexture(this.data, SPAN * WALLS_PER_ROW, 1);
  }

  /** Number of the wall that a face belongs to, or 0 without windows. */
  number(kind: number, x: number, z: number, n: readonly [number, number, number], seed: number): number {
    if (!this.layout.has(kind) || Math.abs(n[1]) > 0.5) return 0;
    if (this.layout.loose(kind)) return this.next++;
    const key = `${x.toFixed(1)},${z.toFixed(1)},${Math.round(n[0] * 20)},${Math.round(n[2] * 20)},${seed}`;
    let id = this.numbers.get(key);
    if (!id) this.numbers.set(key, (id = this.next++));
    return id;
  }

  /** A number for one more wall. */
  another(): number {
    return this.next++;
  }

  /** Remembers where the windows of a finished mesh are. */
  add(g: THREE.BufferGeometry): void {
    this.note(g.boundingSphere!, g.getAttribute('position').array, g.getAttribute('normal').array, g.getAttribute('wall').array);
  }

  /** The same for walls that are drawn in another way. Normals have four numbers, up to 127. */
  note(sphere: THREE.Sphere, position: ArrayLike<number>, normal: ArrayLike<number>, wall: ArrayLike<number>): void {
    const quads: number[] = [];
    for (let i = 0; i < wall.length; i += 16) if (wall[i + 2]! >= KINDS) quads.push(i / 4);
    if (quads.length) this.walls.push({ sphere, position, normal, wall, quads: new Uint32Array(quads) });
  }

  /** Makes room for all walls. Call it once, when they are known. */
  finish(): void {
    const rows = Math.ceil(this.next / WALLS_PER_ROW);
    this.data = new Uint8Array(SPAN * WALLS_PER_ROW * rows * 4);
    this.tex.image = { data: this.data, width: SPAN * WALLS_PER_ROW, height: rows };
    this.tex.needsUpdate = true;
  }

  /** Breaks the windows within `r` metres of a point, and returns those that were whole. `near` is how far from the wall the point may be. */
  smash(x: number, y: number, z: number, r: number, near = r): Broken[] {
    const out: Broken[] = [];
    const at = new THREE.Vector3(x, y, z);
    for (const w of this.walls) {
      if (w.sphere.distanceToPoint(at) > r) continue;
      const { position: p, normal: n, wall } = w;
      for (const q of w.quads) {
        const a = q * 3;
        const dx = x - p[a]!;
        const dy = y - p[a + 1]!;
        const dz = z - p[a + 2]!;
        if (dx * dx + dz * dz > 400 || dy < -r - 1 || dy > r + 12) continue;
        const nx = n[q * 4]! / 127;
        const ny = n[q * 4 + 1]! / 127;
        const nz = n[q * 4 + 2]! / 127;
        const off = dx * nx + dy * ny + dz * nz;
        if (off < -0.6 || off > near) continue;
        // Corners are stored in a circle. Two edges tell how wall coordinates run.
        const b = a + 3;
        const d = a + 9;
        const [ax, ay, az] = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!];
        const [bx, by, bz] = [p[d]! - p[a]!, p[d + 1]! - p[a + 1]!, p[d + 2]! - p[a + 2]!];
        const [aa, ab, bb] = [ax * ax + ay * ay + az * az, ax * bx + ay * by + az * bz, bx * bx + by * by + bz * bz];
        const det = aa * bb - ab * ab;
        if (det < 1e-9) continue;
        const o = q * 4;
        const [u0, v0] = [wall[o]!, wall[o + 1]!];
        const [ua, va, ub, vb] = [wall[o + 4]! - u0, wall[o + 5]! - v0, wall[o + 12]! - u0, wall[o + 13]! - v0];
        const turn = ua * vb - ub * va;
        if (Math.abs(turn) < 1e-9) continue;
        const [da, db] = [dx * ax + dy * ay + dz * az, dx * bx + dy * by + dz * bz];
        const s = (da * bb - db * ab) / det;
        const t = (db * aa - da * ab) / det;
        const u = u0 + s * ua + t * ub;
        const v = v0 + s * va + t * vb;
        // Metres for each step in wall coordinates.
        const mu = Math.sqrt(aa) / Math.hypot(ua, va);
        const mv = Math.sqrt(bb) / Math.hypot(ub, vb);
        const flat = Math.sqrt(Math.max(0.0025, r * r - Math.max(0, off) ** 2));
        const code = Math.round(wall[o + 2]!);
        const [ru, rv] = [flat / mu, flat / mv];
        const lo = [Math.max(u - ru, Math.min(u0, u0 + ua, u0 + ub)), Math.max(v - rv, Math.min(v0, v0 + va, v0 + vb))] as const;
        const hi = [Math.min(u + ru, Math.max(u0, u0 + ua, u0 + ub)), Math.min(v + rv, Math.max(v0, v0 + va, v0 + vb))] as const;
        if (lo[0] >= hi[0] || lo[1] >= hi[1]) continue;
        for (const e of this.layout.within(code % KINDS, lo[0], lo[1], hi[0], hi[1])) {
          if (Math.hypot(Math.max(0, Math.abs(u - e.u) - e.hu) * mu, Math.max(0, Math.abs(v - e.v) - e.hv) * mv) > flat) continue;
          if (!this.mark(Math.floor(code / KINDS), e.i, e.j)) continue;
          const [du, dv] = [e.u - u0, e.v - v0];
          const [es, et] = [(du * vb - dv * ub) / turn, (dv * ua - du * va) / turn];
          out.push({ x: p[a]! + es * ax + et * bx, y: p[a + 1]! + es * ay + et * by, z: p[a + 2]! + es * az + et * bz, nx, ny, nz, hw: e.hu * mu, hh: e.hv * mv });
        }
      }
    }
    if (out.length) this.tex.needsUpdate = true;
    return out;
  }

  /** Marks a window as broken. False if it already was. */
  private mark(wall: number, i: number, j: number): boolean {
    const c = ((i % SPAN) + SPAN) % SPAN;
    const at = (wall * SPAN + (((j % SPAN) + SPAN) % SPAN)) * 4 + (c >> 3);
    const bit = 1 << (c & 7);
    if (this.data[at]! & bit) return false;
    this.data[at]! |= bit;
    return true;
  }

  /** Puts all windows back. */
  mend(): void {
    this.data.fill(0);
    this.tex.needsUpdate = true;
  }

  /** In the shader: 1 for a broken window. */
  broken(wall: Float, i: Float, j: Float): Float {
    const at = wall.mul(SPAN).add(mod(j, SPAN));
    const wide = SPAN * WALLS_PER_ROW;
    const row = floor(at.add(0.5).div(wide));
    const cell = textureLoad(this.tex, ivec2(at.sub(row.mul(wide)).add(0.5) as never, row.add(0.5) as never));
    const c = mod(i, SPAN);
    const part = floor(c.add(0.5).div(8));
    const byte = cell.x.mul(step(part, 0.5)).add(cell.y.mul(step(part.sub(1).abs(), 0.5))).add(cell.z.mul(step(part.sub(2).abs(), 0.5))).add(cell.w.mul(step(2.5, part)));
    const bit = c.sub(part.mul(8));
    return step(0.75, mod(floor(floor(byte.mul(255).add(0.5)).div(exp2(floor(bit.add(0.5)))).add(0.001)), 2)) as Float;
  }
}

/** Jagged glass left in a broken window. `edge` is the distance to the frame and `along` runs along it. */
export function shards(edge: Float, along: Float, rnd: Float): Float {
  // Two rows of splinters, each leaning its own way, most of them short.
  const row = (rate: number, most: number, turn: number): Float => {
    const t = along.mul(rate).add(rnd.mul(37)).add(turn);
    const pick = floor(t).mul(12.9898).add(rnd.mul(78.2)).add(turn).sin().mul(43758.5).fract();
    const tip = pick.mul(7.3).fract().mul(0.7).add(0.15);
    const f = t.fract();
    return min(f.div(tip), float(1).sub(f).div(float(1).sub(tip))).mul(pick.mul(pick)).mul(most) as Float;
  };
  return step(edge, float(0.07).add(max(row(2.1, 0.62, 0), row(5.3, 0.24, 5)))) as Float;
}
