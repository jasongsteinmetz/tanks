// Turns the map data of a real place into a playable map: streets, river, bridges, the shape of
// every building as boxes, and places for tanks that are fair to both teams. Each step is timed.

import { performance } from 'node:perf_hooks';
import { pickStyle, regionAt, STYLES, type StyleName, known, metres } from '../client/templates/styles.ts';
import { MapId } from '../shared/config.ts';
import { hashInt } from '../shared/math.ts';
import { Nav } from '../shared/nav.ts';
import type { Entry } from '../landmarks/library.ts';
import { type Landmark, LANDMARKS } from '../shared/landmarks.ts';
import { type AirfieldData, type BridgeData, fillRing, type HouseData, Land, type MarkData, type P, type PlaceData, placePlan, points, QUAY, type StreetData } from '../shared/place.ts';
import { Kind, type Spot, Style, World } from '../shared/world.ts';
import type { TramData } from '../shared/tram.ts';
import { type Area, projector, type Way } from './area.ts';
import { coverFor, dry } from './open.ts';
import { NOTICE, WORLD } from './terrain.ts';

export interface Request {
  key: string;
  name: string;
  place: string;
  story: string;
  lat: number;
  lon: number;
  /** Half the side of the map in metres. */
  half: number;
  /** Stops of a streetcar line, which then runs on its tracks. */
  stops?: readonly { name: string; lat: number; lon: number }[];
  /** Finished models of famous buildings around here. */
  landmarks?: readonly Entry[];
}

/** Metres of the real place that can be seen beyond the limit of the map. */
export const MARGIN = 150;

export interface Made {
  data: PlaceData;
  /** Seconds for each step. */
  times: Record<string, number>;
  notes: string[];
}

const dm = (v: number): number => Math.round(v * 10);
const flat = (l: readonly P[]): number[] => l.flatMap(([x, z]) => [dm(x), dm(z)]);
const dist = (a: P, b: P): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const angle = (dx: number, dz: number): number => Math.round(Math.atan2(dx, dz) * 1024);
const area = (o: readonly P[]): number => Math.abs(o.reduce((s, p, i) => s + p[0] * o[(i + 1) % o.length]![1] - o[(i + 1) % o.length]![0] * p[1], 0) / 2);

function inside(ring: readonly P[], x: number, z: number): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i]!;
    const [bx, bz] = ring[j]!;
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
  }
  return odd;
}

function toSegment(p: P, a: P, b: P): number {
  const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
}

/**
 * Joins the tracks of a streetcar line into a way in from the edge of the map to its terminus,
 * and the way back. Where two tracks lie side by side, each direction has its own.
 */
function tramLine(rails: readonly Way[], half: number, stops: readonly { name: string; at: P }[]): TramData | undefined {
  interface Link { a: number; b: number; points: P[] }
  const ends: P[] = [];
  const key = (p: P): number => {
    const i = ends.findIndex((e) => dist(e, p) < 1.5);
    return i < 0 ? ends.push(p) - 1 : i;
  };
  // Short ones that are marked as tunnels only pass under a building or a road.
  let links = rails.filter((r) => r.kind === 'tram' && !(r.tunnel && r.points.length > 12)).map((r): Link => ({ a: key(r.points[0]!), b: key(r.points.at(-1)!), points: r.points as P[] }));
  const at = (k: number): Link[] => links.filter((l) => l.a === k || l.b === k);
  const reversed = (l: Link): Link => ({ a: l.b, b: l.a, points: [...l.points].reverse() });
  // Pieces that only meet each other become one.
  for (;;) {
    const mid = links.map((l) => l.b).find((k) => {
      const m = at(k);
      return m.length === 2 && m[0] !== m[1] && !(m[0]!.a === m[1]!.a && m[0]!.b === m[1]!.b) && !(m[0]!.a === m[1]!.b && m[0]!.b === m[1]!.a);
    });
    if (mid === undefined) break;
    const [p, q] = at(mid) as [Link, Link];
    const into = p.b === mid ? p : q.b === mid ? q : reversed(p);
    const other = into === q ? p : q;
    const on = other.a === mid ? other : reversed(other);
    links = [...links.filter((l) => l !== p && l !== q), { a: into.a, b: on.b, points: [...into.points, ...on.points.slice(1)] }];
  }
  const inner = (p: P): boolean => Math.max(Math.abs(p[0]), Math.abs(p[1])) < half;
  const end = links.flatMap((l) => [{ k: l.a, p: l.points[0]! }, { k: l.b, p: l.points.at(-1)! }]).find((e) => inner(e.p) && at(e.k).length === 1);
  if (!end) return undefined;
  const back: P[] = [end.p];
  const there: P[] = [end.p];
  const length = (l: readonly P[]): number => l.reduce((s, p, i) => (i ? s + dist(l[i - 1]!, p) : 0), 0);
  const parts: { one: boolean; back: [number, number]; there: [number, number] }[] = [];
  const used = new Set<Link>();
  for (let k = end.k; ; ) {
    const next = at(k).filter((l) => !used.has(l));
    if (!next.length) break;
    const far = next[0]!.a === k ? next[0]!.b : next[0]!.a;
    const pair = next.filter((l) => l.a === far || l.b === far).slice(0, 2);
    for (const l of pair) used.add(l);
    // The map says which way each of two tracks is used.
    const out = pair.find((l) => l.a === k) ?? pair[0]!;
    const home = pair.find((l) => l !== out) ?? out;
    const from = [length(back), length(there)] as const;
    back.push(...(out.a === k ? out : reversed(out)).points.slice(1));
    there.push(...(home.a === k ? home : reversed(home)).points.slice(1));
    parts.push({ one: pair.length === 1, back: [from[0], length(back)], there: [from[1], length(there)] });
    k = far;
  }
  // A last bit of single track beyond the edge would only make streetcars wait.
  const last = parts.at(-1)!;
  if (last.one && parts.length > 1 && !inner(back.at(-1)!)) {
    parts.pop();
    for (const [l, long] of [[back, last.back[0]], [there, last.there[0]]] as const) while (length(l) > long + 0.5) l.pop();
  }
  const total = length(there);
  const way = [...there].reverse();
  const near = (l: readonly P[], p: P): number => {
    let [best, where, far] = [Infinity, 0, 0];
    l.forEach((b, i) => {
      if (!i) return;
      const a = l[i - 1]!;
      const d = dist(a, b);
      const t = d ? Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (d * d))) : 0;
      const off = Math.hypot(p[0] - a[0] - (b[0] - a[0]) * t, p[1] - a[1] - (b[1] - a[1]) * t);
      if (off < best) [best, where] = [off, far + d * t];
      far += d;
    });
    return where;
  };
  return {
    there: flat(pace(way, 3)), back: flat(pace(back, 3)),
    single: parts.filter((p) => p.one).map((p) => [total - p.there[1], total - p.there[0], ...p.back].map(dm)),
    stops: stops.map((s) => ({ name: s.name, there: dm(near(way, s.at)), back: dm(near(back, s.at)) })),
  };
}

/** Points at even steps along a line, with its ends. */
function pace(line: readonly P[], step: number): P[] {
  const out: P[] = [line[0]!];
  let left = step;
  for (let i = 1; i < line.length; i++) {
    let a = line[i - 1]!;
    const b = line[i]!;
    for (;;) {
      const len = dist(a, b);
      if (len < left) {
        left -= len;
        break;
      }
      a = [a[0] + ((b[0] - a[0]) * left) / len, a[1] + ((b[1] - a[1]) * left) / len];
      out.push(a);
      left = step;
    }
  }
  if (dist(out.at(-1)!, line.at(-1)!) > step * 0.3) out.push(line.at(-1)!);
  return out;
}

/** Drops corners that are less than `d` metres away from a straight line. */
function simple(line: readonly P[], d: number): P[] {
  if (line.length < 3) return [...line];
  let far = 0;
  let at = 0;
  for (let i = 1; i < line.length - 1; i++) {
    const e = toSegment(line[i]!, line[0]!, line.at(-1)!);
    if (e > far) [far, at] = [e, i];
  }
  if (far < d) return [line[0]!, line.at(-1)!];
  return [...simple(line.slice(0, at + 1), d).slice(0, -1), ...simple(line.slice(at), d)];
}

function simpleRing(ring: readonly P[], d: number): P[] {
  // Cut it where it is widest, so that both halves are open lines.
  let k = 0;
  ring.forEach((p, i) => {
    if (dist(p, ring[0]!) > dist(ring[k]!, ring[0]!)) k = i;
  });
  if (!k) return [...ring];
  return [...simple(ring.slice(0, k + 1), d).slice(0, -1), ...simple([...ring.slice(k), ring[0]!], d).slice(0, -1)];
}

/** Which way round a ring goes. */
const turn = (ring: readonly P[]): number => ring.reduce((s, p, i) => s + p[0] * ring[(i + 1) % ring.length]![1] - ring[(i + 1) % ring.length]![0] * p[1], 0);

/**
 * One outline for water with islands in it. A cut without any width joins each island to the outline,
 * where they are closest, so that it runs through water only.
 */
export function joinRings(rings: readonly P[][]): P[] {
  let [out, ...left] = rings.map((r) => [...r]) as [P[], ...P[][]];
  const way = Math.sign(turn(out));
  left = left.map((r) => (Math.sign(turn(r)) === way ? r.reverse() : r));
  // For each point of a, the closest place on the sides of b.
  const near = (a: readonly P[], b: readonly P[]): { d: number; i: number; k: number; at: P } => {
    let best = { d: Infinity, i: 0, k: 0, at: a[0]! };
    a.forEach((p, i) => b.forEach((u, k) => {
      const v = b[(k + 1) % b.length]!;
      const [dx, dz] = [v[0] - u[0], v[1] - u[1]];
      const s = Math.min(1, Math.max(0, ((p[0] - u[0]) * dx + (p[1] - u[1]) * dz) / (dx * dx + dz * dz || 1)));
      const at: P = [u[0] + dx * s, u[1] + dz * s];
      const d = dist(p, at);
      if (d < best.d) best = { d, i, k, at };
    }));
    return best;
  };
  while (left.length) {
    // The closest island comes first. No other one can lie in the way then.
    let pick = { d: Infinity, n: 0, ring: left[0]!, k: 0, at: out[0]! };
    left.forEach((r, n) => {
      const a = near(r, out);
      if (a.d < pick.d) pick = { d: a.d, n, ring: [...r.slice(a.i), ...r.slice(0, a.i)], k: a.k, at: a.at };
      const b = near(out, r);
      if (b.d < pick.d) pick = { d: b.d, n, ring: [b.at, ...r.slice(b.k + 1), ...r.slice(0, b.k + 1)], k: b.i, at: out[b.i]! };
    });
    const { ring, k, at } = pick;
    out = [...out.slice(0, k + 1), at, ...ring, ring[0]!, at, ...out.slice(k + 1)];
    left.splice(pick.n, 1);
  }
  return out.filter((p, i) => !i || dist(p, out[i - 1]!) > 0.01);
}

// ---- streets ----

/** Half the width in metres, and how important it is. */
const WAYS: Record<string, readonly [number, number]> = {
  motorway: [6.5, 3], trunk: [7, 3], primary: [6.8, 3], secondary: [6.4, 3], tertiary: [5.6, 2], residential: [4.6, 1], unclassified: [4.6, 1], living_street: [4, 1], service: [2.8, 0], alley: [2.4, 0], unknown: [2.8, 0],
};

interface Line {
  name: string;
  half: number;
  rank: number;
  points: P[];
}

/** Joins pieces of the same street that meet end to end. */
function join(list: Line[]): Line[] {
  const key = (p: P): string => p.join();
  const out: Line[] = [];
  const ends = new Map<string, Line[]>();
  const alike = (a: Line, b: Line): boolean => a.name === b.name && a.rank === b.rank;
  for (const l of list) for (const p of [l.points[0]!, l.points.at(-1)!]) ends.set(key(p), [...(ends.get(key(p)) ?? []), l]);
  const used = new Set<Line>();
  for (const l of list) {
    if (used.has(l)) continue;
    used.add(l);
    let line = [...l.points];
    for (let turn = 0; turn < 2; turn++) {
      for (;;) {
        const [a, b] = [line.at(-2)!, line.at(-1)!];
        const dir: P = [b[0] - a[0], b[1] - a[1]];
        let best: { l: Line; next: P[] } | null = null;
        let bend = 0.5;
        for (const o of ends.get(key(b)) ?? []) {
          if (used.has(o) || !alike(l, o)) continue;
          const next = key(o.points[0]!) === key(b) ? o.points : [...o.points].reverse();
          const to: P = [next[1]![0] - b[0], next[1]![1] - b[1]];
          const cos = (dir[0] * to[0] + dir[1] * to[1]) / (Math.hypot(...dir) * Math.hypot(...to) || 1);
          if (cos > bend) [bend, best] = [cos, { l: o, next }];
        }
        if (!best) break;
        used.add(best.l);
        line.push(...best.next.slice(1));
      }
      line.reverse();
    }
    out.push({ ...l, points: line });
  }
  return out;
}

const length = (l: readonly P[]): number => l.reduce((s, p, i) => (i ? s + dist(p, l[i - 1]!) : 0), 0);

// ---- buildings ----

/** Direction of most walls, as the angle of a box. */
export function squareOn(o: readonly P[]): number {
  const bins = new Float64Array(90);
  o.forEach((p, i) => {
    const q = o[(i + 1) % o.length]!;
    const a = (Math.atan2(q[0] - p[0], q[1] - p[1]) * 180) / Math.PI;
    const at = ((a % 90) + 90) % 90;
    const len = dist(p, q);
    for (let k = -2; k <= 2; k++) bins[(Math.round(at) + k + 90) % 90]! += len * (3 - Math.abs(k));
  });
  const best = bins.indexOf(Math.max(...bins));
  // Then the mean of the walls close to it.
  let sum = 0;
  let all = 0;
  o.forEach((p, i) => {
    const q = o[(i + 1) % o.length]!;
    const a = (Math.atan2(q[0] - p[0], q[1] - p[1]) * 180) / Math.PI;
    let off = ((((a - best) % 90) + 135) % 90) - 45;
    if (Math.abs(off) > 6) return;
    sum += off * dist(p, q);
    all += dist(p, q);
  });
  return Math.round((((best + (all ? sum / all : 0)) * Math.PI) / 180) * 1024);
}

/** A building as a few boxes that share one angle: middle and half sizes in metres. */
export function boxes(o: readonly P[], yaw: number, most = 12, rest = 0.02, step = 0.9): number[][] {
  const [sin, cos] = [Math.sin(yaw / 1024), Math.cos(yaw / 1024)];
  const local = o.map(([x, z]): P => [x * cos - z * sin, x * sin + z * cos]);
  const lines = (axis: 0 | 1): number[] => {
    const all = local.map((p) => p[axis]).sort((a, b) => a - b);
    const out = [all[0]!];
    for (const v of all) if (v - out.at(-1)! > step) out.push(v);
    out[out.length - 1] = all.at(-1)!;
    // Long gaps are divided, for walls that run at an angle.
    const fine: number[] = [];
    out.forEach((v, i) => {
      if (i) {
        const n = Math.max(1, Math.round((v - out[i - 1]!) / 4));
        for (let k = 1; k < n; k++) fine.push(out[i - 1]! + ((v - out[i - 1]!) * k) / n);
      }
      fine.push(v);
    });
    return fine;
  };
  const [us, vs] = [lines(0), lines(1)];
  const [n, m] = [us.length - 1, vs.length - 1];
  if (n < 1 || m < 1) return [];
  const open = new Uint8Array(n * m);
  let whole = 0;
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    if (!inside(local, (us[i]! + us[i + 1]!) / 2, (vs[j]! + vs[j + 1]!) / 2)) continue;
    open[j * n + i] = 1;
    whole += (us[i + 1]! - us[i]!) * (vs[j + 1]! - vs[j]!);
  }
  const out: number[][] = [];
  let left = whole;
  while (out.length < most && left > Math.max(5, whole * rest)) {
    let best = 0;
    let at = [0, 0, 0, 0];
    // For every row upwards, how far each column stays open.
    const high = new Int32Array(n);
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < n; i++) high[i] = open[j * n + i] ? high[i]! + 1 : 0;
      for (let i = 0; i < n; i++) {
        let low = Infinity;
        for (let k = i; k < n && high[k]; k++) {
          low = Math.min(low, high[k]!);
          const size = (us[k + 1]! - us[i]!) * (vs[j + 1]! - vs[j + 1 - low]!);
          if (size > best) [best, at] = [size, [i, k, j + 1 - low, j]];
        }
      }
    }
    if (best < (step < 0.9 ? 1 : 3)) break;
    const [i0, i1, j0, j1] = at as [number, number, number, number];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) open[j * n + i] = 0;
    left -= best;
    const [a, c] = [(us[i0]! + us[i1 + 1]!) / 2, (vs[j0]! + vs[j1 + 1]!) / 2];
    out.push([a * cos + c * sin, -a * sin + c * cos, (us[i1 + 1]! - us[i0]!) / 2, (vs[j1 + 1]! - vs[j0]!) / 2]);
  }
  return out;
}

const USES: Record<string, Style> = { home: Style.House, flats: Style.Apartment, shop: Style.Shop, office: Style.Office, works: Style.Warehouse, civic: Style.Office };
/** Different facades on one map. Each costs memory on the graphics card. */
const FACADES = 12;
const FLOOR = 3.5;

/** Puts models from the library on the map, and says which buildings make way for them. */
function models(data: Area, list: readonly Entry[], limit: number, marks: MarkData[]): { out: HouseData[]; covers: (b: { osm?: string; outline: readonly P[] }) => boolean; names: { text: string; at: number[] }[] } {
  const spun = ((data.turn ?? 0) * Math.PI) / 180;
  const placed = list.map((e) => {
    const [a, b] = projector(data.lat, data.lon)([e.lon, e.lat]);
    const [x, z] = [a * Math.cos(spun) + b * Math.sin(spun), b * Math.cos(spun) - a * Math.sin(spun)];
    const yaw = e.yaw / 1024 + spun;
    const [s, c] = [Math.sin(yaw), Math.cos(yaw)];
    return { e, x, z, yaw, at: (p: number, q: number): P => [x + p * c + q * s, z - p * s + q * c], back: ([p, q]: P): P => [(p - x) * c - (q - z) * s, (p - x) * s + (q - z) * c] };
  });
  const out = placed.flatMap(({ e, x, z, yaw, at }): HouseData[] => {
    const { boxes, decks, foot, reach } = e.firm;
    const turned = Math.round(yaw * 1024);
    marks.push({
      key: e.id, at: [dm(x), dm(z)], yaw: turned, decks: decks.map(([a, b, hx, hz, h]) => [...at(a, b), hx, hz, h].map(dm)), clear: [x, z, Math.min(70, reach * 0.9 + 3)].map(dm),
      model: e.model, foot: [...boxes, ...decks].filter((b) => b[2] * b[3] > 0.5).map((b) => b.slice(0, 4).map(dm)),
    });
    const near = boxes.map(([a, b, hx, hz, h]) => [...at(a, b), hx, hz, h]).filter(([a, b]) => Math.max(Math.abs(a!), Math.abs(b!)) < limit + 5);
    if (!near.length) return [];
    const [x0, x1, z0, z1] = [Math.min(...foot.map((b) => b[0] - b[2])), Math.max(...foot.map((b) => b[0] + b[2])), Math.min(...foot.map((b) => b[1] - b[3])), Math.max(...foot.map((b) => b[1] + b[3]))];
    const outline = data.buildings.find((b) => e.osm && b.osm === e.osm)?.outline ?? [at(x0, z0), at(x1, z0), at(x1, z1), at(x0, z1)];
    return [{ look: 'classical-bank', style: Style.Office, tall: dm(Math.max(...near.map((b) => b[4]!))), yaw: turned, outline: flat(simpleRing(outline, 0.45)), boxes: near.map((b) => b.map(dm)), own: 1 }];
  });
  return {
    out, names: placed.map(({ e, x, z }) => ({ text: e.name, at: [dm(x), dm(z)] })),
    covers: (b) => placed.some(({ e, back }) => {
      if (e.osm && b.osm === e.osm) return true;
      const mid = b.outline.reduce((s, p): P => [s[0] + p[0] / b.outline.length, s[1] + p[1] / b.outline.length], [0, 0] as P);
      const under = (p: P): boolean => {
        const [u, v] = back(p);
        return e.firm.foot.some(([a, q, hx, hz]) => Math.abs(u - a) <= hx + 0.5 && Math.abs(v - q) <= hz + 0.5);
      };
      // Kiosks and huts between the parts of a landmark would only stand in its way.
      const [u, v] = back(mid);
      const { foot } = e.firm;
      if (area(b.outline) < 300 && foot.length && u > Math.min(...foot.map((f) => f[0] - f[2])) && u < Math.max(...foot.map((f) => f[0] + f[2])) && v > Math.min(...foot.map((f) => f[1] - f[3])) && v < Math.max(...foot.map((f) => f[1] + f[3]))) return true;
      return under(mid) && b.outline.filter(under).length > b.outline.length * 0.4;
    }),
  };
}

function houses(data: Area, streets: readonly Line[], notes: string[], marks: MarkData[], covers: ReturnType<typeof models>['covers']): HouseData[] {
  const region = regionAt(data.lat, data.lon);
  const { half } = data;
  const limit = half - MARGIN;
  interface Raw { mark?: Landmark | undefined; o: P[]; tags: Record<string, string>; size: number; seed: number; look: StyleName; tall: number }
  const raw: Raw[] = [];
  const covered = new Set(data.buildings.flatMap((b) => LANDMARKS[b.osm ?? '']?.own?.parts ?? []));
  data.buildings.forEach((b, i) => {
    if (covered.has(b.osm ?? '') || covers(b)) return;
    if (/^(roof|carport|shelter|canopy)$/.test(b.tags.building ?? '')) return;
    const o = simpleRing(b.outline, 0.45);
    const size = area(o);
    if (o.length < 3 || size < 16) return;
    const seed = hashInt(i, 91) & 0xfffff;
    const { height, storeys } = known(b.tags);
    const look = pickStyle(b.tags, size, region, seed);
    const [least, most] = STYLES[look].storeys;
    let tall = height ?? (storeys ?? least + (hashInt(seed, 33) % (most - least + 1))) * FLOOR + 0.8;
    // Sheds and halls are taller than one ordinary storey.
    if (!height && !storeys && size > 1500) tall = Math.max(tall, 7.5);
    raw.push({ mark: LANDMARKS[b.osm ?? ''], o, tags: b.tags, size, seed, look, tall: Math.max(3, tall) });
  });
  // Rare looks give way to the most common one with the same use.
  const count = new Map<StyleName, number>();
  for (const r of raw) count.set(r.look, (count.get(r.look) ?? 0) + r.size + 400);
  const order = [...count].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  const firsts = order.filter((n, i) => order.findIndex((q) => STYLES[q].use === STYLES[n].use) === i);
  const kept = [...firsts, ...order.filter((n) => !firsts.includes(n))].slice(0, FACADES);
  let tunnels = 0;
  let crushed = 0;
  const out: HouseData[] = [];
  const main = streets.filter((s) => s.rank > 0);
  raw.sort((a, b) => b.size - a.size);
  const placed: Raw[] = [];
  for (const r of raw) {
    const mid = r.o.reduce((s, p): P => [s[0] + p[0] / r.o.length, s[1] + p[1] / r.o.length], [0, 0] as P);
    // Parts drawn inside another building only matter if they rise above it.
    if (placed.some((q) => q.size > r.size && q.tall >= r.tall - 2 && inside(q.o, ...mid))) continue;
    placed.push(r);
    const look = r.mark ? (r.mark.look as StyleName) : kept.includes(r.look) ? r.look : (kept.find((n) => STYLES[n].use === STYLES[r.look].use) ?? kept[0]!);
    // Landmarks know which of their walls looks where, so theirs is measured before the map was turned.
    const spun = ((data.turn ?? 0) * Math.PI) / 180;
    const back = ([x, z]: P): P => [x * Math.cos(spun) - z * Math.sin(spun), x * Math.sin(spun) + z * Math.cos(spun)];
    const yaw = r.mark ? squareOn(r.o.map(back)) + Math.round(spun * 1024) : squareOn(r.o);
    // The walls of a landmark have to stop shells exactly where they are drawn.
    let parts = r.mark ? boxes(r.o, yaw, 60, 0.001, 0.3) : boxes(r.o, yaw);
    if (!parts.length) continue;
    if (r.mark?.own) {
      const { own } = r.mark;
      const [xs, zs] = [r.o.map((p) => p[0]), r.o.map((p) => p[1])];
      const turn = yaw / 1024 + (r.mark.turn * Math.PI) / 2;
      const [s, c] = [Math.sin(turn), Math.cos(turn)];
      const [x, z] = [(Math.min(...xs) + Math.max(...xs)) / 2 - own.mid[0] * c - own.mid[1] * s, (Math.min(...zs) + Math.max(...zs)) / 2 + own.mid[0] * s - own.mid[1] * c];
      const at = (a: number, b: number): P => [x + a * c + b * s, z - a * s + b * c];
      const angle = Math.round(turn * 1024);
      marks.push({ key: r.mark.key, at: [dm(x), dm(z)], yaw: angle, decks: r.mark.decks.map(([a, b, hx, hz, h]) => [...at(a, b), hx, hz, h].map(dm)), ...(r.mark.clear && { clear: [...at(r.mark.clear[0], r.mark.clear[1]), r.mark.clear[2]].map(dm) }) });
      out.push({ look, style: Style.Office, tall: dm(Math.max(...own.solids.map((b) => b[4]))), yaw: angle, outline: flat(own.outline.map(([a, b]) => at(a, b))), boxes: own.solids.map(([a, b, hx, hz, h]) => [...at(a, b), hx, hz, h].map(dm)), own: 1 });
      continue;
    }
    const reach = Math.max(...r.o.map((p) => dist(p, mid)));
    // A street through a building is a way for tanks, so the part above it goes.
    const [sin, cos] = [Math.sin(yaw / 1024), Math.cos(yaw / 1024)];
    const hit = (b: readonly number[]): boolean => main.some((s) => s.points.some((p) => {
      if (Math.abs(p[0] - mid[0]) > reach + 3 || Math.abs(p[1] - mid[1]) > reach + 3) return false;
      const [dx, dz] = [p[0] - b[0]!, p[1] - b[1]!];
      return Math.abs(dx * cos - dz * sin) < b[2]! + 1.5 && Math.abs(dx * sin + dz * cos) < b[3]! + 1.5;
    }));
    const before = parts.length;
    parts = parts.filter((b) => !hit(b));
    if (parts.length < before) tunnels++;
    if (!parts.length) {
      crushed++;
      continue;
    }
    const far = parts.every(([x, z, hx, hz]) => Math.max(Math.abs(x!), Math.abs(z!)) - Math.hypot(hx!, hz!) > limit);
    const use = STYLES[look].use;
    const weak = r.tall < 17 && r.size < 1500 && use !== 'civic';
    const tags: Record<string, string> = {};
    for (const k of ['building:colour', 'building:material', 'roof:shape', 'roof:material', 'start_date']) if (r.tags[k]) tags[k] = r.tags[k]!;
    if (r.mark) {
      const [xs, zs] = [r.o.map((p) => p[0]), r.o.map((p) => p[1])];
      const [x, z] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
      const turn = yaw / 1024 + (r.mark.turn * Math.PI) / 2;
      const [s, c] = [Math.sin(turn), Math.cos(turn)];
      marks.push({ key: r.mark.key, at: [dm(x), dm(z)], yaw: Math.round(turn * 1024), decks: r.mark.decks.map(([a, b, hx, hz, h]) => [x + a * c + b * s, z - a * s + b * c, hx, hz, h].map(dm)) });
    }
    // Boxes far outside would lie beyond the grid that finds them.
    const near = parts.filter(([x, z]) => Math.max(Math.abs(x!), Math.abs(z!)) < limit + 5);
    out.push({
      look, style: use === 'office' && r.tall > 45 ? Style.Tower : USES[use]!, tall: dm(r.tall), yaw,
      outline: parts.length === before ? flat(r.o) : flat(corners(parts[0]!, sin, cos)), boxes: (near.length ? near : parts).map((b) => b.map(dm)),
      ...(weak && { weak: 1 as const }), ...((far || !near.length) && { far: 1 as const }), ...(Object.keys(tags).length && { tags }),
    });
  }
  notes.push(`${out.length} buildings with ${out.reduce((s, h) => s + h.boxes.length, 0)} boxes in ${kept.length} looks, ${data.buildings.filter((b) => b.tags.height).length} of ${data.buildings.length} with a known height, ${tunnels} cut and ${crushed} left out for a street`);
  return out;
}

const corners = (b: readonly number[], sin: number, cos: number): P[] => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([s, t]): P => [b[0]! + s * b[2]! * cos + t * b[3]! * sin, b[1]! - s * b[2]! * sin + t * b[3]! * cos]);

// ---- the whole place ----

export async function makePlace(data: Area, ask: Request): Promise<Made> {
  const times: Record<string, number> = {};
  const notes: string[] = [];
  let from = performance.now();
  const lap = (name: string): void => {
    const now = performance.now();
    times[name] = (now - from) / 1000;
    from = now;
  };
  const { half } = ask;
  const reach = half + MARGIN;

  // Water comes first, because streets that cross it become bridges.
  const waters = data.water.flatMap((w) => (w.rings && area(w.rings[0]!) > 2500 ? [joinRings(w.rings.filter((r, i) => !i || area(r) > 120).map((r) => simpleRing(r, 0.6)))] : []));
  const wet = (p: P): boolean => waters.some((w) => inside(w, ...p));
  const lanes: Line[] = [];
  const parking: P[][] = [];
  const drivable = (r: Way): readonly [number, number] | undefined => {
    if (r.tunnel || (r.level ?? 0) < 0) return undefined;
    const kind = r.use === 'alley' ? 'alley' : r.kind;
    const [, rank] = WAYS[kind] ?? [];
    if (rank === undefined) return undefined;
    // Ramps and flyovers stay in the air. Only a way across water is a bridge for tanks.
    if (r.bridge && !r.points.some(wet) && !pace(r.points, 3).some(wet)) return undefined;
    return WAYS[kind];
  };
  for (const r of data.roads) {
    if (r.use === 'parking_aisle' && !r.tunnel) {
      parking.push(r.points as P[]);
      continue;
    }
    const way = drivable(r);
    if (way) lanes.push({ name: r.name ?? '', half: r.use === 'link' ? 4 : way[0], rank: way[1], points: r.points as P[] });
  }
  const outlines = data.buildings.filter((b) => !/^(roof|carport|shelter|canopy)$/.test(b.tags.building ?? '')).map((b) => {
    const xs = b.outline.map((p) => p[0]);
    const zs = b.outline.map((p) => p[1]);
    return { o: b.outline as P[], x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
  });
  const indoors = (p: P): boolean => outlines.some((b) => p[0] > b.x0 && p[0] < b.x1 && p[1] > b.z0 && p[1] < b.z1 && inside(b.o, ...p));
  const lines = join(lanes).flatMap((l): Line[] => {
    const line = pace(l.points, 3);
    if (l.rank) return length(line) > 8 ? [{ ...l, points: line }] : [];
    // Lanes into garages end at the door.
    const out: Line[] = [];
    let open: P[] = [];
    for (const p of [...line, null]) {
      if (p && !indoors(p)) open.push(p);
      else {
        if (length(open) > 8) out.push({ ...l, points: open });
        open = [];
      }
    }
    return out;
  });
  // A street is never wider than the gap between the houses.
  for (const l of lines) {
    const gaps: number[] = [];
    for (let i = 0; i < l.points.length; i += 2) {
      const p = l.points[i]!;
      let d = 20;
      for (const b of outlines) {
        if (p[0] < b.x0 - 12 || p[0] > b.x1 + 12 || p[1] < b.z0 - 12 || p[1] > b.z1 + 12) continue;
        if (inside(b.o, ...p)) continue;
        b.o.forEach((q, k) => (d = Math.min(d, toSegment(p, q, b.o[(k + 1) % b.o.length]!))));
      }
      gaps.push(d);
    }
    gaps.sort((a, b) => a - b);
    l.half = Math.max(2.4, Math.min(l.half, (gaps[Math.floor(gaps.length * 0.1)] ?? 20) - 0.8));
  }
  lines.sort((a, b) => a.rank - b.rank);
  const streets: StreetData[] = lines.map((l) => ({ name: l.name, half: dm(l.half), rank: l.rank, at: flat(l.points) }));

  // Ground, moved so that the water lies a little below zero.
  const t = data.terrain;
  const step = t?.step ?? 100;
  const n = t?.n ?? Math.ceil((reach * 2) / step) + 1;
  const raw = t ? Array.from(t.heights) : new Array<number>(n * n).fill(0);
  const edge = ((n - 1) * step) / 2;
  const overWater = raw.filter((_, o) => wet([(o % n) * step - edge, Math.floor(o / n) * step - edge])).sort((a, b) => a - b);
  const low = raw.reduce((a, b) => Math.min(a, b));
  const base = overWater.length ? overWater[overWater.length >> 1]! + 1.3 : low;
  const top = raw.reduce((a, b) => Math.max(a, b)) - base;
  // Rays look for ground below 18 metres only.
  const squeeze = Math.min(1, 14 / Math.max(top, 1));
  if (squeeze < 1) notes.push(`hills lowered to ${Math.round(squeeze * 100)} %`);
  const land = { step, n, heights: raw.map((h) => Math.round((h - base) * squeeze * 100)) };
  const field = (data.airfield ?? []).filter((s) => s.kind !== 'airport');
  const airfield: AirfieldData = {
    strips: field.flatMap((s) => (s.line ? [{ half: dm(s.kind === 'runway' ? 22.5 : 9), at: flat(pace(s.line as P[], 6)), ...(s.kind === 'runway' && { runway: 1 as const }) }] : [])),
    aprons: field.flatMap((s) => (s.rings && area(s.rings[0]!) > 25 ? [flat(simpleRing(s.rings[0]!, 0.5))] : [])),
  };
  const tram = ask.stops && tramLine(data.rails, half, ask.stops.map((s) => ({ name: s.name, at: projector(ask.lat, ask.lon)([s.lon, s.lat]) })));
  const draft: PlaceData = {
    key: ask.key, name: ask.name, place: ask.place, story: ask.story, region: regionAt(ask.lat, ask.lon),
    source: { text: `Map data © OpenStreetMap contributors, Overture Maps Foundation${data.sources.includes(WORLD) ? `. Heights ${NOTICE}` : ''}`, url: 'https://www.openstreetmap.org/copyright' },
    half, margin: MARGIN, ...(data.turn && { turn: data.turn }), land, water: waters.length ? -130 : -100000, houses: [], streets, bridges: [], waters: waters.map(flat), rails: [], parking: parking.map((p) => flat(pace(p, 2.9))),
    lawns: data.ground.filter((g) => /^(grass|garden|park|grassland|playground|recreation|meadow|golf)/.test(g.kind) && area(g.rings[0]!) > 25).map((g) => flat(simpleRing(g.rings[0]!, 0.5))),
    plazas: data.ground.filter((g) => g.kind === 'pedestrian').map((g) => flat(simpleRing(g.rings[0]!, 0.4))),
    crossings: data.roads.filter((r) => r.use === 'crosswalk' && !r.bridge && !r.tunnel).map((r) => flat(r.points)),
    tracks: data.rails.filter((r) => !r.bridge && !r.tunnel && !(tram && r.kind === 'tram')).map((r) => flat(pace(r.points, 3))),
    ...(tram && { tram }),
    ...(field.length && { airfield }), ...(dry(ask.lat, ask.lon) && { dry: true as const }),
    signals: [], trees: data.trees.flatMap(([x, z]) => [dm(x), dm(z)]), palms: Math.abs(ask.lat) < 31 || (ask.lat < 35 && ask.lon < -114 && ask.lon > -130), snow: Math.abs(ask.lat) > 33,
    names: [], spawns: [[], []], pairs: [], between: [], supplies: [], views: { menu: spot0, street: spot0, open: spot0, hill: spot0 },
  };
  const before = new Land(draft);

  const bridges: BridgeData[] = [];
  for (const l of lines) {
    let run: number[] = [];
    for (let i = 0; i <= l.points.length; i++) {
      if (i < l.points.length && wet(l.points[i]!)) {
        run.push(i);
        continue;
      }
      if (run.length > 1) {
        const a = Math.max(0, run[0]! - 3);
        const b = Math.min(l.points.length - 1, run.at(-1)! + 3);
        const at = l.points.slice(a, b + 1);
        // A street that ends in the water, at the limit of the data, stays level.
        const end = (p: P, other: number): number => (wet(p) ? other : before.heightAt(...p));
        const first = end(at[0]!, 0.6);
        const last = end(at.at(-1)!, first);
        const y = at.map((_, k) => {
          const s = k / (at.length - 1);
          return Math.round((first + (last - first) * s + Math.min(1.6, at.length * 0.045) * 4 * s * (1 - s)) * 100);
        });
        bridges.push({ half: dm(l.half + 1.6), at: flat(at), y });
      }
      run = [];
    }
  }
  draft.bridges = bridges;

  // Railings stand behind a paved strip along the water.
  const spans = bridges.map((b) => ({ line: points(b.at), wide: b.half / 10 + 0.4 }));
  const rails: number[][] = [];
  for (const w of waters) {
    const sign = w.reduce((s, p, i) => s + p[0] * w[(i + 1) % w.length]![1] - w[(i + 1) % w.length]![0] * p[1], 0) > 0 ? 1 : -1;
    const ring = pace([...w, w[0]!], 1);
    const out = ring.map((p, i): P => {
      const [a, b] = [ring[Math.max(0, i - 2)]!, ring[Math.min(ring.length - 1, i + 2)]!];
      const len = dist(a, b) || 1;
      return [p[0] + ((b[1] - a[1]) / len) * sign * (QUAY - 0.5), p[1] - ((b[0] - a[0]) / len) * sign * (QUAY - 0.5)];
    });
    const fine = out.map((p, i) => {
      const s = ring[i]!;
      if (Math.max(Math.abs(p[0]), Math.abs(p[1])) > half || Math.max(Math.abs(s[0]), Math.abs(s[1])) > reach - 4) return false;
      if (wet(p) || indoors(p)) return false;
      return !spans.some((b) => b.line.some((q, k) => k > 0 && toSegment(p, b.line[k - 1]!, q) < b.wide));
    });
    for (let i = 0; i + 1 < out.length; ) {
      if (!fine[i]) {
        i++;
        continue;
      }
      // As far as it stays straight.
      let j = i + 1;
      while (j < out.length && fine[j] && j - i < 9 && out.slice(i, j + 1).every((p) => toSegment(p, out[i]!, out[j]!) < 0.25)) j++;
      j--;
      if (j > i) {
        const [a, b] = [out[i]!, out[j]!];
        rails.push([dm((a[0] + b[0]) / 2), dm((a[1] + b[1]) / 2), dm(dist(a, b) / 2 + 0.1), angle(b[0] - a[0], b[1] - a[1])]);
      }
      i = Math.max(j, i + 1);
    }
  }
  draft.rails = rails;

  // Traffic lights where two larger streets cross.
  const seen: P[] = [];
  const big = lines.filter((l) => l.rank > 1);
  for (const [i, a] of big.entries()) for (const b of big.slice(i + 1)) {
    if (a.name === b.name) continue;
    for (let k = 1; k < a.points.length; k++) {
      const p = a.points[k]!;
      if (Math.max(Math.abs(p[0]), Math.abs(p[1])) > half) continue;
      const m = b.points.findIndex((q, h) => h > 0 && toSegment(p, b.points[h - 1]!, q) < 1.6);
      if (m < 1 || seen.some((q) => dist(p, q) < 22)) continue;
      seen.push(p);
      const u = (l: P[], h: number): P => {
        const d = dist(l[h - 1]!, l[h]!) || 1;
        return [(l[h]![0] - l[h - 1]![0]) / d, (l[h]![1] - l[h - 1]![1]) / d];
      };
      const [da, db] = [u(a.points, k), u(b.points, m)];
      for (const s of [1, -1]) {
        const x = p[0] + s * (da[0] * (b.half + 1) + db[0] * (a.half + 1));
        const z = p[1] + s * (da[1] * (b.half + 1) + db[1] * (a.half + 1));
        draft.signals = [...draft.signals, [dm(x), dm(z), angle(-s * db[0], -s * db[1])]];
      }
    }
  }
  lap('streets, river and bridges');

  const marks: MarkData[] = [];
  const famed = models(data, ask.landmarks ?? [], half, marks);
  // Landmarks come last, so that the others keep their looks when one is added.
  draft.houses = [...houses(data, lines, notes, marks, famed.covers), ...famed.out];
  if (marks.length) draft.marks = marks;
  const names = new Map<string, P[]>();
  for (const l of lines) if (l.rank > 0 && l.name) {
    const on = l.points.filter((p) => Math.max(Math.abs(p[0]), Math.abs(p[1])) < half);
    if (length(on) > Math.max(70, length(names.get(l.name) ?? []))) names.set(l.name, on);
  }
  const famous = data.buildings.flatMap((b) => {
    const m = b.outline.reduce((s, p): P => [s[0] + p[0] / b.outline.length, s[1] + p[1] / b.outline.length], [0, 0] as P);
    return b.tags.name && !famed.covers(b) && Math.max(Math.abs(m[0]), Math.abs(m[1])) < half - 10 && !/garage|parking/i.test(b.tags.name) ? [{ text: b.tags.name, m, worth: (metres(b.tags.height) ?? 6) * 40 + area(b.outline) }] : [];
  }).sort((a, b) => b.worth - a.worth).slice(0, 16);
  draft.names = [...famed.names, ...famous.map((f) => ({ text: f.text, at: flat([f.m]) })), ...[...names].map(([text, at]) => ({ text, at: flat(at.filter((_, i) => i % 3 === 0 || i === at.length - 1)) }))];
  lap('buildings');

  const cover = coverFor(draft, !!draft.dry);
  if (cover) {
    Object.assign(draft, { banks: cover.banks, stores: cover.stores, trees: [...draft.trees, ...cover.trees] });
    notes.push(`open ground with ${cover.banks.length} banks, ${cover.stores.length} containers and trucks, ${cover.trees.length / 2} trees`);
  }
  try {
    fair(draft, lines, notes, !!cover);
  } catch (e) {
    if (cover) throw e;
    // The streets alone are not enough, so tanks may also start and fight beside them.
    fair(draft, lines, notes, true);
  }
  lap('fair places');
  return { data: draft, times, notes };
}

const spot0 = { x: 0, z: 0, yaw: 0 };

/** Chooses starting places, command posts and supplies, so that both teams have equally far to go. */
function fair(data: PlaceData, lines: readonly Line[], notes: string[], open: boolean): void {
  const { half } = data;
  // One world without any of them, to measure ways in.
  const probe = new World(5, placePlan(MapId.Made, { ...data, spawns: [[[0, 0, 0]], [[0, 0, 0]]], pairs: [[[0, 0, 0], [900, 900, 0]], [[-900, -900, 0], [-900, 900, 0]]], between: [[900, -900, 0]] }));
  const nav = new Nav(probe);
  const clear = (x: number, z: number, r: number): boolean => {
    let ok = true;
    probe.near(x, z, r + 1, (s) => {
      if (!ok || (s.kind >= Kind.Car && ![Kind.Parapet, Kind.Pillar, Kind.Edge, Kind.Container, Kind.Freight].includes(s.kind as never))) return;
      const [dx, dz] = [x - s.x, z - s.z];
      if (Math.abs(dx * s.cos - dz * s.sin) - s.hx < r && Math.abs(dx * s.sin + dz * s.cos) - s.hz < r) ok = false;
    });
    return ok;
  };
  interface Place extends Spot { line: Line; i: number }
  const all: Place[] = [];
  for (const line of lines) {
    if (!line.rank || line.half < 4) continue;
    for (let i = 2; i < line.points.length - 2; i += 3) {
      const [x, z] = line.points[i]!;
      if (Math.max(Math.abs(x), Math.abs(z)) > half - 16 || !nav.open(x, z) || !clear(x, z, 3.4) || probe.plan.deep(x, z, -9)) continue;
      const [a, b] = [line.points[i - 1]!, line.points[i + 1]!];
      all.push({ x, z, yaw: Math.atan2(b[0] - a[0], b[1] - a[1]), line, i });
    }
  }
  const free = (x: number, z: number): boolean => Math.max(Math.abs(x), Math.abs(z)) < half - 16 && nav.open(x, z) && clear(x, z, 3.6) && !probe.plan.deep(x, z, probe.terrain(x, z));
  const beside: Place[][] = [];
  if (open) {
    // Away from streets every dry and level spot will do.
    const n = Math.floor((half - 20) / 34);
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      const [x, z] = [i * 34, j * 34];
      if (!free(x, z)) continue;
      const yaw = Math.atan2(-x, -z || 1);
      const [sx, sz] = [Math.cos(yaw), -Math.sin(yaw)];
      const spot = (k: number): Place => ({ x: x + sx * k, z: z + sz * k, yaw, line: lines[0] ?? { name: '', half: 0, rank: 0, points: [] }, i: -1 - Math.abs(i * 97 + j) });
      if (all.every((p) => Math.hypot(p.x - x, p.z - z) > 24)) all.push(spot(0));
      const four = [-18, -6, 6, 18].map(spot);
      if (four.every((p) => free(p.x, p.z) && Math.abs(probe.terrain(p.x, p.z) - probe.terrain(p.x + 3, p.z + 3)) < 0.8)) beside.push(four);
    }
    const share = all.length / (2 * n + 1) ** 2;
    if (share < 0.15) throw new Error(`Only ${Math.round(share * 100)} % of the ground can be driven on`);
  }
  const pack = (p: Spot): number[] => [dm(p.x), dm(p.z), Math.round(p.yaw * 1024)];
  // Four tanks in a row, for every place where that is possible.
  const rows = all.flatMap((p) => {
    if (p.i < 0) return [];
    const four = [0, 4, 8, 12].map((k) => all.find((q) => q.line === p.line && Math.abs(q.i - p.i - k) < 2) ?? null);
    return four.every((q) => q !== null) ? [four as Place[]] : [];
  });
  rows.push(...beside);
  const field = (p: Spot): Float32Array => nav.flood(p.x, p.z);
  const to = (f: Float32Array, p: Spot): number => nav.reading(f, p.x, p.z);
  // Tries the far ends of the map against each other, and keeps the pair that suits both best.
  let best: { score: number; a: Place[]; b: Place[]; fa: Float32Array; fb: Float32Array } | null = null;
  const rim = rows.filter((r) => Math.max(Math.abs(r[0]!.x), Math.abs(r[0]!.z)) > half * 0.62);
  const tries: Place[][] = [];
  for (const [sx, sz] of [[-1, -1], [1, 1], [-1, 1], [1, -1], [-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
    const pick = rim.sort((p, q) => q[0]!.x * sx + q[0]!.z * sz - p[0]!.x * sx - p[0]!.z * sz)[0];
    if (pick) tries.push(pick);
  }
  const fields = tries.map((r) => field(r[0]!));
  for (let i = 0; i < tries.length; i++) for (let j = i + 1; j < tries.length; j++) {
    const [a, b, fa, fb] = [tries[i]!, tries[j]!, fields[i]!, fields[j]!];
    const way = to(fa, b[0]!);
    if (!(way < Infinity) || way < half) continue;
    // Far apart, so that the match uses the whole map, but not so far that the drive gets dull.
    const apart = Math.hypot(a[0]!.x - b[0]!.x, a[0]!.z - b[0]!.z) / half;
    const near = all.filter((p) => Math.abs(to(fa, p) - to(fb, p)) < way * 0.25).length / all.length;
    const reach = all.filter((p) => to(fa, p) < Infinity).length / all.length;
    const score = apart * 2 + near * 3 + reach * 6 - Math.max(0, way / half - 2.8);
    if (!best || score > best.score) best = { score, a, b, fa, fb };
  }
  if (!best) throw new Error('No two starting places are connected');
  const { fa, fb } = best;
  const way = to(fa, best.b[0]!);
  const inward = (team: Place[], f: Float32Array): number[][] => team.map((p) => {
    // Look the way that leads to the other team.
    const [dx, dz] = [Math.sin(p.yaw) * 12, Math.cos(p.yaw) * 12];
    const ahead = nav.reading(f, p.x + dx, p.z + dz) < nav.reading(f, p.x - dx, p.z - dz);
    return pack(ahead ? p : { ...p, yaw: p.yaw + Math.PI });
  });
  data.spawns = [inward(best.a, fb), inward(best.b, fa)];
  const usable = all.map((p) => ({ p, a: to(fa, p), b: to(fb, p) })).filter((q) => Math.min(q.a, q.b) > way * 0.16 && q.a < Infinity && q.b < Infinity);
  const shuffled = usable.sort((p, q) => (hashInt(p.p.i, dm(p.p.x) & 0xffff) >>> 0) - (hashInt(q.p.i, dm(q.p.x) & 0xffff) >>> 0));
  const taken: Spot[] = [];
  const room = (p: Spot, d: number): boolean => taken.every((q) => Math.hypot(p.x - q.x, p.z - q.z) > d);
  const pairs = (most: number, apart: number, slack: number, reach: number): [Spot, Spot][] => {
    const out: [Spot, Spot][] = [];
    for (const p of shuffled) {
      if (out.length >= most) break;
      if (p.a > p.b * 0.92 || p.a > way * reach || !room(p.p, apart)) continue;
      let mate: (typeof usable)[number] | null = null;
      let least = slack;
      for (const q of shuffled) {
        const off = Math.abs(q.b - p.a) + Math.abs(q.a - p.b) * 0.6;
        if (off < least && Math.hypot(q.p.x - p.p.x, q.p.z - p.p.z) > 70 && room(q.p, apart)) [least, mate] = [off, q];
      }
      if (!mate) continue;
      out.push([p.p, mate.p]);
      taken.push(p.p, mate.p);
    }
    return out;
  };
  // Asks for less where the streets do not give more.
  for (const [apart, slack] of [[95, 26], [80, 40], [66, 60], [64, 90]] as const) {
    taken.length = 0;
    const middle = shuffled.filter((q) => Math.abs(q.a - q.b) < slack).sort((p, q) => p.a - q.a);
    const between: Spot[] = [];
    for (const q of middle) if (between.length < 3 && room(q.p, 64)) {
      between.push(q.p);
      taken.push(q.p);
    }
    const found = pairs(6, apart, slack, 0.95);
    data.between = between.map(pack);
    data.pairs = found.map(([p, q]) => [pack(p), pack(q)] as const);
    if (found.length >= 4 && between.length >= 2) break;
  }
  if (data.pairs.length < 2 || !data.between.length) throw new Error('Not enough fair places for command tanks');
  const depots = pairs(Math.round(8 * Math.max(1, half / 403) ** 1.5), 34, 70, 1);
  data.supplies = depots.flatMap(([p, q], i) => [p, q].map((s) => [dm(s.x), dm(s.z), i % 2]));
  notes.push(`${lines.filter((l) => l.rank).length} streets, ${data.bridges.length} bridges, start to start ${Math.round(way)} m, ${data.pairs.length} pairs and ${data.between.length} places between for command tanks, ${data.supplies.length} supply points`);

  if (open) {
    // How far tanks see each other decides from how far they fight.
    const seen = all.filter((_, i) => i % Math.ceil(all.length / 80) === 0).flatMap((p) => Array.from({ length: 8 }, (_, k) => {
      const yaw = (k * Math.PI) / 4;
      return Math.min(probe.raycast(p.x, probe.terrain(p.x, p.z) + 2.2, p.z, Math.sin(yaw), 0, Math.cos(yaw), 600)?.t ?? 600, 600);
    })).sort((a, b) => a - b);
    const mid = seen[seen.length >> 1]!;
    const far = Math.round(Math.min(350, Math.max(200, mid * 1.7)) / 10) * 10;
    data.fight = [Math.round(far * 0.055) * 10, far];
    notes.push(`clear for ${Math.round(mid)} m in the middle of all looks, ${Math.round(seen[Math.floor(seen.length * 0.9)]!)} m in one of ten`);
  }

  // Views: along a street with the longest clear line, and towards the tall buildings.
  const eye = 2.6;
  const sight = (p: Spot, yaw: number): number => {
    const y = probe.terrain(p.x, p.z) + eye;
    return probe.raycast(p.x, y, p.z, Math.sin(yaw), 0.02, Math.cos(yaw), 400)?.t ?? 400;
  };
  const towers = data.houses.filter((h) => !h.far && h.tall > 300).map((h) => ({ x: h.boxes[0]![0]! / 10, z: h.boxes[0]![1]! / 10, tall: h.tall / 10 }));
  const scored = all.flatMap((p) => [p.yaw, p.yaw + Math.PI].map((yaw) => {
    const s = sight(p, yaw);
    const tall = towers.reduce((sum, w) => {
      const [dx, dz] = [w.x - p.x, w.z - p.z];
      const d = Math.hypot(dx, dz);
      return d > 25 && d < 330 && (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / d > 0.85 ? sum + Math.min(1, (w.tall * 2) / d) : sum;
    }, 0);
    return { p: { x: Math.round(p.x * 10) / 10, z: Math.round(p.z * 10) / 10, yaw: Math.round(yaw * 100) / 100 }, s, tall, mid: Math.hypot(p.x, p.z) };
  }));
  const top = (worth: (q: (typeof scored)[number]) => number): Spot => scored.reduce((a, b) => (worth(b) > worth(a) ? b : a)).p;
  data.views = {
    menu: top((q) => Math.min(q.s, 160) / 80 + q.tall), street: top((q) => Math.min(q.s, 120) / 80 + q.tall * 0.6 - q.mid / 150), open: top((q) => q.s / 100 + q.tall * 0.1), hill: top((q) => q.tall * 0.4 + q.mid / 200 + Math.min(q.s, 200) / 100),
  };
}

export { fillRing };
