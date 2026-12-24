// Route finding for machines and computer-controlled players on a coarse grid.

import { clamp } from './math.ts';
import { RULES, type Solid, type World } from './world.ts';

const CELL = 4;
const BLOCKED = 255;
const MARGIN = 2.1;

export interface Point {
  x: number;
  z: number;
}

export class Nav {
  private readonly world: World;
  private readonly half: number;
  /** Cells along one side. */
  private readonly n: number;
  /** Cost of standing in each cell, or BLOCKED. */
  private cost = new Uint8Array(0);
  private wreck = new Uint8Array(0);
  private g = new Float32Array(0);
  private from = new Int32Array(0);
  private mark = new Int32Array(0);
  private closed = new Int32Array(0);
  private run = 0;
  private heap: number[] = [];
  private heapF: number[] = [];

  constructor(world: World) {
    this.world = world;
    this.half = world.half;
    this.n = Math.ceil((this.half * 2) / CELL);
    const all = this.n * this.n;
    this.cost = new Uint8Array(all);
    this.wreck = new Uint8Array(all);
    this.g = new Float32Array(all);
    this.from = new Int32Array(all);
    this.mark = new Int32Array(all);
    this.closed = new Int32Array(all);
    this.rebuild(0, 0, this.half);
  }

  private cell(v: number): number {
    return clamp(Math.floor((v + this.half) / CELL), 0, this.n - 1);
  }

  private centre(i: number): number {
    return (i + 0.5) * CELL - this.half;
  }

  /** Recomputes the cells around a point, for example after a building falls. */
  rebuild(x: number, z: number, r: number): void {
    const i1 = this.cell(x + r);
    const j1 = this.cell(z + r);
    for (let j = this.cell(z - r); j <= j1; j++) for (let i = this.cell(x - r); i <= i1; i++) this.cost[j * this.n + i] = this.measure(this.centre(i), this.centre(j));
  }

  private measure(x: number, z: number): number {
    const w = this.world;
    const y = w.ground(x, z, 1.5 + Math.max(0, w.terrain(x, z)));
    if (w.plan.deep(x, z, y)) return BLOCKED;
    let cost = 1 + w.plan.rough(x, z);
    let blocked = false;
    w.near(x, z, CELL / 2 + MARGIN, (s) => {
      if (blocked || s.y1 < y + 0.6 || s.y0 > y + 2.2) return;
      const gap = distance(s, x, z);
      if (RULES[s.kind]!.crush === Infinity) {
        if (gap < MARGIN) blocked = true;
        else if (gap < CELL / 2 + MARGIN) cost += 2;
      } else if (gap < 1.6) {
        cost += RULES[s.kind]!.crush > 1.5 ? 7 : 2;
      }
    });
    return blocked ? BLOCKED : Math.min(cost, 60);
  }

  /** Makes routes avoid a wreck, or stops them avoiding it. */
  setWreck(x: number, z: number, present: boolean): void {
    for (let j = this.cell(z - 3); j <= this.cell(z + 3); j++) for (let i = this.cell(x - 3); i <= this.cell(x + 3); i++) this.wreck[j * this.n + i]! += present ? 1 : -1;
  }

  open(x: number, z: number): boolean {
    return this.cost[this.cell(z) * this.n + this.cell(x)] !== BLOCKED;
  }

  /** Nearest open spot to a point. */
  snap(x: number, z: number): Point {
    const ci = this.cell(x);
    const cj = this.cell(z);
    for (let r = 0; r < 12; r++) {
      let best: Point | null = null;
      let bestD = Infinity;
      for (let j = Math.max(0, cj - r); j <= Math.min(this.n - 1, cj + r); j++) {
        for (let i = Math.max(0, ci - r); i <= Math.min(this.n - 1, ci + r); i++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || this.cost[j * this.n + i] === BLOCKED) continue;
          const d = (this.centre(i) - x) ** 2 + (this.centre(j) - z) ** 2;
          if (d < bestD) {
            bestD = d;
            best = { x: this.centre(i), z: this.centre(j) };
          }
        }
      }
      if (best) return best;
    }
    return { x, z };
  }

  /** Finds a route. Returns an empty list when there is none. */
  path(ax: number, az: number, bx: number, bz: number): Point[] {
    const a = this.snap(ax, az);
    const b = this.snap(bx, bz);
    const start = this.cell(a.z) * this.n + this.cell(a.x);
    const goal = this.cell(b.z) * this.n + this.cell(b.x);
    const gi = goal % this.n;
    const gj = (goal / this.n) | 0;
    const run = ++this.run;
    const estimate = (n: number): number => {
      const di = Math.abs((n % this.n) - gi);
      const dj = Math.abs(((n / this.n) | 0) - gj);
      return Math.max(di, dj) + 0.414 * Math.min(di, dj);
    };
    this.heap.length = 0;
    this.heapF.length = 0;
    this.g[start] = 0;
    this.from[start] = -1;
    this.mark[start] = run;
    this.pushHeap(start, estimate(start));
    while (this.heap.length) {
      const n = this.popHeap();
      if (n === goal) return this.trace(goal);
      if (this.closed[n] === run) continue;
      this.closed[n] = run;
      const i = n % this.n;
      const j = (n / this.n) | 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ni = i + di;
          const nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= this.n || nj >= this.n) continue;
          const m = nj * this.n + ni;
          const c = this.cost[m]!;
          if (c === BLOCKED || this.closed[m] === run) continue;
          // Never cut across the corner of a building.
          if (di && dj && (this.cost[j * this.n + ni] === BLOCKED || this.cost[nj * this.n + i] === BLOCKED)) continue;
          const g = this.g[n]! + (di && dj ? 1.414 : 1) * (c + (this.wreck[m] ? 25 : 0));
          if (this.mark[m] === run && g >= this.g[m]!) continue;
          this.mark[m] = run;
          this.g[m] = g;
          this.from[m] = n;
          this.pushHeap(m, g + estimate(m));
        }
      }
    }
    return [];
  }

  /** Metres to every cell from one place, along ways that tanks can take. */
  flood(x: number, z: number): Float32Array {
    const { n, cost } = this;
    const out = new Float32Array(n * n).fill(Infinity);
    const at = this.snap(x, z);
    const start = this.cell(at.z) * n + this.cell(at.x);
    this.heap.length = 0;
    this.heapF.length = 0;
    // Bad ground counts as farther, as it does for routes. The way itself is kept beside it.
    const effort = new Float32Array(n * n).fill(Infinity);
    effort[start] = out[start] = 0;
    this.pushHeap(start, 0);
    const done = new Uint8Array(n * n);
    while (this.heap.length) {
      const o = this.popHeap();
      if (done[o]) continue;
      done[o] = 1;
      const i = o % n;
      const j = (o / n) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const [ni, nj] = [i + di, j + dj];
        const m = nj * n + ni;
        if ((!di && !dj) || ni < 0 || nj < 0 || ni >= n || nj >= n || cost[m] === BLOCKED || done[m]) continue;
        if (di && dj && (cost[j * n + ni] === BLOCKED || cost[nj * n + i] === BLOCKED)) continue;
        const long = di && dj ? 1.414 : 1;
        const e = effort[o]! + long * cost[m]!;
        if (e >= effort[m]!) continue;
        effort[m] = e;
        out[m] = out[o]! + long * CELL;
        this.pushHeap(m, e);
      }
    }
    return out;
  }

  /** What `flood` says about a place. */
  reading(f: Float32Array, x: number, z: number): number {
    return f[this.cell(z) * this.n + this.cell(x)]!;
  }

  private trace(goal: number): Point[] {
    const cells: number[] = [];
    for (let n = goal; n >= 0; n = this.from[n]!) cells.push(n);
    cells.reverse();
    // Keep only the corners.
    const out: Point[] = [];
    for (let k = 0; k < cells.length; k++) {
      const prev = cells[k - 1];
      const next = cells[k + 1];
      if (prev !== undefined && next !== undefined && cells[k]! - prev === next - cells[k]!) continue;
      out.push({ x: this.centre(cells[k]! % this.n), z: this.centre((cells[k]! / this.n) | 0) });
    }
    return out;
  }

  private pushHeap(n: number, f: number): void {
    const { heap, heapF } = this;
    let i = heap.length;
    heap.push(n);
    heapF.push(f);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p]! <= f) break;
      heap[i] = heap[p]!;
      heapF[i] = heapF[p]!;
      i = p;
    }
    heap[i] = n;
    heapF[i] = f;
  }

  private popHeap(): number {
    const { heap, heapF } = this;
    const top = heap[0]!;
    const n = heap.pop()!;
    const f = heapF.pop()!;
    const len = heap.length;
    if (len) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= len) break;
        if (c + 1 < len && heapF[c + 1]! < heapF[c]!) c++;
        if (heapF[c]! >= f) break;
        heap[i] = heap[c]!;
        heapF[i] = heapF[c]!;
        i = c;
      }
      heap[i] = n;
      heapF[i] = f;
    }
    return top;
  }
}

function distance(s: Solid, x: number, z: number): number {
  const dx = x - s.x;
  const dz = z - s.z;
  const lx = Math.max(0, Math.abs(dx * s.cos - dz * s.sin) - s.hx);
  const lz = Math.max(0, Math.abs(dx * s.sin + dz * s.cos) - s.hz);
  return Math.hypot(lx, lz);
}
