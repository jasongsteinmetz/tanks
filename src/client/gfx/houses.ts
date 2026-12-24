// Shapes of the village: houses with steep roofs, barns, the church and its tower. Every wall
// and roof comes in chunks that belong to a breakable part of the match and fly off with it.

import { MapId } from '../../shared/config.ts';
import { hashInt, Rng, smoothstep } from '../../shared/math.ts';
import { type Building, Kind, type Solid, Style, type World } from '../../shared/world.ts';
import type { FaceBins } from './facade.ts';
import { BAY, MIDDLE, NAVE, STOREY, Wall, WINDOW } from './timber.ts';

export type V3 = readonly [number, number, number];
/** Surface of the outer side, the inner side, and the edges. -1 leaves one out. */
type Coat = readonly [number, number, number];

/** A window with light behind it, in world space, with the direction it looks. */
export interface LitWindow {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  /** Solid it hangs on, or -1. */
  solid: number;
  building: number;
}

/** A place on a front wall where a sign may hang. */
export interface Front {
  building: Building;
  /** Middle of the wall above the door, in world space. */
  x: number;
  y: number;
  z: number;
  yaw: number;
  width: number;
  id: number;
}

/** Part of a wall that breaks as one. */
interface Span {
  u0: number;
  u1: number;
  id: number;
  solid: number;
}

const cross3 = (a: V3, b: V3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const minus = (a: V3, b: V3): [number, number, number] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Puts solids given in a building's own frame into the world. */
export class Mason {
  readonly f: FaceBins;
  /** Builds with fewer pieces, for a town full of houses. */
  lean = false;
  private readonly x: number;
  private readonly y: number;
  private readonly z: number;
  private readonly sin: number;
  private readonly cos: number;
  private readonly seed: number;
  private readonly r: Rng;

  constructor(f: FaceBins, at: { x: number; y: number; z: number; sin: number; cos: number }, seed: number, r: Rng) {
    this.f = f;
    this.x = at.x;
    this.y = at.y;
    this.z = at.z;
    this.sin = at.sin;
    this.cos = at.cos;
    this.seed = seed;
    this.r = r;
  }

  world(p: V3): [number, number, number] {
    return [this.x + p[0] * this.cos + p[2] * this.sin, this.y + p[1], this.z - p[0] * this.sin + p[2] * this.cos];
  }

  private face(a: V3, b: V3, c: V3, d: V3, kind: number, uv?: readonly number[]): void {
    if (kind < 0) return;
    let n = cross3(minus(b, a), minus(d, a));
    if (n[0] * n[0] + n[1] * n[1] + n[2] * n[2] < 1e-9) n = cross3(minus(c, b), minus(d, b));
    const len = Math.hypot(...n) || 1;
    const u: V3 = [n[0] / len, n[1] / len, n[2] / len];
    // Across the wall and up, the same way as in the shader.
    const flat = Math.hypot(u[0], u[2]);
    const t: V3 = flat < 0.05 ? [1, 0, 0] : [u[2] / flat, 0, -u[0] / flat];
    const map = uv ?? [a, b, c, d].flatMap((p) => [p[0] * t[0] + p[2] * t[2], flat < 0.05 ? p[2] : p[1]]);
    const w = (v: V3): [number, number, number] => [v[0] * this.cos + v[2] * this.sin, v[1], -v[0] * this.sin + v[2] * this.cos];
    this.f.quad([...this.world(a), ...this.world(b), ...this.world(c), ...this.world(d)], w(u), map, kind, this.seed);
  }

  /** Block between an outer and an inner face, each given from its lower left as seen from outside. */
  block(id: number, o: readonly [V3, V3, V3, V3], i: readonly [V3, V3, V3, V3], coat: Coat, uv?: readonly number[]): void {
    const mid = [0, 1, 2].map((k) => (o[0][k]! + o[1][k]! + o[2][k]! + o[3][k]! + i[0][k]! + i[1][k]! + i[2][k]! + i[3][k]!) / 8) as [number, number, number];
    this.f.at(this.x, this.z, id).piece(...this.world(mid), this.r.next());
    this.face(...o, coat[0], uv);
    this.face(i[1], i[0], i[3], i[2], coat[1], uv ? [uv[2]!, uv[3]!, uv[0]!, uv[1]!, uv[6]!, uv[7]!, uv[4]!, uv[5]!] : undefined);
    this.face(i[0], o[0], o[3], i[3], coat[2]);
    this.face(o[1], i[1], i[2], o[2], coat[2]);
    this.face(i[0], i[1], o[1], o[0], coat[2]);
    this.face(o[3], o[2], i[2], i[3], coat[2]);
  }

  /** Upright box, or one turned by a function that moves its corners. */
  box(id: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, kind: number, bend: (p: V3) => V3 = (p) => p): void {
    const o = [bend([x0, y0, z1]), bend([x1, y0, z1]), bend([x1, y1, z1]), bend([x0, y1, z1])] as const;
    const i = [bend([x0, y0, z0]), bend([x1, y0, z0]), bend([x1, y1, z0]), bend([x0, y1, z0])] as const;
    this.block(id, o, i, [kind, kind, kind]);
  }

  /** Flat picture on a wall, with coordinates from -1 to 1. */
  card(id: number, at: V3, right: V3, w: number, h: number, kind: number): void {
    const p = (a: number, b: number): V3 => [at[0] + right[0] * a * w, at[1] + b * h, at[2] + right[2] * a * w];
    this.f.at(this.x, this.z, id).piece(...this.world(at), this.r.next());
    this.face(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1), kind, [-1, -1, 1, -1, 1, 1, -1, 1]);
  }
}

/** Seen from outside, u runs along each wall from its left end. */
export function wallFrame(hx: number, hz: number, side: number): { width: number; at: (u: number, out: number, y: number) => V3; right: V3 } {
  switch (side) {
    case 0: return { width: hx * 2, at: (u, out, y) => [u - hx, y, hz + out], right: [1, 0, 0] };
    case 1: return { width: hz * 2, at: (u, out, y) => [hx + out, y, hz - u], right: [0, 0, -1] };
    case 2: return { width: hx * 2, at: (u, out, y) => [hx - u, y, -hz - out], right: [-1, 0, 0] };
    default: return { width: hz * 2, at: (u, out, y) => [-hx - out, y, u - hz], right: [0, 0, 1] };
  }
}

/** Parts of the match that make up each wall. */
export function spans(w: World, b: Building, entry: number): Span[][] {
  const out: Span[][] = [[], [], [], []];
  if (!b.hollow) return out.map((_, side) => [{ u0: 0, u1: (side % 2 ? b.hz : b.hx) * 2, id: entry, solid: -1 }]);
  for (let i = b.first; i < b.first + b.count; i++) {
    const s = w.solids[i]!;
    if (s.y0 > b.y + 1) continue;
    const dx = s.x - b.x;
    const dz = s.z - b.z;
    const a = dx * b.cos - dz * b.sin;
    const c = dx * b.sin + dz * b.cos;
    const side = s.hx > s.hz ? (c > 0 ? 0 : 2) : a > 0 ? 1 : 3;
    const u = [a + b.hx, b.hz - c, b.hx - a, c + b.hz][side]!;
    const half = Math.max(s.hx, s.hz);
    out[side]!.push({ u0: u - half, u1: u + half, id: i, solid: i });
  }
  return out;
}

/** Cuts a strip of wall with a sloping top into rows: whole ones, and a last one that ends in the slope. */
function rowsUnder(left: number, right: number, from: number, step: number, rows: number): [y0: number, left: number, right: number][] {
  const out: [number, number, number][] = [];
  let y = from;
  for (let j = 0; j < rows; j++) {
    const top = from + step * (j + 1);
    if (Math.min(left, right) < top - 0.02) break;
    out.push([y, top, top]);
    y = top;
  }
  if (Math.max(left, right) > y + 0.05) out.push([y, Math.max(y, left), Math.max(y, right)]);
  return out;
}

const odd = (width: number): number => Math.max(1, Math.round((width / BAY - 1) / 2)) * 2 + 1;

/** Builds one house. Returns its lit windows and its front for a sign. */
export function buildHouse(f: FaceBins, w: World, b: Building, blind?: readonly boolean[], trim: FaceBins = f): { lit: LitWindow[]; front: Front } {
  const r = new Rng(hashInt(b.seed, 22));
  const seed = r.int(64) / 64;
  const entry = w.solids.length + b.id;
  const m = new Mason(f, b, seed, r);
  // Small parts of intact houses are only drawn from nearby.
  const fine = blind && b.wear === 0 ? new Mason(trim, b, seed, r) : m;
  const lit: LitWindow[] = [];
  m.lean = blind !== undefined && b.wear === 0;
  const wreck = b.wear === 2;
  const barn = b.style === Style.Barn;
  const soot = wreck ? r.range(0.36, 0.8) : b.wear === 1 ? r.range(0.1, 0.42) : 0;
  const storeys = b.style === Style.Hall ? 2 : barn ? 1 : Math.max(1, Math.round(b.eaves / 2.75));
  const S = b.eaves / storeys;
  const { upper, lower } = coats(b, r, storeys, w.map);
  const jut = upper === Wall.Frame && storeys > 1 && r.chance(0.72) ? 0.2 : 0;
  const reach = (level: number): number => level * jut;
  const parts = spans(w, b, entry);
  const shutters = !barn && r.chance(0.74);
  const door = 1 + 2 * r.int(Math.max(1, (odd((b.front ? b.hz : b.hx) * 2) - 1) >> 1));
  let front: Front | null = null;

  for (let side = 0; side < 4; side++) {
    const wall = wallFrame(b.hx, b.hz, side);
    const n = odd(wall.width);
    const scale = barn ? 1 : (n * BAY) / wall.width;
    const gone = new Set<string>();
    const facing = side === b.front;
    // A side against the next house is never seen while both stand.
    const hidden = blind?.[side] === true && !b.hollow;
    const coarse = blind !== undefined && !b.hollow && b.wear === 0;
    // Damaged walls break along crooked lines. Neighbours share their corners.
    const crook = (u: number, y: number): readonly [number, number] => {
      if (!b.wear || u < 0.05 || u > wall.width - 0.05 || y < 0.1 || y > b.eaves - 0.1) return [u, y];
      const h = hashInt(Math.round(u * 50) * 4 + side, Math.round(y * 50), b.seed);
      const most = wreck ? 0.42 : 0.3;
      return [u + ((h & 1023) / 1023 - 0.5) * 2 * most, y + (((h >>> 10) & 1023) / 1023 - 0.5) * 2 * most];
    };
    for (const p of parts[side]!) {
      const cols = Math.max(1, Math.round((p.u1 - p.u0) / (hidden ? 6 : coarse ? 3 : blind ? 2.4 : 1.5)));
      // In a town only the walls around a hole show how thick they are.
      const holes = new Set<string>();
      const chance = (top: boolean, half: number): number => (wreck ? (top ? (half ? 0.4 : 0.14) : 0.03) : b.wear === 1 ? (top && half ? 0.06 : 0.025) : 0);
      if (blind && !b.hollow && b.wear) for (let level = 0; level < storeys; level++) for (let half = 0; half < 2; half++) for (let c = 0; c < cols; c++) if (r.chance(chance(level === storeys - 1, half))) holes.add(`${level * 2 + half},${c}`);
      const byHole = (row: number, c: number): boolean => [[0, 1], [0, -1], [1, 0], [-1, 0]].some(([dy, dx]) => holes.has(`${row + dy!},${c + dx!}`));
      for (let level = 0; level < storeys; level++) {
        const kind = barn ? Wall.Plank : level ? upper : lower;
        const out = reach(level);
        const halves = coarse || hidden ? 1 : 2;
        for (let half = 0; half < halves; half++) {
          const y0 = level === 0 && half === 0 ? -0.6 : (level + half / halves) * S;
          const y1 = (level + (half + 1) / halves) * S;
          for (let c = 0; c < cols; c++) {
            const u0 = p.u0 + ((p.u1 - p.u0) * c) / cols;
            const u1 = p.u0 + ((p.u1 - p.u0) * (c + 1)) / cols;
            // Burnt-out houses have lost much of their upper walls, others a piece here and there.
            const top = level === storeys - 1;
            const row = level * 2 + half;
            if (blind && !b.hollow ? holes.has(`${row},${c}`) : r.chance(chance(top, half))) {
              gone.add(`${Math.floor(((u0 + u1) / 2) * scale / BAY)},${level}`);
              continue;
            }
            f.soot = soot * (wreck ? 1 : smoothstep(0, 1, r.next()));
            // Chunks at the corners reach round them.
            const ea = u0 < 0.01 ? out : 0;
            const eb = u1 > wall.width - 0.01 ? out : 0;
            const t = b.hollow ? 0.38 : 0.5;
            const c4 = [crook(u0, y0), crook(u1, y0), crook(u1, y1), crook(u0, y1)] as const;
            const reachOut = [-ea, eb, eb, -ea] as const;
            const o = c4.map(([u, y], n) => wall.at(u + reachOut[n]!, out, y)) as unknown as [V3, V3, V3, V3];
            const i = c4.map(([u, y]) => wall.at(u, out - t, y)) as unknown as [V3, V3, V3, V3];
            m.block(p.id, o, i, coarse || hidden || (blind && !b.hollow && !byHole(row, c)) ? [kind, -1, -1] : [kind, barn ? Wall.Plank : Wall.Inside, Wall.Inside], c4.flatMap(([u, y], n) => [(u + reachOut[n]!) * scale, (y / S) * STOREY]));
          }
        }
      }
    }
    f.soot = soot;
    if (hidden && !facing) continue;
    if (barn) {
      // Posts at the corners and beside the gates.
      for (const p of parts[side]!) for (const u of [p.u0 + 0.12, p.u1 - 0.12]) m.block(p.id, corners(wall, u - 0.11, u + 0.11, 0.05, -0.5, b.eaves), corners(wall, u - 0.11, u + 0.11, -0.02, -0.5, b.eaves), [Wall.Beam, -1, Wall.Beam]);
      continue;
    }

    // Windows get sills and shutters, and the front gets a door.
    for (let level = 0; level < storeys; level++) {
      const out = reach(level);
      const kind = level ? upper : lower;
      if (kind > Wall.Gable) continue;
      for (let bay = 1; bay < n; bay += 2) {
        const u = ((bay + 0.5) * BAY) / scale;
        const p = parts[side]!.find((q) => u >= q.u0 && u < q.u1);
        if (!p || gone.has(`${bay},${level}`)) continue;
        const y = (level + WINDOW.y / STOREY) * S;
        const hy = (WINDOW.hy * S) / STOREY;
        const hx = WINDOW.hx / scale;
        const slab = (u0: number, u1: number, y0: number, y1: number, o0: number, o1: number, k: number): void => fine.block(p.id, corners(wall, u0, u1, out + o1, y0, y1), corners(wall, u0, u1, out + o0, y0, y1), [k, -1, k]);
        if (facing && level === 0 && bay === door) {
          slab(u - 0.78, u + 0.78, -0.4, 2.44, 0, 0.05, Wall.Beam);
          slab(u - 0.6, u + 0.6, 0.12, 2.24, 0.05, 0.08, Wall.Door);
          slab(u - 0.9, u + 0.9, -0.5, 0.14, 0, 0.62, Wall.Rough);
          if (!wreck && r.chance(0.5)) slab(u - 0.95, u + 0.95, 2.55, 2.68, 0, 0.75, Wall.Tiles);
          continue;
        }
        slab(u - hx - 0.1, u + hx + 0.1, y - hy - 0.09, y - hy, 0, 0.12, Wall.Beam);
        if (level === 0 && kind !== Wall.Frame) slab(u - hx - 0.12, u + hx + 0.12, y + hy, y + hy + 0.16, 0, 0.04, kind === Wall.Brick ? Wall.Ashlar : Wall.Beam);
        if (shutters && r.chance(wreck ? 0.35 : 0.88)) {
          for (const s of [-1, 1]) {
            if (r.chance(0.1)) continue;
            // Some hang by one hinge.
            const drop = r.chance(0.12) ? r.range(0.1, 0.22) : 0;
            const a = u + s * (hx + 0.02);
            const e = u + s * (hx + 0.43);
            const [u0, u1] = s < 0 ? [e, a] : [a, e];
            const lean = (uu: number): number => (Math.abs(uu - a) > 0.2 ? -drop : 0);
            const quad = (o: number): [V3, V3, V3, V3] => [wall.at(u0, out + o, y - hy + lean(u0)), wall.at(u1, out + o, y - hy + lean(u1)), wall.at(u1, out + o, y + hy + lean(u1)), wall.at(u0, out + o, y + hy + lean(u0))];
            fine.block(p.id, quad(0.075), quad(0.03), [Wall.Shutter, -1, Wall.Shutter]);
          }
        }
        if (!wreck && r.chance(b.hollow ? 0.03 : 0.07)) {
          const at = wall.at(u, out + 0.02, y);
          m.card(p.id, at, wall.right, hx, hy, Wall.Lit);
          const [x, wy, z] = m.world(wall.at(u, out + 0.5, y));
          const [bx, , bz] = m.world(at);
          lit.push({ x, y: wy, z, nx: (x - bx) / 0.48, nz: (z - bz) / 0.48, solid: p.solid, building: b.id });
        }
      }
      // Ends of the floor beams carry the storey that juts out.
      if (jut && level && (facing || side % 2 === 0)) {
        for (let u = 0.3; u < wall.width; u += 1.22) {
          const p = parts[side]!.find((q) => u >= q.u0 && u < q.u1);
          if (p) fine.block(p.id, corners(wall, u - 0.09, u + 0.09, out + 0.05, level * S - 0.24, level * S - 0.02), corners(wall, u - 0.09, u + 0.09, reach(level - 1), level * S - 0.24, level * S - 0.02), [Wall.Beam, -1, Wall.Beam]);
        }
      }
    }
    if (facing) {
      const u = wall.width / 2;
      const p = parts[side]!.find((q) => u >= q.u0 && u <= q.u1);
      if (p) {
        const [x, y, z] = m.world(wall.at(u, reach(Math.min(1, storeys - 1)) + 0.09, S + (storeys > 1 ? 0.32 : -0.24)));
        const [ox, , oz] = m.world(wall.at(u, 1, 0));
        const [ix, , iz] = m.world(wall.at(u, 0, 0));
        front = { building: b, x, y, z, yaw: Math.atan2(ox - ix, oz - iz), width: wall.width, id: p.id };
      }
    }
  }
  roof(m, w, b, r, soot, reach(storeys - 1), upper, entry);
  if (b.hollow) indoors(m, b, r, storeys, S, entry);
  else if (!blind || b.wear) floors(m, b, storeys, S, entry);
  f.soot = 0;
  return { lit, front: front ?? { building: b, x: b.x, y: b.y, z: b.z, yaw: 0, width: 0, id: entry } };
}

export function corners(wall: ReturnType<typeof wallFrame>, u0: number, u1: number, out: number, y0: number, y1: number): [V3, V3, V3, V3] {
  return [wall.at(u0, out, y0), wall.at(u1, out, y0), wall.at(u1, out, y1), wall.at(u0, out, y1)];
}

function coats(b: Building, r: Rng, storeys: number, map: MapId): { upper: number; lower: number } {
  switch (b.style) {
    case Style.Hall: return { upper: map === MapId.Rothenburg ? Wall.Stone : Wall.Frame, lower: Wall.Ashlar };
    case Style.Inn: return { upper: Wall.Frame, lower: Wall.Stone };
    case Style.Mill: return { upper: Wall.Frame, lower: Wall.Stone };
    case Style.Halt: return { upper: Wall.Brick, lower: Wall.Brick };
    case Style.Barn: return { upper: Wall.Plank, lower: Wall.Plank };
  }
  if (storeys === 1) {
    const k = r.next() < 0.55 ? Wall.Frame : r.chance(0.6) ? Wall.Plaster : Wall.Stone;
    return { upper: k, lower: k };
  }
  const roll = r.next();
  return { upper: r.chance(0.82) ? Wall.Frame : Wall.Plaster, lower: roll < 0.42 ? Wall.Plaster : roll < 0.68 ? Wall.Stone : roll < 0.78 ? Wall.Brick : Wall.Frame };
}

/** Point of the roof: `t` from 0 at the ridge to 1 at the eaves, `side` -1 or 1. */
function slope(b: Building, span: number, side: number, t: number, z: number, lift = 0): V3 {
  const over = 0.5;
  const rise = b.h - b.eaves;
  const x = t * (span + over);
  const past = Math.max(0, x - span);
  // Old ridges sag, and the last tiles before the gutter lie flatter.
  const sag = 0.16 * (1 - (z / b.hz) ** 2) * (1 - t * 0.7);
  return [side * x, b.h - (rise * Math.min(x, span)) / span - past * (rise / span) * 0.5 - sag + lift, z];
}

export function roof(m: Mason, w: World, b: Building, r: Rng, soot: number, jut: number, wall: number, entry: number, cover?: number): void {
  const wreck = b.wear === 2;
  const span = b.hx + jut;
  const rise = b.h - b.eaves;
  const end = b.hz + jut;
  const over = 0.38;
  const { f } = m;
  const loft = (z: number): number => (b.hollow && !wreck ? b.first + b.count - (z < 0 ? 2 : 1) : entry);
  const tiles = cover ?? (b.style === Style.Hall || b.style === Style.Mill ? Wall.Slate : Wall.Tiles);
  const length = Math.hypot(span + 0.5, rise);
  const cols = Math.max(3, Math.round((end * 2 + over * 2) / (m.lean ? 2.6 : 1.6)));
  const rows = b.h - b.eaves > 7 && !m.lean ? 4 : 3;
  const z = (i: number): number => -end - over + ((end + over) * 2 * i) / cols;
  if (!wreck) {
    // A shell went through the roof here.
    const hurt = b.wear === 1 ? { z: r.range(-0.6, 0.6) * end, t: r.range(0.2, 0.8), side: r.chance(0.5) ? 1 : -1, r: r.range(1.3, 2.6) } : null;
    for (const side of [-1, 1]) {
      for (let i = 0; i < cols; i++) {
        for (let j = 0; j < rows; j++) {
          const t0 = j / rows;
          const t1 = (j + 1) / rows;
          const mid = (z(i) + z(i + 1)) / 2;
          if (hurt && side === hurt.side && Math.hypot(mid - hurt.z, ((t0 + t1) / 2 - hurt.t) * length) < hurt.r) continue;
          if (cover === undefined && r.chance(b.wear === 1 ? 0.035 : 0.004)) continue;
          f.soot = soot * r.next();
          // Seen from outside, the left end is at the larger z on the +x side.
          const [za, zb] = side > 0 ? [z(i + 1), z(i)] : [z(i), z(i + 1)];
          const o = [slope(b, span, side, t1, za, 0.12), slope(b, span, side, t1, zb, 0.12), slope(b, span, side, t0, zb, 0.12), slope(b, span, side, t0, za, 0.12)] as const;
          const n = [slope(b, span, side, t1, za), slope(b, span, side, t1, zb), slope(b, span, side, t0, zb), slope(b, span, side, t0, za)] as const;
          const uv = (zz: number, t: number): [number, number] => [side > 0 ? -zz : zz, (1 - t) * length];
          const rim = i === 0 || i === cols - 1 || j === rows - 1;
          m.block(loft(mid), o, n, [tiles, m.lean && !rim ? -1 : Wall.Board, rim ? Wall.Beam : -1], [...uv(za, t1), ...uv(zb, t1), ...uv(zb, t0), ...uv(za, t0)]);
        }
      }
    }
    f.soot = soot * 0.5;
    for (let i = 0; i < cols; i++) {
      const top = (zz: number): number => slope(b, span, 1, 0, zz)[1];
      const [za, zb] = [z(i), z(i + 1)];
      const cap = (dx: number, dy: number, zz: number): V3 => [dx, top(zz) + dy, zz];
      m.block(loft((za + zb) / 2), [cap(0.2, 0.06, zb), cap(0.2, 0.06, za), cap(0, 0.23, za), cap(0, 0.23, zb)], [cap(-0.2, 0.06, zb), cap(-0.2, 0.06, za), cap(0, 0.23, za), cap(0, 0.23, zb)], [tiles, tiles, -1]);
    }
  }
  // Rafters, which show through the holes and stay behind after a fire.
  if (b.wear > 0) {
    f.soot = Math.max(soot, 0.2);
    for (let zz = -end + 0.5; zz < end; zz += 1.45) {
      for (const side of [-1, 1]) {
        if (wreck && r.chance(0.62)) continue;
        const upto = wreck ? r.range(0.05, 0.7) : 0.02;
        const at = (t: number, dz: number, dy: number): V3 => slope(b, span - 0.1, side, t, zz + dz, dy - 0.08);
        const [a, c] = side > 0 ? [0.07, -0.07] : [-0.07, 0.07];
        m.block(wreck ? entry : loft(zz), [at(0.92, a, 0), at(0.92, c, 0), at(upto, c, 0), at(upto, a, 0)], [at(0.92, a, -0.18), at(0.92, c, -0.18), at(upto, c, -0.18), at(upto, a, -0.18)], [Wall.Beam, Wall.Beam, Wall.Beam]);
      }
    }
  }

  // The walls below the roof at both ends.
  const gable = wall === Wall.Frame ? Wall.Gable : wall;
  const levels = rise > 7 ? 4 : 3;
  const columns = levels * 2;
  for (const g of [1, -1]) {
    const under = (x: number): number => slope(b, span, 1, Math.abs(x) / (span + 0.5), 0)[1] - 0.02;
    let ragged = 1;
    for (let i = 0; i < columns; i++) {
      const x0 = -span + (span * 2 * i) / columns;
      const x1 = -span + (span * 2 * (i + 1)) / columns;
      if (wreck) ragged = r.chance(0.3) ? r.range(0, 0.3) : r.range(0.35, 1);
      const cap = (x: number): number => b.eaves + (under(x) - b.eaves) * ragged;
      for (const [y0, a, c] of rowsUnder(cap(x0), cap(x1), b.eaves, rise / levels, levels)) {
        f.soot = soot;
        const zz = g * end;
        const back = g * (end - 0.28);
        const [l, rr, hl, hr] = g > 0 ? [x0, x1, a, c] : [x1, x0, c, a];
        const u = (x: number): number => (MIDDLE + 0.5) * BAY + g * x;
        const v = (y: number): number => y - b.eaves;
        m.block(wreck ? entry : loft(zz), [[l, y0, zz], [rr, y0, zz], [rr, hr, zz], [l, hl, zz]], [[l, y0, back], [rr, y0, back], [rr, hr, back], [l, hl, back]], [gable, m.lean ? -1 : wall === Wall.Plank ? Wall.Plank : Wall.Inside, wreck ? Wall.Inside : -1],
          [u(l), v(y0), u(rr), v(y0), u(rr), v(hr), u(l), v(hl)]);
      }
    }
    if (wreck) continue;
    // Boards along the edge of the roof, and a hatch for hay.
    for (const side of [-1, 1]) {
      for (let j = 0; j < 2; j++) {
        const at = (t: number, dy: number, out: number): V3 => {
          const p = slope(b, span, side, t, 0, dy);
          return [p[0], p[1], g * (end + over + out)];
        };
        const [t0, t1] = [j / 2, (j + 1) / 2];
        const [l, rr] = side * g > 0 ? [t0, t1] : [t1, t0];
        m.block(loft(g), [at(l, -0.2, 0.03), at(rr, -0.2, 0.03), at(rr, 0.1, 0.03), at(l, 0.1, 0.03)], [at(l, -0.2, -0.05), at(rr, -0.2, -0.05), at(rr, 0.1, -0.05), at(l, 0.1, -0.05)], [Wall.Beam, Wall.Beam, Wall.Beam]);
      }
    }
    if (b.style === Style.Barn) m.box(loft(g), -0.75, 0.75, b.eaves + 0.5, b.eaves + 2.1, g > 0 ? end : -end - 0.07, g > 0 ? end + 0.07 : -end, Wall.Door);
  }

  f.soot = soot;
  if (b.style !== Style.Barn && b.style !== Style.Hall) {
    const side = r.chance(0.5) ? 1 : -1;
    const cx = side * span * r.range(0.12, 0.3);
    const cz = r.range(0.25, 0.7) * (r.chance(0.5) ? 1 : -1) * b.hz;
    const top = b.h + (wreck ? r.range(-1.6, 0.4) : 1);
    // After a fire the chimney stands alone, from the floor up.
    const from = wreck ? 0 : slope(b, span, 1, Math.abs(cx) / (span + 0.5), cz)[1] - 0.6;
    const n = Math.max(1, Math.round((top - from) / 1.3));
    for (let i = 0; i < n; i++) m.box(wreck ? entry : loft(cz), cx - 0.36, cx + 0.36, from + ((top - from) * i) / n, from + ((top - from) * (i + 1)) / n, cz - 0.46, cz + 0.46, Wall.Chimney);
    if (!wreck) m.box(loft(cz), cx - 0.46, cx + 0.46, top, top + 0.12, cz - 0.56, cz + 0.56, Wall.Ashlar);
  }
  if (!wreck && [Style.Townhouse, Style.Inn, Style.Hall].includes(b.style as never)) dormers(m, b, r, span, tiles, loft);
}

/** Small roofed windows on the slopes. */
function dormers(m: Mason, b: Building, r: Rng, span: number, tiles: number, loft: (z: number) => number): void {
  const n = b.hz > 8 ? 3 : r.chance(0.7) ? 1 : 2;
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const zc = n === 1 ? 0 : (-0.62 + (1.24 * i) / (n - 1)) * b.hz;
      const low = slope(b, span, side, 0.7, zc);
      const h = 1.25;
      const back = slope(b, span, side, 0.7 - h / (b.h - b.eaves), zc);
      const x = Math.abs(low[0]) + 0.05;
      const xb = Math.abs(back[0]) - 0.4;
      const y = low[1] - 0.1;
      const id = loft(zc);
      const s = side;
      const p = (xx: number, yy: number, dz: number): V3 => [s * xx, yy, zc + dz * s];
      // Front and cheeks.
      m.block(id, [p(x, y, 0.75), p(x, y, -0.75), p(x, y + h, -0.75), p(x, y + h, 0.75)], [p(xb, y, 0.75), p(xb, y, -0.75), p(xb, y + h, -0.75), p(xb, y + h, 0.75)], [Wall.Plaster, -1, Wall.Slate], [5, 3.1, 5.4, 3.1, 5.4, 3.5, 5, 3.5]);
      m.card(id, p(x + 0.02, y + 0.62, 0), [0, 0, -s], 0.45, 0.44, Wall.Pane);
      // Two little slopes meeting in a ridge.
      for (const d of [-1, 1]) {
        const e = (xx: number, dz: number, dy: number): V3 => p(xx, y + h + dy, dz);
        const o: [V3, V3, V3, V3] = d > 0 ? [e(xb, 0.95, -0.08), e(x + 0.25, 0.95, -0.08), e(x + 0.25, 0, 0.62), e(xb, 0, 0.62)] : [e(x + 0.25, -0.95, -0.08), e(xb, -0.95, -0.08), e(xb, 0, 0.62), e(x + 0.25, 0, 0.62)];
        const under = o.map((q) => [q[0], q[1] - 0.09, q[2]] as const) as unknown as [V3, V3, V3, V3];
        m.block(id, o, under, [tiles, Wall.Board, Wall.Beam], [0, 0, x - xb, 0, x - xb, 1.1, 0, 1.1]);
      }
      m.block(id, [p(x, y + h, 0.75), p(x, y + h, -0.75), p(x, y + h + 0.5, 0), p(x, y + h + 0.5, 0)], [p(x - 0.1, y + h, 0.75), p(x - 0.1, y + h, -0.75), p(x - 0.1, y + h + 0.5, 0), p(x - 0.1, y + h + 0.5, 0)], [Wall.Beam, -1, -1]);
    }
  }
}

/** Beams and boards of the upper floor in a house that a tank can enter. */
function indoors(m: Mason, b: Building, r: Rng, storeys: number, S: number, entry: number): void {
  const wreck = b.wear === 2;
  if (storeys > 1) {
    for (let z = -b.hz + 0.7; z < b.hz - 0.3; z += 1.3) {
      if (r.chance(wreck ? 0.6 : 0.08)) continue;
      // Burnt beams have broken and hang down at one end.
      const hang = wreck && r.chance(0.5) ? r.range(0.6, 1.7) : 0;
      const reach = hang ? r.range(-0.2, 0.7) : 1;
      m.box(entry, -b.hx + 0.3, reach * (b.hx - 0.3), S - 0.26, S - 0.05, z - 0.09, z + 0.09, Wall.Beam, (p) => (p[0] > 0 || (hang && p[0] > -b.hx + 1) ? [p[0], p[1] - hang, p[2]] : p));
    }
    if (!wreck) {
      const nx = 3;
      const nz = 4;
      for (let i = 0; i < nx; i++) {
        for (let k = 0; k < nz; k++) {
          if (r.chance(b.wear === 1 ? 0.45 : 0.16)) continue;
          const x = -b.hx + 0.35 + ((b.hx * 2 - 0.7) * i) / nx;
          const z = -b.hz + 0.35 + ((b.hz * 2 - 0.7) * k) / nz;
          m.box(entry, x, x + (b.hx * 2 - 0.7) / nx, S - 0.05, S, z, z + (b.hz * 2 - 0.7) / nz, Wall.Board);
        }
      }
    }
  } else if (b.style === Style.Barn && !wreck) {
    for (let z = -b.hz + 2.4; z < b.hz - 1; z += 3.4) {
      m.box(entry, -b.hx + 0.2, b.hx - 0.2, b.eaves - 0.28, b.eaves - 0.04, z - 0.1, z + 0.1, Wall.Beam);
      for (const s of [-1, 1]) m.box(entry, s * (b.hx - 0.5) - 0.1, s * (b.hx - 0.5) + 0.1, 0, b.eaves - 0.28, z - 0.1, z + 0.1, Wall.Beam);
    }
  }
}

/** Floors inside a house that falls as a whole, so that holes do not show an empty shell. */
function floors(m: Mason, b: Building, storeys: number, S: number, entry: number): void {
  for (let level = 1; level <= storeys; level++) {
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 4; k++) {
        const x = -b.hx + 0.5 + ((b.hx * 2 - 1) * i) / 3;
        const z = -b.hz + 0.5 + ((b.hz * 2 - 1) * k) / 4;
        m.box(entry, x, x + (b.hx * 2 - 1) / 3, level * S - 0.24, level * S, z, z + (b.hz * 2 - 1) / 4, Wall.Board);
      }
    }
  }
}

/** The church: high walls with tall windows between buttresses, under a slate roof. */
export function buildChurch(f: FaceBins, w: World, b: Building): void {
  const r = new Rng(hashInt(b.seed, 24));
  const entry = w.solids.length + b.id;
  const m = new Mason(f, b, 0.6, r);
  const rows = 5;
  for (let side = 0; side < 4; side++) {
    const wall = wallFrame(b.hx, b.hz, side);
    const long = side % 2 === 1;
    const n = Math.max(1, Math.round(wall.width / NAVE));
    const scale = (n * NAVE) / wall.width;
    const cols = long ? n * 2 : 8;
    for (let c = 0; c < cols; c++) {
      const u0 = (wall.width * c) / cols;
      const u1 = (wall.width * (c + 1)) / cols;
      for (let j = 0; j < rows; j++) {
        const y0 = j ? (b.eaves * j) / rows : -1;
        const y1 = (b.eaves * (j + 1)) / rows;
        f.soot = b.wear ? r.next() * 0.3 : 0;
        m.block(entry, corners(wall, u0, u1, 0, y0, y1), corners(wall, u0, u1, -0.7, y0, y1), [long ? Wall.Nave : Wall.Ashlar, Wall.Inside, Wall.Inside], [u0 * scale, y0, u1 * scale, y0, u1 * scale, y1, u0 * scale, y1]);
      }
    }
    if (!long) continue;
    for (let i = 0; i <= n; i++) {
      const u = (wall.width * i) / n;
      const at = (hh: number, o0: number): void => m.block(entry, corners(wall, u - 0.42, u + 0.42, o0, hh, hh + 3.2), corners(wall, u - 0.42, u + 0.42, 0, hh, hh + 3.2 + (o0 < 0.9 ? 0.6 : 0)), [Wall.Ashlar, -1, Wall.Ashlar]);
      at(-0.6, 1.15);
      at(2.6, 0.8);
      at(5.2, 0.45);
    }
    // Cornice below the gutter.
    for (let c = 0; c < cols; c++) m.block(entry, corners(wall, (wall.width * c) / cols, (wall.width * (c + 1)) / cols, 0.22, b.eaves - 0.35, b.eaves), corners(wall, (wall.width * c) / cols, (wall.width * (c + 1)) / cols, 0, b.eaves - 0.35, b.eaves), [Wall.Ashlar, -1, Wall.Ashlar]);
  }
  f.soot = 0;
  roof(m, w, b, r, b.wear ? 0.3 : 0, 0, Wall.Ashlar, entry);
  // Round window in the free gable.
  m.card(entry, [0, b.eaves + 2.2, -b.hz - 0.02], [-1, 0, 0], 1.1, 1.1, Wall.Clock);
  for (const s of [-1, 1]) m.box(entry, s * 0.05 - 0.75, s * 0.05 + 0.75, -0.4, 3, -b.hz - 0.12, -b.hz, Wall.Door);
  floors(m, b, 2, b.eaves / 2, entry);
}

/** The tower of the church with its bells, clocks and pointed roof. */
export function buildSteeple(f: FaceBins, w: World, b: Building): void {
  const r = new Rng(hashInt(b.seed, 25));
  const entry = w.solids.length + b.id;
  // The slim tower of a town hall is whitewashed.
  const skin = w.map === MapId.Rothenburg && w.buildings.some((o) => o.style === Style.Hall && Math.hypot(o.x - b.x, o.z - b.z) < 30) ? Wall.White : Wall.Ashlar;
  const m = new Mason(f, b, 0.6, r);
  const rows = 9;
  const hole = b.wear ? { side: r.int(4), y: r.range(8, 15) } : null;
  for (let side = 0; side < 4; side++) {
    const wall = wallFrame(b.hx, b.hz, side);
    for (let j = 0; j < rows; j++) {
      const y0 = j ? (b.eaves * j) / rows : -1;
      const y1 = (b.eaves * (j + 1)) / rows;
      const out = y1 > 7 ? 0 : 0.16;
      for (let c = 0; c < 4; c++) {
        const u0 = (wall.width * c) / 4;
        const u1 = (wall.width * (c + 1)) / 4;
        if (hole && hole.side === side && Math.hypot((u0 + u1) / 2 - wall.width * 0.6, (y0 + y1) / 2 - hole.y) < 1.7) continue;
        m.block(entry, corners(wall, u0 - (c ? 0 : out), u1 + (c < 3 ? 0 : out), out, y0, y1), corners(wall, u0, u1, -0.9, y0, y1), [skin, Wall.Inside, skin]);
      }
    }
    const strip = (y: number, h: number, out: number): void => {
      for (let c = 0; c < 3; c++) m.block(entry, corners(wall, (c ? (wall.width * c) / 3 : -out), (c < 2 ? (wall.width * (c + 1)) / 3 : wall.width + out), out, y, y + h), corners(wall, (wall.width * c) / 3, (wall.width * (c + 1)) / 3, 0, y, y + h), [skin, -1, skin]);
    };
    strip(6.6, 0.34, 0.3);
    strip(13.4, 0.3, 0.22);
    strip(b.eaves - 0.4, 0.5, 0.42);
    // Openings of the bell chamber, and the clock below them.
    for (const u of [wall.width * 0.3, wall.width * 0.7]) {
      m.block(entry, corners(wall, u - 0.62, u + 0.62, 0.04, 14.4, 17.6), corners(wall, u - 0.62, u + 0.62, 0, 14.4, 17.6), [Wall.Louvre, -1, Wall.Ashlar]);
      m.block(entry, corners(wall, u - 0.8, u + 0.8, 0.12, 14.2, 14.42), corners(wall, u - 0.8, u + 0.8, 0, 14.2, 14.42), [Wall.Ashlar, -1, Wall.Ashlar]);
      m.block(entry, corners(wall, u - 0.8, u + 0.8, 0.12, 17.6, 17.84), corners(wall, u - 0.8, u + 0.8, 0, 17.6, 17.84), [Wall.Ashlar, -1, Wall.Ashlar]);
    }
    m.card(entry, wall.at(wall.width / 2, 0.06, 11.6), wall.right, 1.35, 1.35, Wall.Clock);
    for (const y of [3.6, 8.6]) m.card(entry, wall.at(wall.width / 2, y < 6 ? 0.18 : 0.02, y), wall.right, 0.3, 0.75, Wall.Pane);
    if (side === 0) {
      m.block(entry, corners(wall, wall.width / 2 - 1.3, wall.width / 2 + 1.3, 0.3, -0.6, 3.4), corners(wall, wall.width / 2 - 1.3, wall.width / 2 + 1.3, 0.1, -0.6, 3.4), [Wall.Ashlar, -1, Wall.Ashlar]);
      m.block(entry, corners(wall, wall.width / 2 - 0.95, wall.width / 2 + 0.95, 0.36, -0.2, 2.9), corners(wall, wall.width / 2 - 0.95, wall.width / 2 + 0.95, 0.2, -0.2, 2.9), [Wall.Door, -1, Wall.Beam]);
    }
  }
  // Pointed roof, wider at its foot, with a gap where a shell went through.
  const rise = b.h - b.eaves;
  const steps = 8;
  const size = (t: number): number => (b.hx + 0.55) * (1 - t) ** 1.12 + 0.05;
  const gap = r.int(4);
  for (let side = 0; side < 4; side++) {
    for (let j = 0; j < steps; j++) {
      const t0 = j / steps;
      const t1 = (j + 1) / steps;
      const halves = j < 5 ? 2 : 1;
      for (let c = 0; c < halves; c++) {
        if (side === gap && j > 1 && j < 4 && c === 0) continue;
        const at = (t: number, u: number, inn: number): V3 => {
          const s = size(t) - inn;
          return wallFrame(s, s, side).at(s * 2 * u, 0, b.eaves + 0.1 + rise * t);
        };
        const [u0, u1] = [c / halves, (c + 1) / halves];
        const uv = (t: number, u: number): [number, number] => [(u - 0.5) * size(t) * 2 + 20, t * rise];
        m.block(entry, [at(t0, u0, 0), at(t0, u1, 0), at(t1, u1, 0), at(t1, u0, 0)], [at(t0, u0, 0.2), at(t0, u1, 0.2), at(t1, u1, 0.2), at(t1, u0, 0.2)], [Wall.Slate, Wall.Board, -1], [...uv(t0, u0), ...uv(t0, u1), ...uv(t1, u1), ...uv(t1, u0)]);
      }
    }
    // Corner posts of the roof.
    const s = side % 2 ? 1 : -1;
    const q = side < 2 ? 1 : -1;
    m.box(entry, s * b.hx * 0.72 - 0.12, s * b.hx * 0.72 + 0.12, b.eaves, b.eaves + 5.5, q * b.hx * 0.72 - 0.12, q * b.hx * 0.72 + 0.12, Wall.Beam, (p) => [p[0] * (p[1] > b.eaves + 1 ? 0.6 : 1), p[1], p[2] * (p[1] > b.eaves + 1 ? 0.6 : 1)]);
  }
  m.box(entry, -0.07, 0.07, b.h - 0.6, b.h + 2.6, -0.07, 0.07, Wall.Beam);
  m.box(entry, -0.62, 0.62, b.h + 1.6, b.h + 1.76, -0.07, 0.07, Wall.Beam);
}

/** Extra parts of the buildings that everybody should recognise. */
export function dress(f: FaceBins, w: World, b: Building): void {
  const r = new Rng(hashInt(b.seed, 26));
  const entry = w.solids.length + b.id;
  const m = new Mason(f, b, r.int(64) / 64, r);
  if (b.style === Style.Hall) {
    // Clock turret on the ridge, and round arches at street level.
    const y = b.h;
    m.box(entry, -1.1, 1.1, y - 1.5, y + 2.2, -1.1, 1.1, Wall.Frame);
    for (const [at, right] of [[[1.13, y + 1, 0], [0, 0, -1]], [[-1.13, y + 1, 0], [0, 0, 1]]] as const) m.card(entry, at, right, 0.8, 0.8, Wall.Clock);
    for (let side = 0; side < 4; side++) {
      const base = wallFrame(1.35, 1.35, side);
      const o = [base.at(0, 0, y + 2.2), base.at(2.7, 0, y + 2.2), [0, y + 5.4, 0], [0, y + 5.4, 0]] as const;
      const i = [base.at(0, -0.1, y + 2.1), base.at(2.7, -0.1, y + 2.1), [0, y + 5.2, 0], [0, y + 5.2, 0]] as const;
      m.block(entry, o as never, i as never, [Wall.Slate, Wall.Board, -1], [0, 0, 2.7, 0, 1.35, 3.4, 1.35, 3.4]);
    }
    const wall = wallFrame(b.hx, b.hz, 1);
    for (let i = 0; i < 6; i++) {
      const u = (wall.width * (i + 0.5)) / 6;
      if (i === 2 || i === 3) m.block(entry, corners(wall, u - 1.05, u + 1.05, 0.03, 0, 3), corners(wall, u - 1.05, u + 1.05, 0, 0, 3), [Wall.Door, -1, Wall.Ashlar]);
      else for (const du of [-0.5, 0.5]) {
        m.card(entry, wall.at(u + du, 0.03, 1.95), wall.right, 0.43, 0.85, Wall.Pane);
        m.block(entry, corners(wall, u + du - 0.5, u + du + 0.5, 0.14, 0.96, 1.1), corners(wall, u + du - 0.5, u + du + 0.5, 0, 0.96, 1.1), [Wall.Ashlar, -1, Wall.Ashlar]);
      }
      m.block(entry, corners(wall, u - 1.45, u - 1.05, 0.22, -0.5, 3.3), corners(wall, u - 1.45, u - 1.05, 0, -0.5, 3.3), [Wall.Ashlar, -1, Wall.Ashlar]);
    }
    m.block(entry, corners(wall, 0, wall.width, 0.32, 3.3, 3.6), corners(wall, 0, wall.width, 0, 3.3, 3.6), [Wall.Ashlar, -1, Wall.Ashlar]);
  }
  if (b.style === Style.Mill) {
    // Wheel on the side of the stream, and the wooden channel that once fed it from above.
    const [x, y, z] = [-b.hx - 0.95, 1.75, b.hz - 3.1];
    const turned = (angle: number) => (p: V3): V3 => {
      const [s, c] = [Math.sin(angle), Math.cos(angle)];
      return [x + p[0], y + p[1] * c - p[2] * s, z + p[1] * s + p[2] * c];
    };
    const parts = 14;
    for (let i = 0; i < parts; i++) {
      const bend = turned(((i + 0.3) / parts) * Math.PI * 2);
      const long = Math.tan(Math.PI / parts) * 2.45;
      // Some paddles and a piece of the rim are gone.
      if (i !== 4) for (const s of [-0.5, 0.44]) m.box(entry, s, s + 0.06, 2.05, 2.42, -long, long, Wall.Board, bend);
      if (i !== 4 && i !== 9) m.box(entry, -0.44, 0.44, 1.85, 2.5, -0.03, 0.03, Wall.Board, bend);
      if (i % 2 === 0) for (const s of [-0.42, 0.36]) m.box(entry, s, s + 0.07, 0, 2.1, -0.07, 0.07, Wall.Beam, bend);
    }
    m.box(entry, x - 0.7, x + 1, y - 0.16, y + 0.16, z - 0.16, z + 0.16, Wall.Beam);
    const top = y + 2.62;
    for (let i = 0; i < 5; i++) {
      const z0 = z - 1.7 * i + 0.4;
      const z1 = z0 - 1.7;
      if (z1 < -b.hz - 1) break;
      m.box(entry, x - 0.42, x + 0.42, top, top + 0.06, z1, z0, Wall.Board);
      for (const s of [-0.46, 0.4]) if (i !== 3 || s > 0) m.box(entry, x + s, x + s + 0.06, top, top + 0.42, z1, z0, Wall.Board);
      m.box(entry, x - 0.6, -b.hx, top - 0.16, top, z1 + 0.2, z1 + 0.36, Wall.Beam);
    }
  }
  if (b.style === Style.Halt) {
    // Roof over the platform.
    for (let i = 0; i < 4; i++) {
      const z = -b.hz + (b.hz * 2 * i) / 4;
      m.box(entry, -b.hx - 3, -b.hx, 3.1, 3.24, z, z + b.hz / 2, Wall.Slate, (p) => [p[0], p[1] + (p[0] + b.hx) * 0.12, p[2]]);
      m.box(entry, -b.hx - 2.8, -b.hx - 2.62, 0, 2.8, z + 0.2, z + 0.38, Wall.Beam);
    }
  }
}

/** Wall that stands by itself, in chunks: garden walls, quays and what is left of houses. */
export function looseWall(f: FaceBins, s: Solid, y: number, kind: number, ragged: number): void {
  const r = new Rng(hashInt(s.variant, s.id));
  const m = new Mason(f, { x: s.x, y, z: s.z, sin: s.sin, cos: s.cos }, r.int(64) / 64, r);
  const alongX = s.hx > s.hz;
  const half = Math.max(s.hx, s.hz);
  const t = Math.min(s.hx, s.hz);
  const h = s.y1 - y;
  const cols = Math.max(2, Math.round((half * 2) / 1.1));
  const rows = Math.max(1, Math.round(h / 0.9));
  const wall = wallFrame(half, t, 0);
  const turn = (p: V3): V3 => (alongX ? p : [p[2], p[1], -p[0]]);
  const quad = (u0: number, u1: number, out: number, y0: number, a: number, b: number): [V3, V3, V3, V3] => [turn(wall.at(u0, out, y0)), turn(wall.at(u1, out, y0)), turn(wall.at(u1, out, b)), turn(wall.at(u0, out, a))];
  f.soot = ragged ? r.range(0.2, 0.8) : 0;
  let left = h * (1 - ragged * r.range(0.1, 0.8));
  for (let c = 0; c < cols; c++) {
    const right = h * (1 - ragged * r.range(0, 0.75));
    for (const [low, a, b] of rowsUnder(left, right, 0, h / rows, rows)) {
      const y0 = low || -0.5;
      const u0 = (half * 2 * c) / cols;
      const u1 = (half * 2 * (c + 1)) / cols;
      m.block(s.id, quad(u0, u1, 0, y0, a, b), quad(u0, u1, -t * 2, y0, a, b), [kind, ragged ? Wall.Inside : kind, kind], [u0, y0, u1, y0, u1, b, u0, a]);
    }
    if (!ragged) m.block(s.id, quad((half * 2 * c) / cols, (half * 2 * (c + 1)) / cols, 0.07, h, h + 0.1, h + 0.1), quad((half * 2 * c) / cols, (half * 2 * (c + 1)) / cols, -t * 2 - 0.07, h, h + 0.1, h + 0.1), [Wall.Ashlar, Wall.Ashlar, Wall.Ashlar]);
    left = right;
  }
  f.soot = 0;
}

/** True for the parts of the match that this file draws. */
export const masonry = (s: Solid): boolean => s.kind === Kind.Brick || s.kind === Kind.Plank || s.kind === Kind.Collapse;
