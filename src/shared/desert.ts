// Wadi al-Rimal, an invented oil field in the Gulf in February 1991. A highway full of wrecks
// crosses the map, with burning wells on both sides, a mud-brick village and an airfield.
// Roads, dunes and buildings are fixed and mirrored through the middle, so both teams find the
// same ground. The seed decides which wells burn and where wrecks and command tanks are.

import { MapId } from './config.ts';
import { Layout, type Plan } from './layout.ts';
import { clamp, hashInt, lerp, noise2, Rng, smoothstep } from './math.ts';
import { climate, Time, Weather } from './sky.ts';
import { HALF, apart, type Building, type Hole, Kind, type Patch, type Path, type Solid, type Spot, Style, within } from './things.ts';
import { curve, flip, heading, lineDistance, type P, snap } from './village.ts';

/** Looks of things that come in several forms, kept in the top bits of a solid's variant. */
export const Look = {
  // Brick
  Wall: 0, Ruin: 1,
  // Metal
  Pipe: 0,
  // Pillar and column
  Well: 0, Pumpjack: 1,
  // Container
  Crate: 0, Hulk: 1, Gun: 2,
  // Tree
  Palm: 0, Stump: 1, Bush: 2,
  // Shelter
  Tent: 0, Net: 1,
  // Van
  Truck: 0, Cargo: 1, Box: 2,
} as const;

const HIGHWAY_HALF: P[] = [[46, -8], [98, -30], [150, -56], [206, -70], [258, -68], [300, -62]];
/** One lane of the northern half. Its mirror image serves the south. */
const LANES: readonly { surface: Path['surface']; half: number; at: readonly P[] }[] = [
  // From the highway through the village to the northern edge.
  { surface: 'asphalt', half: 4.2, at: [[46, -8], [42, -50], [30, -96], [20, -140], [14, -176], [-6, -214], [-34, -250], [-44, -298]] },
  // From the highway up to the airfield.
  { surface: 'asphalt', half: 4.4, at: [[206, -70], [224, -106], [222, -150], [212, -190], [210, -232]] },
  // From the start to the village and on to the airfield.
  { surface: 'dirt', half: 4, at: [[-290, -236], [-248, -236], [-190, -228], [-130, -204], [-72, -186], [-24, -180], [14, -170], [64, -184], [108, -204], [150, -212]] },
  // From the start down to the oil field and the highway.
  { surface: 'dirt', half: 4, at: [[-248, -236], [-232, -180], [-206, -126], [-194, -60], [-176, 4], [-150, 56]] },
  // Through the oil field to the middle.
  { surface: 'dirt', half: 3.8, at: [[-206, -126], [-160, -88], [-112, -74], [-62, -66], [-16, -48], [42, -44]] },
  { surface: 'dirt', half: 3.8, at: [[-98, 30], [-104, -18], [-112, -74], [-98, -130], [-72, -186]] },
  // Along the western flank.
  { surface: 'dirt', half: 3.6, at: [[-232, -180], [-258, -110], [-264, -30], [-258, 68]] },
];

/** The highway runs through the middle and is its own mirror image. */
export const ROAD: readonly P[] = curve([...HIGHWAY_HALF.map(flip).reverse(), [0, 0], ...HIGHWAY_HALF]);
export const TRACKS: readonly Path[] = [
  { surface: 'asphalt', half: 6.2, points: ROAD },
  ...LANES.flatMap(({ surface, half, at }): Path[] => [{ surface, half, points: curve(at) }, { surface, half, points: curve(at.map(flip)) }]),
];

const patch = (cover: Patch['cover'], x: number, z: number, hx: number, hz: number, yaw = 0): Patch => ({ cover, x, z, hx, hz, yaw, sin: Math.sin(yaw), cos: Math.cos(yaw) });
/** Wells of the northern half. Oil stands around them. */
const WELLS: readonly P[] = [[-146, -34], [-72, -26], [-168, -112], [-60, -108], [84, -84]];
const NORTH: readonly Patch[] = [
  patch('runway', 196, -240, 86, 11, 0.04),
  patch('pad', 206, -203, 68, 9, 0.04),
  patch('yard', 14, -160, 46, 34),
  patch('yard', -128, -104, 25, 20, 0.2),
  patch('salt', -30, -112, 24, 34, 0.5),
  patch('salt', 120, -130, 34, 22, -0.4),
  ...WELLS.map(([x, z], i) => patch('oil', x + 2, z + 3, 9 + (i % 3) * 2, 7 + (i % 2) * 2, i * 0.9)),
];
/** The western depot lies where the airfield is in the north-east, and has a parking area for a runway. */
export const GROUNDS: readonly Patch[] = NORTH.flatMap((p) => [p, { ...p, cover: p.cover === 'runway' ? ('pad' as const) : p.cover, x: -p.x, z: -p.z }]);

const PAIRED: readonly Spot[] = [{ x: 22, z: -128, yaw: 3.3 }, { x: -128, z: -100, yaw: 1.4 }, { x: -108, z: -44, yaw: 2 }, { x: 180, z: -222, yaw: 4.4 }, { x: -60, z: -218, yaw: 1.2 }];
/** Equally far from both starting places. */
const BETWEEN: readonly Spot[] = [{ x: 118, z: -108, yaw: 3.9 }, { x: -118, z: 108, yaw: 0.8 }, { x: 174, z: -166, yaw: 3.6 }, { x: -174, z: 166, yaw: 0.5 }];
/** Ammunition (0) and repair (1) in the north. The south has the same. */
const SUPPLIES: readonly (readonly [number, number, 0 | 1])[] = [[-196, -84, 0], [-92, -152, 1], [-30, -52, 0], [28, -108, 1], [96, -196, 0], [206, -176, 1]];

interface Lot {
  style: Style;
  x: number;
  z: number;
  hx: number;
  hz: number;
  yaw: number;
  sin: number;
  cos: number;
  front: 0 | 1;
  eaves: number;
  /** Height of the parapet above the roof, or of the arch above its walls. */
  rise: number;
  hollow: boolean;
  keep: boolean;
}

const lot = (style: Style, x: number, z: number, hx: number, hz: number, yaw: number, front: 0 | 1, eaves: number, opt: Partial<Lot> = {}): Lot =>
  ({ style, x: snap(x), z: snap(z), hx: snap(hx), hz: snap(hz), yaw, sin: Math.sin(yaw), cos: Math.cos(yaw), front, eaves, rise: 0.7, hollow: false, keep: false, ...opt });
const twin = (l: Lot): Lot => lot(l.style, -l.x, -l.z, l.hx, l.hz, l.yaw + (l.yaw > 0 ? -3.140625 : 3.140625), l.front, l.eaves, { rise: l.rise, hollow: l.hollow, keep: l.keep });

function survey(verge: Float32Array): Lot[] {
  const lots: Lot[] = [];
  const both = (l: Lot): void => void lots.push(l, twin(l));
  // Water tower over the village.
  both(lot(Style.Watertower, 40, -152, 2.6, 2.6, 1.2, 0, 13.5, { rise: 5, keep: true }));
  // Hardened shelters beside the airfield, open at both ends, and its tower.
  for (const x of [148, 170, 192, 236, 258]) both(lot(Style.Bunker, x, -186 - (x - 200) * 0.04, 8, 9.5, 0.04, 0, 5.4, { rise: 3, hollow: true, keep: true }));
  both(lot(Style.Block, 124, -226, 5.5, 5.5, 0.04, 1, 7, { rise: 3.4, keep: true }));
  both(lot(Style.Shed, 240, -262, 7, 13, 1.6, 0, 5, { rise: 1.8, hollow: true }));
  // Tank farm, pump house and workshop of the oil field.
  for (const [x, z, r, h] of [[-150, -124, 8, 9], [-128, -130, 8, 9], [-140, -148, 6.4, 7.5], [66, -118, 7, 8]] as const) both(lot(Style.Silo, x, z, r * 0.94, r * 0.94, 0, 0, h, { rise: 1, keep: true }));
  both(lot(Style.Shed, -92, -98, 6, 10, 0.3, 0, 4.6, { rise: 1.6, hollow: true }));
  both(lot(Style.Block, -146, -78, 4.6, 6.6, -0.6, 1, 3.6, { hollow: true }));
  both(lot(Style.Shed, 70, -52, 5.4, 9, 1.3, 0, 4.4, { rise: 1.6, hollow: true }));
  both(lot(Style.Block, 180, -88, 4.6, 6.4, 0.3, 1, 3.6));

  const kept: P[] = [...PAIRED, ...BETWEEN].map((p): P => [p.x, p.z]);
  for (const [x, z] of SUPPLIES) kept.push([x, z]);
  const fits = (l: Lot): boolean => {
    const other = twin(l);
    if (Math.abs(l.x) > 272 || Math.abs(l.z) > 272) return false;
    if (kept.some(([x, z]) => within(l, x, z, 5) || within(other, x, z, 5))) return false;
    for (const o of lots) if (!apart(l, o, 1.2) || !apart(other, o, 1.2)) return false;
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) {
      const x = l.x + a * l.hx * l.cos + b * l.hz * l.sin;
      const z = l.z - a * l.hx * l.sin + b * l.hz * l.cos;
      if (TRACKS.some((p) => verge[at(x, z)]! < 4 && lineDistance(p.points, x, z) < p.half + 1.5)) return false;
    }
    return true;
  };
  // Houses along the two streets of the village, close together and none quite straight.
  const rng = new Rng(1991);
  const row = (lane: number, side: 1 | -1, from: number, to: number, setback: number): void => {
    const { points, half } = TRACKS[1 + lane * 2]!;
    for (let s = from; s < to; ) {
      const [x0, z0] = points[Math.floor(s / 3)]!;
      const [x1, z1] = points[Math.floor(s / 3) + 1]!;
      const len = Math.sqrt((x1 - x0) ** 2 + (z1 - z0) ** 2);
      const nx = (-side * (z1 - z0)) / len;
      const nz = (side * (x1 - x0)) / len;
      const tall = rng.chance(0.3);
      const hx = rng.range(4, 5.6);
      const hz = rng.range(4.2, 6.6);
      const off = half + setback + rng.range(0, 1.6) + hx;
      const l = lot(Style.Adobe, x0 - nx * off, z0 - nz * off, hx, hz, Math.round((heading(-nz, nx) + rng.range(-0.06, 0.06)) * 1024) / 1024, 1, tall ? rng.range(5.8, 6.6) : rng.range(3.1, 3.7), { hollow: !tall });
      if (!fits(l)) {
        s += 1.5;
        continue;
      }
      both(l);
      s += hz * 2 + (rng.chance(0.45) ? rng.range(1.4, 2.6) : rng.range(8, 12));
    }
  };
  row(0, 1, 92, 222, 2.4);
  row(0, -1, 92, 222, 2.4);
  row(2, 1, 222, 366, 2.2);
  row(2, -1, 222, 366, 2.2);
  row(0, 1, 104, 210, 19);
  row(0, -1, 104, 210, 19);
  return lots;
}

/** Banks pushed up by bulldozers, which hide the hull of a tank: ends, half width and height. */
const BERMS: readonly (readonly [number, number, number, number, number, number])[] = [
  [-226, -210, -218, -186, 8, 2.4], [-176, -196, -140, -178, 8, 2.3], [-236, -84, -222, -44, 8, 2.4], [-80, -150, -58, -140, 7, 2.1], [-40, -30, -8, -22, 7, 2],
  [-132, -4, -100, 6, 7, 2], [62, -146, 92, -160, 8, 2.3], [150, -110, 176, -124, 8, 2.3], [110, -52, 126, -62, 7, 2], [250, -120, 256, -88, 8, 2.4], [-128, -254, -92, -258, 9, 2.6], [60, -256, 90, -248, 9, 2.6],
  // Pits for guns and tanks, open to one side.
  [-206, -20, -196, -28, 6, 2.1], [-196, -28, -186, -20, 6, 2.1], [138, -84, 148, -92, 6, 2.1], [148, -92, 158, -84, 6, 2.1],
];
/** Trenches of the defenders, along which the sand was thrown up. */
const DUG: readonly (readonly P[])[] = [[[-186, -152], [-166, -160], [-150, -172], [-128, -170]], [[88, -14], [96, -4], [92, 8], [100, 18]], [[-28, -84], [-10, -88], [2, -100]]];
export const TRENCHES: readonly (readonly P[])[] = DUG.flatMap((t) => [curve(t, 2), curve(t.map(flip), 2)]);

interface Land {
  lots: readonly Lot[];
  holes: readonly Hole[];
  /** Heights every two metres, starting at -300. */
  height: Float32Array;
  /** Metres to the edge of the nearest way, up to 30. */
  verge: Float32Array;
  rough: Uint8Array;
}

const SIDE = 301;
const node = (i: number): number => i * 2 - 300;
const at = (x: number, z: number): number => clamp(Math.round((z + 300) / 2), 0, SIDE - 1) * SIDE + clamp(Math.round((x + 300) / 2), 0, SIDE - 1);
const SPAWNS: readonly P[] = [[-248, -236], [248, 236]];

/** Dunes with a long back and a sharp crest. */
function dunes(x: number, z: number): number {
  const bend = (noise2(x / 90 + 3.1, z / 90 + 8.7, 9101) - 0.5) * 60;
  const wave = (x * 0.82 + z * 0.57 + bend) / 58;
  const t = wave - Math.floor(wave);
  const back = t < 0.72 ? smoothstep(0, 0.72, t) : 1 - smoothstep(0.72, 1, t);
  return back * smoothstep(0.34, 0.72, noise2(x / 74 + 6.5, z / 74 + 1.5, 9102)) * 6.4 + noise2(x / 40 + 2.5, z / 40 + 4.5, 9103) * 1.5;
}

/** The land is the same for every seed, so it is only made once. */
let made: Land | null = null;
function land(): Land {
  if (made) return made;
  const height = new Float32Array(SIDE * SIDE);
  const verge = new Float32Array(SIDE * SIDE).fill(30);
  const paved = new Float32Array(SIDE * SIDE).fill(60);
  const trench = new Float32Array(SIDE * SIDE).fill(20);
  const rough = new Uint8Array(SIDE * SIDE).fill(1);
  const measure = (into: Float32Array, points: readonly P[], reach: number, less: number): void => {
    for (let k = 1; k < points.length; k++) {
      const piece = [points[k - 1]!, points[k]!];
      forGrid(points[k]![0], points[k]![1], reach, (o, x, z) => {
        into[o] = Math.min(into[o]!, lineDistance(piece, x, z) - less);
      });
    }
  };
  for (const p of TRACKS) {
    measure(verge, p.points, 34 + p.half, p.half);
    if (p.surface === 'asphalt') measure(paved, p.points, 60 + p.half, p.half);
  }
  for (const t of TRENCHES) measure(trench, t, 14, 0);
  const lots = survey(verge);

  const flat = GROUNDS.filter((p) => p.cover === 'runway' || p.cover === 'pad' || p.cover === 'yard');
  for (let j = 0; j < SIDE; j++) {
    for (let i = 0; i < SIDE; i++) {
      const x = node(i);
      const z = node(j);
      const o = j * SIDE + i;
      let h = Math.max(dunes(x, z), dunes(-x, -z));
      for (const [sx, sz] of SPAWNS) h *= smoothstep(20, 56, Math.sqrt((x - sx) ** 2 + (z - sz) ** 2));
      // Wells were drilled in the hollows between the dunes.
      for (const [wx, wz] of WELLS) for (const s of [1, -1]) h *= smoothstep(8, 34, Math.sqrt((x - wx * s) ** 2 + (z - wz * s) ** 2));
      for (const p of flat) {
        const a = Math.abs((x - p.x) * p.cos - (z - p.z) * p.sin) - p.hx;
        const b = Math.abs((x - p.x) * p.sin + (z - p.z) * p.cos) - p.hz;
        h *= smoothstep(3, 34, Math.max(a, b));
      }
      // Paved roads run on a low dam over level ground. Tracks follow the dunes.
      h = lerp(0.5, h, smoothstep(2, 46, paved[o]!)) * lerp(0.75, 1, smoothstep(0, 16, verge[o]!));
      for (const [ax, az, bx, bz, w, top] of BERMS) {
        for (const s of [1, -1]) h += top * (1 - smoothstep(w * 0.2, w, lineDistance([[ax * s, az * s], [bx * s, bz * s]], x, z)));
      }
      const t = trench[o]!;
      if (t < 9 && verge[o]! > 1) h += -1.5 * (1 - smoothstep(1, 3.4, t)) + 1.1 * smoothstep(2.4, 4.4, t) * (1 - smoothstep(4.8, 8.5, t));
      height[o] = h;
      if (verge[o]! < 0.5) rough[o] = 0;
    }
  }
  for (const l of lots) {
    const level = height[at(l.x, l.z)]!;
    forGrid(l.x, l.z, l.hx + l.hz + 8, (o, x, z) => {
      const dx = x - l.x;
      const dz = z - l.z;
      const out = Math.max(Math.abs(dx * l.cos - dz * l.sin) - l.hx - 1.5, Math.abs(dx * l.sin + dz * l.cos) - l.hz - 1.5);
      height[o] = lerp(level, height[o]!, smoothstep(0, 6, out));
    });
  }
  const holes: Hole[] = [];
  const rng = new Rng(1990);
  for (let n = 0; n < 400 && holes.length < 84; n++) {
    const x = snap(rng.range(-270, 270));
    const z = snap(rng.range(-270, 0));
    // Bombs came down thickest around the airfield.
    const r = snap(rng.range(2.4, z < -170 && x > 100 ? 6 : 4.6));
    if (verge[at(x, z)]! < r * 0.6 || trench[at(x, z)]! < 9 || lots.some((l) => within(l, x, z, r + 1)) || SPAWNS.some((s) => (s[0] - x) ** 2 + (s[1] - z) ** 2 < 34 ** 2)
      || [...PAIRED, ...BETWEEN].some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 10 ** 2) || WELLS.some((w) => (w[0] - x) ** 2 + (w[1] - z) ** 2 < 14 ** 2) || holes.some((h) => (h.x - x) ** 2 + (h.z - z) ** 2 < (h.r + r + 3) ** 2)) continue;
    holes.push({ x, z, r }, { x: -x, z: -z, r });
  }
  for (const h of holes) {
    forGrid(h.x, h.z, h.r * 1.8, (o, x, z) => {
      const d = Math.sqrt((x - h.x) ** 2 + (z - h.z) ** 2) / h.r;
      height[o]! += h.r * (-0.24 * (1 - smoothstep(0, 1, d)) + 0.06 * smoothstep(0.7, 1, d) * (1 - smoothstep(1.1, 1.8, d)));
    });
  }
  made = { lots, holes, height, verge, rough };
  return made;
}

function forGrid(x: number, z: number, reach: number, fn: (o: number, x: number, z: number) => void): void {
  const i1 = Math.min(SIDE - 1, Math.ceil((x + reach + 300) / 2));
  const j1 = Math.min(SIDE - 1, Math.ceil((z + reach + 300) / 2));
  for (let j = Math.max(0, Math.floor((z - reach + 300) / 2)); j <= j1; j++) for (let i = Math.max(0, Math.floor((x - reach + 300) / 2)); i <= i1; i++) fn(j * SIDE + i, node(i), node(j));
}

function heightAt(x: number, z: number): number {
  const { height } = land();
  const u = clamp((x + 300) / 2, 0, SIDE - 1.001);
  const v = clamp((z + 300) / 2, 0, SIDE - 1.001);
  const i = Math.floor(u);
  const j = Math.floor(v);
  const o = j * SIDE + i;
  const a = height[o]! + (height[o + 1]! - height[o]!) * (u - i);
  const b = height[o + SIDE]! + (height[o + SIDE + 1]! - height[o + SIDE]!) * (u - i);
  return a + (b - a) * (v - j);
}

/** Clear of the high dunes at the limit of the map. */
const inside = (x: number, z: number): boolean => Math.abs(x) < 284 && Math.abs(z) < 284;

class DesertLayout extends Layout {
  private readonly land = land();

  run(): void {
    const { w } = this;
    w.paths.push(...TRACKS);
    w.patches.push(...GROUNDS);
    w.holes.push(...this.land.holes);
    this.edges();
    for (const l of this.land.lots) this.lot(l);
    this.wells();
    this.pipes();
    this.positions();
    this.airfield();
    this.village();
    this.convoy();
    this.poles();
    this.wilds();
    this.sites();
  }

  private put(kind: Kind, look: number, x: number, z: number, hx: number, hz: number, h: number, yaw = 0, y0?: number): Solid {
    const s = this.add(kind, snap(x), snap(z), hx, hz, h, { yaw: Math.round(yaw * 1024) / 1024, y0 });
    s.variant = (s.variant & 4095) | (look << 12);
    return s;
  }

  /** Puts a thing down only where nothing else stands. True if there was room. */
  private place(kind: Kind, look: number, x: number, z: number, hx: number, hz: number, h: number, yaw: number, room = 0.7): boolean {
    if (SUPPLIES.some((p) => [1, -1].some((s) => (p[0] * s - x) ** 2 + (p[1] * s - z) ** 2 < 64))) return false;
    if (!inside(x, z) || !this.free(x, z, Math.max(hx, hz) + room - 0.4)) return false;
    this.put(kind, look, x, z, hx, hz, h, yaw);
    return true;
  }

  /** Beside the ways, not on them. */
  private open(x: number, z: number, pad: number): boolean {
    return this.land.verge[at(x, z)]! > pad && inside(x, z);
  }

  private edges(): void {
    const { plan } = this.w;
    for (let i = 0; i < 20; i++) {
      const m = -277.4 + i * 29.2;
      for (const side of [-1, 1]) {
        this.put(Kind.Edge, 0, m, side * 297, 14.8, 5, 24, 0, plan.height(m, side * 292) - 6);
        this.put(Kind.Edge, 0, side * 297, m, 5, 14.8, 24, 0, plan.height(side * 292, m) - 6);
      }
    }
  }

  private lot(l: Lot): void {
    const roll = this.rng.next();
    if (l.style === Style.Adobe && roll < 0.1) return this.rubble(l);
    const wear = l.keep || !l.hollow ? (roll < 0.6 ? 0 : 1) : roll < 0.28 ? 2 : roll < 0.58 ? 1 : 0;
    this.building(l, wear);
    if (wear === 2 && this.rng.chance(0.2)) this.w.fires.push({ x: l.x, z: l.z, size: this.rng.range(0.8, 1.4) });
  }

  private building(l: Lot, wear: Building['wear']): void {
    const { w } = this;
    const y = this.lowest(l.x, l.z, l.hx, l.hz, l.sin, l.cos);
    const b: Building = {
      id: w.buildings.length, style: l.style, x: l.x, z: l.z, hx: l.hx, hz: l.hz, yaw: l.yaw, sin: l.sin, cos: l.cos, y, h: l.eaves + l.rise, eaves: l.eaves, wear,
      hollow: l.hollow, first: w.solids.length, count: 0, front: l.front, seed: this.rng.int(1 << 30), mound: w.mounds.length,
    };
    w.buildings.push(b);
    const local = (kind: Kind, a: number, c: number, hx: number, hz: number, h: number, y0: number, turn = 0): Solid =>
      this.add(kind, l.x + a * l.cos + c * l.sin, l.z - a * l.sin + c * l.cos, hx, hz, h, { yaw: l.yaw + turn, y0, building: b.id });
    if (l.style === Style.Bunker) {
      // Nothing breaks these. A tank fits through, and shells cannot reach it from above.
      for (const s of [-1, 1]) local(Kind.Mass, s * (l.hx - 1), 0, 1, l.hz, l.eaves + 1, y - 1);
      local(Kind.Mass, 0, 0, l.hx * 0.82, l.hz, l.rise, y + l.eaves);
    } else if (l.style === Style.Silo) {
      // Four boxes make up the round tank.
      const r = l.hx / 0.94;
      for (const turn of [0, Math.PI / 4]) for (const [hx, hz] of [[0.924, 0.383], [0.383, 0.924]] as const) local(Kind.Collapse, 0, 0, r * hx, r * hz, l.eaves + 1, y - 1, turn);
    } else if (!l.hollow) {
      local(Kind.Collapse, 0, 0, l.hx, l.hz, l.eaves + l.rise + 1, y - 1);
    } else {
      const shed = l.style === Style.Shed;
      for (let side = 0; side < 4; side++) {
        const alongX = side % 2 === 0;
        const length = alongX ? l.hx : l.hz;
        const gates = shed && alongX;
        const n = gates ? 3 : Math.max(2, Math.round((length * 2) / 4.4));
        const half = length / n;
        for (let i = 0; i < n; i++) {
          // Sheds stand open at both ends.
          if (gates && i === 1) continue;
          const along = -length + half * (2 * i + 1);
          const out = (side < 2 ? 1 : -1) * ((alongX ? l.hz : l.hx) - 0.2);
          local(shed ? Kind.Metal : Kind.Brick, alongX ? along : out, alongX ? out : along, alongX ? half : 0.2, alongX ? 0.2 : half, l.eaves + 0.5, y - 0.5);
        }
      }
      if (wear < 2) for (const s of [-1, 1]) local(shed ? Kind.Metal : Kind.Plank, 0, (s * l.hz) / 2, l.hx * 0.92, l.hz / 2, shed ? l.rise * 0.6 : 0.35, y + l.eaves);
    }
    b.count = w.solids.length - b.first;
    if (l.style === Style.Watertower) w.mounds.push({ x: l.x + l.sin * 8, z: l.z + l.cos * 8, hx: l.hx + 1.2, hz: l.hz + 8, sin: l.sin, cos: l.cos, h: 1.3, building: b.id });
    else w.mounds.push({ x: l.x, z: l.z, hx: l.hx + 1.5, hz: l.hz + 1.5, sin: l.sin, cos: l.cos, h: clamp(b.h * 0.14, 0.7, 1.8), building: b.id });
  }

  /** A house that fell before the match: a heap to climb, and corners that still stand. */
  private rubble(l: Lot): void {
    const r = this.rng;
    this.w.mounds.push({ x: l.x, z: l.z, hx: l.hx + 1.4, hz: l.hz + 1.4, sin: l.sin, cos: l.cos, h: r.range(0.9, 1.6), building: -1 });
    const sx = r.chance(0.5) ? 1 : -1;
    const sz = r.chance(0.5) ? 1 : -1;
    const stub = (a: number, c: number, hx: number, hz: number, h: number): Solid => this.put(Kind.Brick, Look.Ruin, l.x + a * l.cos + c * l.sin, l.z - a * l.sin + c * l.cos, hx, hz, h, l.yaw);
    stub(sx * (l.hx - 1.9), sz * (l.hz - 0.2), 1.9, 0.2, r.range(2, 3.4));
    stub(sx * (l.hx - 0.2), sz * (l.hz - 2.3), 0.2, 1.9, r.range(1.6, 3.2));
    if (r.chance(0.6)) stub(-sx * (l.hx - 0.2), -sz * (l.hz - 2), 0.2, 1.8, r.range(1, 2.2));
  }

  /** Wells that were blown up burn in tall jets. A pump stands on the few that were spared. */
  private wells(): void {
    const spared = this.rng.int(WELLS.length);
    WELLS.forEach(([x, z], i) => {
      for (const s of [1, -1]) {
        if (i === spared) this.put(Kind.Pillar, Look.Pumpjack, x * s, z * s, 1.1, 3.4, 5.4, 0.7 * i + (s > 0 ? 0 : Math.PI));
        else {
          this.put(Kind.Pillar, Look.Well, x * s, z * s, 0.8, 0.8, 1.9, i);
          this.w.fires.push({ x: x * s, z: z * s, size: 3.2 });
        }
      }
    });
    // Other pumps stand idle on the dunes.
    for (const [x, z, yaw] of [[-184, -64, 0.6], [-88, -2, 2], [140, -140, 1.1]] as const) for (const s of [1, -1]) if (this.free(x * s, z * s, 4)) this.put(Kind.Pillar, Look.Pumpjack, x * s, z * s, 1.1, 3.4, 5.4, yaw + (s > 0 ? 0 : Math.PI));
  }

  /** Pipelines on low blocks, broken here and there, and open where a way crosses. */
  private pipes(): void {
    const r = this.rng;
    const lines: readonly (readonly P[])[] = [[[-184, -76], [-164, -60], [-146, -40]], [[-118, -118], [-100, -112], [-60, -112]], [[-64, -100], [-52, -60], [-68, -30]], [[72, -106], [84, -90], [104, -70], [128, -66]], [[-140, -160], [-150, -200], [-146, -270]]];
    for (const line of lines) for (let k = 1; k < line.length; k++) {
      const [a, b] = [line[k - 1]!, line[k]!];
      const len = Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);
      const n = Math.max(1, Math.round(len / 6));
      const yaw = heading(b[0] - a[0], b[1] - a[1]);
      for (let i = 0; i < n; i++) for (const s of [1, -1]) {
        const x = lerp(a[0], b[0], (i + 0.5) / n) * s;
        const z = lerp(a[1], b[1], (i + 0.5) / n) * s;
        if (r.chance(0.12) || !this.open(x, z, 3.2) || !this.free(x, z, 1.6) || GROUNDS.some((p) => p.cover === 'oil' && within(p, x, z, 2))) continue;
        this.put(Kind.Metal, Look.Pipe, x, z, 0.5, len / n / 2, 1.25, yaw);
      }
    }
  }

  /** Sandbags, wire, guns under nets and tents along the trenches and behind the banks. */
  private positions(): void {
    const r = this.rng;
    for (const t of TRENCHES) {
      for (let i = 2; i < t.length - 2; i += 3) {
        const [x, z] = t[i]!;
        const [bx, bz] = t[i + 1]!;
        const len = Math.sqrt((bx - x) ** 2 + (bz - z) ** 2);
        const side = x * (bz - z) - z * (bx - x) > 0 ? 1 : -1;
        const px = x + (side * 4.6 * (bz - z)) / len;
        const pz = z - (side * 4.6 * (bx - x)) / len;
        if (r.chance(0.75) && this.open(px, pz, 1.5)) this.place(Kind.Sandbag, 0, px, pz, 0.5, 1.6, 1.15, heading(bx - x, bz - z), 0);
      }
    }
    for (const s of [1, -1]) {
      const turn = s > 0 ? 0 : Math.PI;
      for (const [x, z, yaw] of [[-196, -20, 3.1], [148, -83, 3.1], [-160, -188, 0.4], [-228, -64, 1.6], [76, -146, 3.5]] as const) if (r.chance(0.8)) this.place(Kind.Container, Look.Gun, x * s, z * s, 1.3, 2.6, 1.7, yaw + turn);
      for (const [x, z] of [[-190, -168], [-178, -174], [-14, -106], [104, 4], [108, 14], [-70, -132], [-116, -158]] as const) if (r.chance(0.75)) this.place(Kind.Shelter, r.int(2), x * s, z * s, 2, 2.8, 2.5, r.range(0, 3.1));
      // Wire and tank traps where the highway enters the middle.
      for (const [x, z, yaw] of [[60, -22, 1.1], [130, -36, 1], [180, -52, 1.3]] as const) for (let k = -1; k <= 1; k++) {
        if (r.chance(0.3)) continue;
        this.place(Kind.Hedgehog, 0, (x + k * 3.6 + 2) * s, (z - 9 - k * 1.4) * s, 0.75, 0.75, 1.35, r.range(0, 1.5));
        this.place(Kind.Fence, 0, (x + k * 5) * s, (z + 15 - k * 2.2) * s, 2.4, 0.3, 0.95, 0.4 + yaw * 0.1 + turn, 0);
      }
    }
  }

  /** Parked jets, fuel and stores. */
  private airfield(): void {
    const r = this.rng;
    for (const s of [1, -1]) {
      const turn = s > 0 ? 0 : Math.PI;
      for (const [x, z, yaw] of [[160, -208, 0.4], [184, -206, -0.3], [246, -208, 0.2]] as const) if (r.chance(0.8)) this.place(Kind.Bus, 0, x * s, z * s, 1.1, 6.2, 2.6, yaw + turn + r.range(-0.2, 0.2), 1.5);
      for (const [x, z] of [[142, -206], [226, -186], [268, -222], [230, -252], [130, -240], [-120, -112], [-100, -88], [82, -58]] as const) {
        if (r.chance(0.6)) this.place(Kind.Container, Look.Crate, x * s, z * s, 1.25, 3.05, 2.6, r.range(0, 3.1), 0.2);
        for (let k = 0; k < 2; k++) if (r.chance(0.6)) this.place(Kind.Pump, 0, (x + r.range(-6, 6)) * s, (z + r.range(-6, 6)) * s, 0.9, 0.9, 1.1, r.range(0, 3.1));
      }
      if (r.chance(0.8)) this.place(Kind.Tanker, 0, 202 * s, -210 * s, 1.25, 4.1, 3, 0.9 + turn, 0.4);
      if (r.chance(0.7)) this.place(Kind.Tanker, 0, -112 * s, -140 * s, 1.25, 4.1, 3, 0.3 + turn, 0.4);
    }
  }

  /** Yard walls and palms around the houses. */
  private village(): void {
    const r = this.rng;
    for (const l of this.land.lots) {
      if (l.style !== Style.Adobe || r.chance(0.3)) continue;
      const deep = r.range(4, 6);
      const x = l.x - (l.hx + deep) * l.cos;
      const z = l.z + (l.hx + deep) * l.sin;
      for (const [a, b, hx, hz] of [[-deep, -l.hz / 2, 0.22, l.hz / 2], [-deep, l.hz / 2, 0.22, l.hz / 2], [-deep / 2, l.hz, deep / 2, 0.22], [deep / 2, l.hz, deep / 2, 0.22], [-deep / 2, -l.hz, deep / 2, 0.22], [deep / 2, -l.hz, deep / 2, 0.22]] as const) {
        const px = x + a * l.cos + b * l.sin;
        const pz = z - a * l.sin + b * l.cos;
        if (r.chance(0.16) || !this.open(px, pz, 2.4) || !this.free(px, pz, 1.2)) continue;
        this.put(Kind.Brick, Look.Wall, px, pz, hx, hz, 2.1, l.yaw);
      }
      if (r.chance(0.7)) this.tree(Look.Palm, x + r.range(-2, 2), z + r.range(-2, 2));
    }
    for (const s of [1, -1]) {
      for (let i = 0; i < 26; i++) this.tree(Look.Palm, (14 + r.range(-56, 56)) * s, (-158 + r.range(-46, 46)) * s);
      // A grove in a hollow, where water is near.
      for (let i = 0; i < 16; i++) this.tree(r.chance(0.8) ? Look.Palm : Look.Bush, (-66 + r.range(-16, 16)) * s, (-236 + r.range(-12, 12)) * s);
      for (const [x, z] of [[4, -150], [34, -168], [-2, -188]] as const) if (r.chance(0.8)) this.place(Kind.Cart, 0, x * s, z * s, 0.85, 1.9, 1.3, r.range(0, 6.2));
    }
  }

  private tree(look: number, x: number, z: number): void {
    if (!this.open(x, z, 1.2) || !this.free(x, z, 1.5)) return;
    const r = this.rng;
    this.put(Kind.Tree, look === Look.Palm && r.chance(0.12) ? Look.Stump : look, x, z, 0.3, 0.3, look === Look.Bush ? r.range(1.8, 3.2) : r.range(7, 11.5), r.range(0, 6.2));
  }

  /** The retreat along the highway, caught from the air. */
  private convoy(): void {
    const r = this.rng;
    const wreck = (path: Path, chance: number, step: number): void => {
      const { points, half } = path;
      for (let s = r.range(5, 9); s < points.length - 6; s += r.range(step * 0.6, step * 1.4)) {
        const i = Math.floor(s);
        if (!r.chance(chance)) continue;
        const [ax, az] = points[i]!;
        const [bx, bz] = points[i + 1]!;
        const len = Math.sqrt((bx - ax) ** 2 + (bz - az) ** 2);
        const side = r.chance(0.5) ? 1 : -1;
        const roll = r.next();
        // What cannot be pushed aside lies beside the road.
        const heavy = roll < 0.2;
        const off = side * (heavy ? half + r.range(3, 6) : half - r.range(0.4, 3));
        const x = ax + ((bz - az) / len) * off;
        const z = az - ((bx - ax) / len) * off;
        if (SPAWNS.some((p) => (p[0] - x) ** 2 + (p[1] - z) ** 2 < 26 ** 2)) continue;
        const yaw = heading(bx - ax, bz - az) + (r.chance(0.8) ? 0 : Math.PI) + r.range(-0.35, 0.35) * (r.chance(0.3) ? 3 : 1);
        const done = heavy ? this.place(Kind.Container, Look.Hulk, x, z, 1.65, 3.2, 2.1, yaw)
          : roll < 0.5 ? this.place(Kind.Car, r.int(3), x, z, 0.92, 2.25, 1.45, yaw)
            : roll < 0.84 ? this.place(Kind.Van, r.int(3), x, z, 1.2, 3.4, 2.8, yaw)
              : roll < 0.92 ? this.place(Kind.Tanker, 0, x, z, 1.25, 4.1, 3, yaw)
                : this.place(Kind.Barrier, 0, x, z, 1.5, 0.35, 0.9, yaw + 1.4);
        if (done && roll < 0.84 && r.chance(0.14)) this.w.fires.push({ x: x + r.range(-1, 1), z: z + r.range(-1, 1), size: r.range(0.8, 1.5) });
      }
    };
    const [highway, ...others] = TRACKS;
    wreck(highway!, 0.8, 3.4);
    for (const p of others) wreck(p, 0.5, p.surface === 'asphalt' ? 8 : 13);
  }

  /** Power lines along the highway, and signs where roads meet. */
  private poles(): void {
    for (let i = 5; i < ROAD.length - 5; i += 11) {
      const [x, z] = ROAD[i]!;
      const [bx, bz] = ROAD[i + 1]!;
      const len = Math.sqrt((bx - x) ** 2 + (bz - z) ** 2);
      const px = x + ((bz - z) / len) * 14;
      const pz = z - ((bx - x) / len) * 14;
      if (this.open(px, pz, 1.5) && this.free(px, pz, 0.8)) this.put(Kind.Signal, 0, px, pz, 0.16, 0.16, 8.4, heading(bx - x, bz - z));
    }
    for (const s of [1, -1]) for (const [x, z, yaw] of [[196, -84, 1.5], [58, -21, 1.6]] as const) if (this.free(x * s, z * s, 1)) this.put(Kind.Sign, 0, x * s, z * s, 1.3, 0.12, 3.4, yaw + (s > 0 ? 0 : Math.PI));
  }

  private wilds(): void {
    const r = this.rng;
    for (let i = 0; i < 70; i++) {
      const x = r.range(-280, 280);
      const z = r.range(-280, 280);
      if (SPAWNS.some((s) => (s[0] - x) ** 2 + (s[1] - z) ** 2 < 28 ** 2) || GROUNDS.some((p) => within(p, x, z, 2)) || TRENCHES.some((t) => lineDistance(t, x, z) < 6)) continue;
      if (r.chance(0.86)) this.tree(Look.Bush, x, z);
      else if (this.open(x, z, 6)) this.place(Kind.Container, Look.Hulk, x, z, 1.65, 3.2, 2.1, r.range(0, 6.2), 2);
    }
  }

  private sites(): void {
    const { w, rng } = this;
    const pairs = rng.shuffle([...PAIRED]);
    const first = pairs[0]!;
    const second = pairs.slice(1).find((p) => (p.x - first.x) ** 2 + (p.z - first.z) ** 2 > 90 ** 2)!;
    for (const p of [first, second]) w.commandSites.push(p, { x: -p.x, z: -p.z, yaw: p.yaw + Math.PI });
    w.commandSites.push(rng.pick(BETWEEN));
    for (const [x, z, type] of SUPPLIES) w.supplies.push({ x, z, type }, { x: -x, z: -z, type });
    for (let i = 0; i < 4; i++) {
      const x = -268 + i * 13;
      const z = -236 + (i % 2) * 5 - 2.5;
      w.spawns[0].push({ x, z, yaw: Math.PI / 2 });
      w.spawns[1].push({ x: -x, z: -z, yaw: -Math.PI / 2 });
    }
    this.clearSpots();
  }
}

export const DESERT: Plan = {
  id: MapId.Desert,
  half: HALF,
  sky: { time: Time.Day, weather: Weather.Clear },
  weathers: climate({ dust: true }),
  fight: [250, 400],
  dry: true,
  key: 'desert',
  name: 'Desert Storm',
  place: 'Wadi al-Rimal',
  story: 'Wadi al-Rimal, February 1991. The wells are burning and five command tanks are dug in around them. Hunt them down.',
  views: {
    menu: { x: -14, z: -14, yaw: 1.3 },
    street: { x: 62, z: -14, yaw: 1.9 },
    open: { x: -206, z: -126, yaw: 1.2 },
    hill: { x: -92, z: -210, yaw: 0.6 },
  },
  height: heightAt,
  deep: () => false,
  rough: (x, z) => land().rough[at(x, z)]!,
  wet: () => false,
  covered: () => false,
  build: (w) => new DesertLayout(w, hashInt(w.seed, 1991)).run(),
};
