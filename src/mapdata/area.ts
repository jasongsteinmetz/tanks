// Map data of a real place: streets, buildings, water, ground cover, trees and heights around a
// middle. Positions are metres from that middle, x east and z south, as on the maps of the game.

export type Point = [x: number, z: number];
/** An outline, followed by its holes. */
export type Rings = Point[][];

export interface Building {
  outline: Point[];
  holes?: Point[][];
  /** OpenStreetMap tags as far as the source knows them, in the form that the template buildings read. */
  tags: Record<string, string>;
  /** Element in OpenStreetMap, such as `w465277735`. Missing for buildings found on aerial pictures. */
  osm?: string;
}

export interface Way {
  points: Point[];
  /** Value of `highway` or `railway` in OpenStreetMap. */
  kind: string;
  name?: string;
  /** Kind of service road or path, such as `parking_aisle` or `sidewalk`. */
  use?: string;
  bridge?: true;
  tunnel?: true;
  /** Storey of a street above or below others. */
  level?: number;
  width?: number;
  surface?: string;
}

export interface Water {
  kind: string;
  name?: string;
  rings?: Rings;
  /** The middle of a stream or river that has no outline. */
  line?: Point[];
}

export interface Ground {
  kind: string;
  name?: string;
  rings: Rings;
}

/** A runway, taxiway or parking area of an airfield, or the whole of it. */
export interface Strip {
  kind: 'runway' | 'taxiway' | 'apron' | 'airport';
  name?: string;
  line?: Point[];
  rings?: Rings;
}

export interface Terrain {
  /** Metres between samples. */
  step: number;
  /** Samples on each side. The first is in the north-west corner, and rows run east. */
  n: number;
  /** Metres above sea level. */
  heights: Float32Array;
}

export interface Area {
  lat: number;
  lon: number;
  /** Half the side of the square. */
  half: number;
  /** Which way the top of the square looks, in degrees clockwise from north. Missing where that is north. */
  turn?: number;
  /** Edition of Overture Maps. */
  release: string;
  /** Where the data comes from, for the credits. */
  sources: string[];
  buildings: Building[];
  roads: Way[];
  rails: Way[];
  water: Water[];
  ground: Ground[];
  trees: Point[];
  /** Missing where there is none, and in files from before airfields were read. */
  airfield?: Strip[];
  /** Missing where there is no survey. */
  terrain: Terrain | null;
}

const METRES = 111320;
const round = (v: number): number => Math.round(v * 10) / 10 || 0;

/** Turns longitude and latitude into metres from a middle, to 10 cm. */
export function projector(lat: number, lon: number): (p: readonly number[]) => Point {
  const kx = METRES * Math.cos((lat * Math.PI) / 180);
  return (p) => [round((p[0]! - lon) * kx), round((lat - p[1]!) * METRES)];
}

export function placeAt(lat: number, lon: number, x: number, z: number): { lat: number; lon: number } {
  return { lat: lat - z / METRES, lon: lon + x / (METRES * Math.cos((lat * Math.PI) / 180)) };
}

/** West, south, east and north of a square. */
export function bounds(lat: number, lon: number, half: number): [number, number, number, number] {
  const a = placeAt(lat, lon, -half, half);
  const b = placeAt(lat, lon, half, -half);
  return [a.lon, a.lat, b.lon, b.lat];
}

const SIDES = [[0, 1], [0, -1], [1, 1], [1, -1]] as const;

/** The part of an outline inside the square. */
export function clipRing(ring: readonly Point[], half: number): Point[] {
  let out = [...ring];
  for (const [axis, sign] of SIDES) {
    const from = out;
    out = [];
    from.forEach((p, i) => {
      const q = from[(i + 1) % from.length]!;
      const [a, b] = [half - sign * p[axis], half - sign * q[axis]];
      if (a >= 0) out.push(p);
      if (a > 0 !== b > 0 && a !== 0 && b !== 0) out.push([round(p[0] + ((q[0] - p[0]) * a) / (a - b)), round(p[1] + ((q[1] - p[1]) * a) / (a - b))]);
    });
  }
  return out.length > 2 ? out : [];
}

function clipRings(rings: Rings, half: number): Rings {
  const outer = clipRing(rings[0]!, half);
  return outer.length ? [outer, ...rings.slice(1).map((r) => clipRing(r, half)).filter((r) => r.length)] : [];
}

/** The parts of a line inside the square. It can leave and come back. */
export function clipLine(line: readonly Point[], half: number): Point[][] {
  const out: Point[][] = [];
  let open: Point[] | null = null;
  for (let i = 1; i < line.length; i++) {
    const [p, q] = [line[i - 1]!, line[i]!];
    let [from, to] = [0, 1];
    for (const [axis, sign] of SIDES) {
      const [a, b] = [half - sign * p[axis], half - sign * q[axis]];
      if (a < 0 && b < 0) to = -1;
      else if (a < 0) from = Math.max(from, a / (a - b));
      else if (b < 0) to = Math.min(to, a / (a - b));
    }
    if (from >= to) {
      open = null;
      continue;
    }
    const at = (t: number): Point => (t === 0 ? p : t === 1 ? q : [round(p[0] + (q[0] - p[0]) * t), round(p[1] + (q[1] - p[1]) * t)]);
    if (!open || from > 0) out.push((open = [at(from)]));
    open.push(at(to));
    if (to < 1) open = null;
  }
  return out;
}

/** Height of the ground, between the samples. */
export function heightAt(t: Terrain, x: number, z: number): number {
  const half = ((t.n - 1) * t.step) / 2;
  const u = Math.min(t.n - 1, Math.max(0, (x + half) / t.step));
  const v = Math.min(t.n - 1, Math.max(0, (z + half) / t.step));
  const i = Math.min(t.n - 2, Math.floor(u));
  const j = Math.min(t.n - 2, Math.floor(v));
  const [a, b] = [u - i, v - j];
  const h = (di: number, dj: number): number => t.heights[(j + dj) * t.n + i + di]!;
  return (h(0, 0) * (1 - a) + h(1, 0) * a) * (1 - b) + (h(0, 1) * (1 - a) + h(1, 1) * a) * b;
}

const touches = (o: readonly Point[], half: number): boolean =>
  SIDES.every(([axis, sign]) => o.some((p) => sign * p[axis] <= half));

/** How much larger a square that looks north has to be to hold one that is turned by some degrees. */
export const widen = (turn: number): number => Math.abs(Math.cos((turn * Math.PI) / 180)) + Math.abs(Math.sin((turn * Math.PI) / 180));

/** The same angle for a square: more than -45 and at most 45 degrees. */
export const quarter = (turn: number): number => 45 - ((((45 - turn) % 90) + 90) % 90);

const LANES = /^(service|footway|path|steps|cycleway|track|pedestrian|bridleway|motorway|trunk|unknown)$/;

/**
 * Turn that lines a square up with most of the streets in it, in degrees. Zero where they run in all
 * directions, as in old towns.
 */
export function alongStreets(area: Pick<Area, 'roads' | 'airfield'>, half: number): number {
  const bins = new Float64Array(90);
  const parts: [deg: number, len: number][] = [];
  let all = 0;
  // An airfield is laid out along its runways.
  const strips = (area.airfield ?? []).flatMap((s) => (s.line && s.kind === 'runway' ? Array<Way>(6).fill({ kind: 'runway', points: s.line }) : []));
  for (const r of [...area.roads, ...strips]) {
    if (LANES.test(r.kind) || r.use === 'link') continue;
    for (let i = 1; i < r.points.length; i++) {
      const [[ax, az], [bx, bz]] = [r.points[i - 1]!, r.points[i]!];
      const off = Math.hypot((ax + bx) / 2, (az + bz) / 2) / half;
      if (off > 1.2) continue;
      // The streets around the middle count most.
      const len = Math.hypot(bx - ax, bz - az) * (1.4 - off);
      const deg = quarter((Math.atan2(bz - az, bx - ax) * 180) / Math.PI);
      parts.push([deg, len]);
      all += len;
      for (let k = -3; k <= 3; k++) bins[(Math.round(deg) + k + 180) % 90]! += len * (4 - Math.abs(k));
    }
  }
  const best = bins.indexOf(Math.max(...bins));
  let [sum, near] = [0, 0];
  for (const [deg, len] of parts) {
    const off = quarter(deg - best);
    if (Math.abs(off) > 6) continue;
    sum += off * len;
    near += len;
  }
  return near && near / all > GRID ? Math.round(quarter(best + sum / near) * 10) / 10 || 0 : 0;
}

/** Share of the streets that have to run along a grid. Without any order it would be 0.13. */
const GRID = 0.3;

/** A smaller square out of a larger one, with its own middle and turn. Houses on the edge stay whole. */
export function cut(area: Area, lat: number, lon: number, half: number, turn = 0): Area {
  const [dx, dz] = projector(area.lat, area.lon)([lon, lat]);
  const [sin, cos] = [Math.sin((turn * Math.PI) / 180), Math.cos((turn * Math.PI) / 180)];
  const spin = (x: number, z: number): Point => [round(x * cos + z * sin), round(z * cos - x * sin)];
  const move = (l: readonly Point[]): Point[] => l.map((p) => spin(p[0] - dx, p[1] - dz));
  const ways = (list: Way[]): Way[] => list.flatMap((w) => clipLine(move(w.points), half).map((points) => ({ ...w, points })));
  const cover = <T extends { rings?: Rings }>(o: T): T[] => {
    const rings = clipRings(o.rings!.map(move), half);
    return rings.length ? [{ ...o, rings }] : [];
  };
  let terrain: Terrain | null = null;
  if (area.terrain) {
    const step = area.terrain.step;
    const n = 2 * Math.ceil(half / step) + 1;
    const from = -((n - 1) * step) / 2;
    const heights = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const [x, z] = [from + i * step, from + j * step];
      heights[j * n + i] = heightAt(area.terrain, dx + x * cos - z * sin, dz + x * sin + z * cos);
    }
    terrain = { step, n, heights };
  }
  return {
    ...area,
    lat,
    lon,
    half,
    ...(turn && { turn }),
    buildings: area.buildings.flatMap((b) => {
      const outline = move(b.outline);
      return touches(outline, half) ? [{ ...b, outline, ...(b.holes && { holes: b.holes.map(move) }) }] : [];
    }),
    roads: ways(area.roads),
    rails: ways(area.rails),
    water: area.water.flatMap((w) => (w.rings ? cover(w) : clipLine(move(w.line!), half).map((line) => ({ ...w, line })))),
    ground: area.ground.flatMap(cover),
    ...(area.airfield && { airfield: area.airfield.flatMap((s): Strip[] => (s.rings ? cover(s) : clipLine(move(s.line!), half).map((line) => ({ ...s, line })))) }),
    trees: move(area.trees).filter((p) => Math.abs(p[0]) <= half && Math.abs(p[1]) <= half),
    terrain,
  };
}

/** Text form. Heights are kept as steps of 10 cm from their western neighbour, which packs well. */
export function encode(area: Area): string {
  const t = area.terrain;
  let last = 0;
  const steps = t && Array.from(t.heights, (h, i) => {
    const v = Math.round(h * 10);
    const d = i % t.n ? v - last : v;
    last = v;
    return d;
  });
  return JSON.stringify({ format: FORMAT, ...area, terrain: t && { step: t.step, n: t.n, steps } });
}

/** Goes up when files of an older form can no longer be read. */
export const FORMAT = 1;

export function decode(text: string): Area {
  const { format, terrain: t, ...rest } = JSON.parse(text);
  if (format !== FORMAT) throw new Error(`Map data has format ${format}, but this version reads ${FORMAT}`);
  if (!t) return { ...rest, terrain: null };
  const heights = new Float32Array(t.steps.length);
  let v = 0;
  t.steps.forEach((d: number, i: number) => {
    v = i % t.n ? v + d : d;
    heights[i] = v / 10;
  });
  return { ...rest, terrain: { step: t.step, n: t.n, heights } };
}
