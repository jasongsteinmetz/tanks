// A map during a match: what stands on it, what is broken, and what blocks tanks, shells and
// views. Server and browser build the same one from the same seed, so only changes travel
// over the wire.

import { MapId } from './config.ts';
import type { Plan } from './layout.ts';
import { planOf } from './maps.ts';
import { clamp, noise2, smoothstep } from './math.ts';
import { type Sky, skyOf } from './sky.ts';
import { firstRuns, placeTram, TRAM, type TramLine } from './tram.ts';
import { type Building, type Deck, type FirePoint, type Hole, Kind, type Mound, type Patch, type Path, type Solid, type Spot, type SupplySpot } from './things.ts';

export * from './things.ts';

const CELL = 8;

/** Vehicles that stay lying in the way as flat metal. */
const FLATTENS = new Set<number>([Kind.Car, Kind.Van, Kind.Humvee, Kind.Bus, Kind.Tanker, Kind.Tram]);

export interface RayHit {
  t: number;
  /** Solid that was hit, or -1 for the ground. */
  id: number;
  nx: number;
  ny: number;
  nz: number;
}

export class World {
  readonly seed: number;
  readonly plan: Plan;
  readonly sky: Sky;
  readonly solids: Solid[] = [];
  readonly buildings: Building[] = [];
  readonly mounds: Mound[] = [];
  readonly decks: Deck[] = [];
  /** Streets and lanes, and the fields and yards around them. */
  readonly paths: Path[] = [];
  readonly patches: Patch[] = [];
  readonly holes: Hole[] = [];
  readonly fires: FirePoint[] = [];
  readonly supplies: SupplySpot[] = [];
  readonly commandSites: Spot[] = [];
  readonly spawns: [Spot[], Spot[]] = [[], []];
  /** The way out of a maze. Where there is one, the match is about reaching it. */
  exit: Spot | null = null;
  /** 0 while a solid stands, 1 once it is broken. */
  state = new Uint8Array(0);
  /** 0 standing, 1 and 2 damaged, 3 collapsed. */
  buildingState = new Uint8Array(0);

  /** Streetcars, which are solids that move, and their line. */
  readonly trams: Solid[] = [];
  readonly line: TramLine | null;

  /** Half the side of the map. */
  readonly half: number;
  private readonly across: number;
  private readonly origin: number;
  private cells: number[][] = [];
  private moundCells: number[][] = [];
  private seen = new Int32Array(0);
  private stamp = 0;

  /** Without a wish the map has its usual sky. */
  constructor(seed: number, map: MapId | Plan = MapId.Village, sky?: unknown) {
    this.seed = seed >>> 0;
    this.plan = typeof map === 'object' ? map : planOf(map);
    this.sky = skyOf(this.plan, sky);
    this.half = this.plan.half;
    this.across = Math.ceil((this.half * 2 + 40) / CELL);
    this.origin = -(this.across * CELL) / 2;
    this.plan.build(this);
    this.line = this.plan.tram?.() ?? null;
    if (this.line) for (const r of firstRuns(this.line)) {
      const s: Solid = { id: this.solids.length, kind: Kind.Tram, x: 0, z: 0, hx: TRAM.hx, hz: TRAM.hz, yaw: 0, sin: 0, cos: 1, y0: -60, y1: -59, building: -1, variant: this.trams.length };
      this.solids.push(s);
      this.trams.push(s);
      this.moveTram(this.trams.length - 1, r.u);
    }
    this.state = new Uint8Array(this.solids.length);
    this.buildingState = new Uint8Array(this.buildings.length);
    this.seen = new Int32Array(this.solids.length);
    this.index();
  }

  private index(): void {
    this.cells = Array.from({ length: this.across * this.across }, () => []);
    this.moundCells = Array.from({ length: this.across * this.across }, () => []);
    const put = (into: number[][], id: number, x: number, z: number, ex: number, ez: number): void => {
      const i0 = this.cellOf(x - ex);
      const i1 = this.cellOf(x + ex);
      const j1 = this.cellOf(z + ez);
      for (let j = this.cellOf(z - ez); j <= j1; j++) for (let i = i0; i <= i1; i++) into[j * this.across + i]!.push(id);
    };
    for (const s of this.solids) {
      if (s.kind === Kind.Tram) continue;
      const ex = Math.abs(s.cos) * s.hx + Math.abs(s.sin) * s.hz;
      const ez = Math.abs(s.sin) * s.hx + Math.abs(s.cos) * s.hz;
      put(this.cells, s.id, s.x, s.z, ex, ez);
    }
    this.mounds.forEach((m, i) => put(this.moundCells, i, m.x, m.z, Math.abs(m.cos) * m.hx + Math.abs(m.sin) * m.hz, Math.abs(m.sin) * m.hx + Math.abs(m.cos) * m.hz));
  }

  moveTram(i: number, u: number): void {
    placeTram(this.trams[i]!, this.line!, u, (x, z) => this.plan.height(x, z));
  }

  private cellOf(v: number): number {
    return clamp(Math.floor((v - this.origin) / CELL), 0, this.across - 1);
  }

  get map(): MapId {
    return this.plan.id;
  }

  /** Calls `fn` once for every standing solid whose cell touches the square around a point. */
  near(x: number, z: number, r: number, fn: (s: Solid) => void): void {
    const stamp = ++this.stamp;
    const i0 = this.cellOf(x - r);
    const i1 = this.cellOf(x + r);
    const j1 = this.cellOf(z + r);
    for (let j = this.cellOf(z - r); j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        for (const id of this.cells[j * this.across + i]!) {
          if (this.seen[id] === stamp || this.state[id]) continue;
          this.seen[id] = stamp;
          fn(this.solids[id]!);
        }
      }
    }
    for (const s of this.trams) if (!this.state[s.id] && Math.abs(s.x - x) < r + TRAM.hz && Math.abs(s.z - z) < r + TRAM.hz) fn(s);
  }

  /** Everything whose cell touches the square around a point, standing or broken. */
  around(x: number, z: number, r: number): Set<Solid> {
    const out = new Set<Solid>();
    const i1 = this.cellOf(x + r);
    const j1 = this.cellOf(z + r);
    for (let j = this.cellOf(z - r); j <= j1; j++) for (let i = this.cellOf(x - r); i <= i1; i++) for (const id of this.cells[j * this.across + i]!) out.add(this.solids[id]!);
    return out;
  }

  /** Ground including rubble, but not decks. */
  terrain(x: number, z: number): number {
    const h = this.plan.height(x, z);
    let top = 0;
    for (const i of this.moundCells[this.cellOf(z) * this.across + this.cellOf(x)]!) {
      const m = this.mounds[i]!;
      if (m.building >= 0 && this.buildingState[m.building]! < 3) continue;
      const edge = Math.min(m.hx, m.hz) * 0.75;
      const dx = x - m.x;
      const dz = z - m.z;
      const t = Math.min(m.hx - Math.abs(dx * m.cos - dz * m.sin), m.hz - Math.abs(dx * m.sin + dz * m.cos)) / edge;
      if (t <= 0) continue;
      const k = smoothstep(0, 1, t);
      top = Math.max(top, m.h * k * (0.8 + 0.4 * noise2(x / 5, z / 5, i)));
    }
    return h + top;
  }

  /** Height of the surface that carries something currently at height `y`. */
  ground(x: number, z: number, y: number): number {
    let best = this.terrain(x, z);
    for (const d of this.decks) {
      if (x < d.x0 || x > d.x1 || z < d.z0 || z > d.z1) continue;
      const h = d.ya + ((d.yb - d.ya) * (z - d.z0)) / (d.z1 - d.z0);
      if (h > best && h <= y + 1.3) best = h;
    }
    return best;
  }

  /** Like `ground`, with the flattened vehicles that a tank climbs over. */
  tread(x: number, z: number, y: number): number {
    const best = this.ground(x, z, y);
    let top = best;
    const climb = (s: Solid): void => {
      if (!FLATTENS.has(s.kind) || s.y0 > y + 1.3 || s.y0 < y - 3) return;
      const dx = x - s.x;
      const dz = z - s.z;
      const t = Math.min(s.hx - Math.abs(dx * s.cos - dz * s.sin), s.hz - Math.abs(dx * s.sin + dz * s.cos)) / 0.6;
      if (t > 0) top = Math.max(top, best + Math.min(0.38, (s.y1 - s.y0) * 0.26) * smoothstep(0, 1, t));
    };
    for (const id of this.cells[this.cellOf(z) * this.across + this.cellOf(x)]!) if (this.state[id]) climb(this.solids[id]!);
    for (const s of this.trams) if (this.state[s.id]) climb(s);
    return top;
  }

  /** First thing hit along a ray. The direction must have unit length. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, solidsOnly = false, skip?: (s: Solid) => boolean): RayHit | null {
    let best = solidsOnly ? max : this.rayGround(ox, oy, oz, dx, dy, dz, max);
    let hit: RayHit | null = best < max ? { t: best, id: -1, nx: 0, ny: 1, nz: 0 } : null;
    const stamp = ++this.stamp;
    let i = this.cellOf(ox);
    let j = this.cellOf(oz);
    const si = dx > 0 ? 1 : -1;
    const sj = dz > 0 ? 1 : -1;
    const ti = dx !== 0 ? CELL / Math.abs(dx) : Infinity;
    const tj = dz !== 0 ? CELL / Math.abs(dz) : Infinity;
    let ni = dx !== 0 ? (this.origin + (i + (dx > 0 ? 1 : 0)) * CELL - ox) / dx : Infinity;
    let nj = dz !== 0 ? (this.origin + (j + (dz > 0 ? 1 : 0)) * CELL - oz) / dz : Infinity;
    for (let entered = 0; entered <= best; ) {
      for (const id of this.cells[j * this.across + i]!) {
        if (this.seen[id] === stamp || this.state[id]) continue;
        this.seen[id] = stamp;
        const s = this.solids[id]!;
        if (skip?.(s)) continue;
        const h = rayBox(s, ox, oy, oz, dx, dy, dz, best);
        if (h) {
          best = h.t;
          hit = { ...h, id };
        }
      }
      if (ni < nj) {
        entered = ni;
        ni += ti;
        i += si;
      } else {
        entered = nj;
        nj += tj;
        j += sj;
      }
      if (i < 0 || j < 0 || i >= this.across || j >= this.across) break;
    }
    for (const s of this.trams) {
      if (this.state[s.id] || skip?.(s)) continue;
      const h = rayBox(s, ox, oy, oz, dx, dy, dz, best);
      if (!h) continue;
      best = h.t;
      hit = { ...h, id: s.id };
    }
    return hit;
  }

  private rayGround(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): number {
    // Decks are thin, so look for the crossing itself.
    let best = max;
    for (const d of this.decks) {
      const slope = (d.yb - d.ya) / (d.z1 - d.z0);
      const denom = dy - slope * dz;
      if (Math.abs(denom) < 1e-9) continue;
      const t = (d.ya + slope * (oz - d.z0) - oy) / denom;
      if (t <= 0 || t >= best) continue;
      const x = ox + dx * t;
      const z = oz + dz * t;
      if (x >= d.x0 && x <= d.x1 && z >= d.z0 && z <= d.z1) best = t;
    }
    // Above the highest hill and still climbing: the ground cannot be hit.
    let prev = 0;
    for (let t = 2.5; prev < best; t += 2.5) {
      const at = Math.min(t, best);
      const y = oy + dy * at;
      if (y > 18 && dy >= 0) return best;
      if (y < 18 && y < this.terrain(ox + dx * at, oz + dz * at)) {
        let lo = prev;
        let hi = at;
        for (let n = 0; n < 7; n++) {
          const mid = (lo + hi) / 2;
          if (oy + dy * mid < this.terrain(ox + dx * mid, oz + dz * mid)) hi = mid;
          else lo = mid;
        }
        return hi;
      }
      prev = at;
      if (at >= best) break;
    }
    return best;
  }

  /** True when nothing solid stands between two points. */
  clear(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    return len < 0.01 || !this.raycast(ax, ay, az, dx / len, dy / len, dz / len, len - 0.05);
  }
}


function rayBox(s: Solid, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): Omit<RayHit, 'id'> | null {
  const rx = ox - s.x;
  const rz = oz - s.z;
  // Local x is the box's left (cos, -sin) and local z its forward (sin, cos).
  const o = [rx * s.cos - rz * s.sin, oy, rx * s.sin + rz * s.cos];
  const d = [dx * s.cos - dz * s.sin, dy, dx * s.sin + dz * s.cos];
  const lo = [-s.hx, s.y0, -s.hz];
  const hi = [s.hx, s.y1, s.hz];
  let t0 = 0;
  let t1 = max;
  let axis = -1;
  for (let a = 0; a < 3; a++) {
    const da = d[a]!;
    const oa = o[a]!;
    if (Math.abs(da) < 1e-9) {
      if (oa < lo[a]! || oa > hi[a]!) return null;
      continue;
    }
    let near = (lo[a]! - oa) / da;
    let far = (hi[a]! - oa) / da;
    if (near > far) [near, far] = [far, near];
    if (near > t0) {
      t0 = near;
      axis = a;
    }
    if (far < t1) t1 = far;
    if (t0 > t1) return null;
  }
  if (axis < 0) return { t: 0, nx: -dx, ny: -dy, nz: -dz };
  const sign = d[axis]! > 0 ? -1 : 1;
  if (axis === 1) return { t: t0, nx: 0, ny: sign, nz: 0 };
  return axis === 0 ? { t: t0, nx: sign * s.cos, ny: 0, nz: -sign * s.sin } : { t: t0, nx: sign * s.sin, ny: 0, nz: sign * s.cos };
}
