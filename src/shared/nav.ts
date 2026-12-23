// Route finding for machines and computer-controlled players on a coarse grid.

import { clamp } from './math.ts';
import { HALF, RIVER, RULES, type Solid, type World } from './world.ts';

const CELL = 4;
const N = Math.ceil((HALF * 2) / CELL);
const BLOCKED = 255;
const MARGIN = 2.1;

export interface Point {
  x: number;
  z: number;
}

const cell = (v: number): number => clamp(Math.floor((v + HALF) / CELL), 0, N - 1);
const centre = (i: number): number => (i + 0.5) * CELL - HALF;

export class Nav {
  private readonly world: World;
  /** Cost of standing in each cell, or BLOCKED. */
  private readonly cost = new Uint8Array(N * N);
  private readonly wreck = new Uint8Array(N * N);
  private readonly g = new Float32Array(N * N);
  private readonly from = new Int32Array(N * N);
  private readonly mark = new Int32Array(N * N);
  private readonly closed = new Int32Array(N * N);
  private run = 0;
  private heap: number[] = [];
  private heapF: number[] = [];

  constructor(world: World) {
    this.world = world;
    this.rebuild(0, 0, HALF);
  }

  /** Recomputes the cells around a point, for example after a building falls. */
  rebuild(x: number, z: number, r: number): void {
    const i1 = cell(x + r);
    const j1 = cell(z + r);
    for (let j = cell(z - r); j <= j1; j++) for (let i = cell(x - r); i <= i1; i++) this.cost[j * N + i] = this.measure(centre(i), centre(j));
  }

  private measure(x: number, z: number): number {
    const w = this.world;
    const y = w.ground(x, z, 1.5 + Math.max(0, w.terrain(x, z)));
    if (z > RIVER.z0 - 2 && z < RIVER.z1 + 2 && y < -0.6) return BLOCKED;
    let cost = 1;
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
    for (let j = cell(z - 3); j <= cell(z + 3); j++) for (let i = cell(x - 3); i <= cell(x + 3); i++) this.wreck[j * N + i] = present ? 25 : 0;
  }

  open(x: number, z: number): boolean {
    return this.cost[cell(z) * N + cell(x)] !== BLOCKED;
  }

  /** Nearest open spot to a point. */
  snap(x: number, z: number): Point {
    const ci = cell(x);
    const cj = cell(z);
    for (let r = 0; r < 12; r++) {
      let best: Point | null = null;
      let bestD = Infinity;
      for (let j = Math.max(0, cj - r); j <= Math.min(N - 1, cj + r); j++) {
        for (let i = Math.max(0, ci - r); i <= Math.min(N - 1, ci + r); i++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || this.cost[j * N + i] === BLOCKED) continue;
          const d = (centre(i) - x) ** 2 + (centre(j) - z) ** 2;
          if (d < bestD) {
            bestD = d;
            best = { x: centre(i), z: centre(j) };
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
    const start = cell(a.z) * N + cell(a.x);
    const goal = cell(b.z) * N + cell(b.x);
    const gi = goal % N;
    const gj = (goal / N) | 0;
    const run = ++this.run;
    const estimate = (n: number): number => {
      const di = Math.abs((n % N) - gi);
      const dj = Math.abs(((n / N) | 0) - gj);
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
      const i = n % N;
      const j = (n / N) | 0;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ni = i + di;
          const nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
          const m = nj * N + ni;
          const c = this.cost[m]!;
          if (c === BLOCKED || this.closed[m] === run) continue;
          // Never cut across the corner of a building.
          if (di && dj && (this.cost[j * N + ni] === BLOCKED || this.cost[nj * N + i] === BLOCKED)) continue;
          const g = this.g[n]! + (di && dj ? 1.414 : 1) * (c + this.wreck[m]!);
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
      out.push({ x: centre(cells[k]! % N), z: centre((cells[k]! / N) | 0) });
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
