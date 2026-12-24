// Krähenfurt, an invented German village in the last months of the second world war. Streets,
// houses and fields are fixed and mirrored through the bridge in the middle, so both teams
// find the same ground. The seed decides what the war did to each house, and where wrecks,
// barricades, supplies and command tanks are.

import { MapId } from './config.ts';
import { Layout, type Plan } from './layout.ts';
import { clamp, hashInt, lerp, noise2, Rng, saturate, smoothstep } from './math.ts';
import { apart, type Building, type Hole, Kind, type Patch, type Path, type Solid, type Spot, Style, within } from './things.ts';

export type P = readonly [number, number];
export const flip = (p: P): P => [-p[0], -p[1]];
/** Positions and angles are rounded, so that every browser builds exactly the same village. */
export const snap = (v: number): number => Math.round(v * 64) / 64;
export const heading = (dx: number, dz: number): number => Math.round(Math.atan2(dx, dz) * 1024) / 1024;

export const STREAM = {
  /** Water level. The bed lies half a metre lower, so tanks can wade through anywhere. */
  water: -1.62,
  bed: -2.2,
  /** Half width of the bed and of the whole cut. */
  half: 3.6,
  bank: 8.4,
};
export const BRIDGE = { x: 0, half: 5.6, reach: 12.5, rise: 1 };

/** Kinds of trees, lowest four bits of the look of a tree. */
export const Wood = { Linden: 0, Apple: 1, Spruce: 2, Poplar: 3, Burnt: 4 } as const;
/** Looks of things that come in several forms. */
export const Look = { GardenWall: 0, StoneWall: 1, Ruin: 2, Rails: 0, Pickets: 1, Graves: 2, Fountain: 0, Memorial: 1, Well: 2 } as const;
/** The look is kept in the top bits of a solid's variant. */
export const lookOf = (s: Solid): number => s.variant >> 12;

/** Smooth curve through points, with a point every `step` metres. */
export function curve(points: readonly P[], step = 3): P[] {
  const fine: P[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[Math.max(0, i - 1)]!;
    const b = points[i]!;
    const c = points[i + 1]!;
    const d = points[Math.min(points.length - 1, i + 2)]!;
    for (let k = 0; k < 24; k++) {
      const t = k / 24;
      const at = (n: 0 | 1): number => 0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t * t * t);
      fine.push([at(0), at(1)]);
    }
  }
  fine.push(points.at(-1)!);
  const out: P[] = [[snap(fine[0]![0]), snap(fine[0]![1])]];
  let left = step;
  for (let i = 1; i < fine.length; i++) {
    let [x, z] = fine[i - 1]!;
    const [ex, ez] = fine[i]!;
    for (;;) {
      const len = Math.sqrt((ex - x) ** 2 + (ez - z) ** 2);
      if (len < left) {
        left -= len;
        break;
      }
      x += ((ex - x) * left) / len;
      z += ((ez - z) * left) / len;
      out.push([snap(x), snap(z)]);
      left = step;
    }
  }
  return out;
}

/** Distance from a point to a line of points. */
export function lineDistance(points: readonly P[], x: number, z: number): number {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [ax, az] = points[i - 1]!;
    const dx = points[i]![0] - ax;
    const dz = points[i]![1] - az;
    const t = saturate(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1));
    const ex = x - ax - dx * t;
    const ez = z - az - dz * t;
    best = Math.min(best, ex * ex + ez * ez);
  }
  return Math.sqrt(best);
}

const STREAM_HALF: P[] = [[24, -5], [50, -13], [78, -23], [105, -32], [130, -40], [160, -56], [195, -78], [235, -98], [270, -112], [314, -128]];
/** Middle of the stream, from west to east. */
export const STREAM_LINE: readonly P[] = curve([...STREAM_HALF.map(flip).reverse(), [0, 0], ...STREAM_HALF]);
/** Gentle banks where country lanes cross the stream. */
export const FORDS: readonly P[] = [[130, -40], [-130, 40], [235, -98], [-235, 98]];

/** One lane of the northern half. Its mirror image serves the south. */
const LANES: readonly { surface: Path['surface']; half: number; at: readonly P[] }[] = [
  // Main street: from the western road over the market square to the bridge.
  { surface: 'cobble', half: 5.2, at: [[-298, -121], [-250, -126], [-204, -127], [-158, -112], [-118, -93], [-82, -80], [-44, -67], [-16, -58], [-2, -42], [0, -20], [0, 0]] },
  // Station street: from the square to the halt and on to the eastern edge.
  { surface: 'cobble', half: 4.2, at: [[-16, -62], [8, -70], [36, -74], [66, -84], [110, -110], [150, -148], [186, -190], [214, -206], [256, -204], [298, -196]] },
  // Church path north of the square and out to the farms.
  { surface: 'dirt', half: 4, at: [[2, -72], [3, -92], [-2, -114], [-6, -136], [12, -166], [58, -190], [104, -200], [150, -204], [186, -190]] },
  // West lane: from the northern road over the main street to the ford.
  { surface: 'dirt', half: 4, at: [[-148, -298], [-154, -250], [-164, -200], [-146, -150], [-122, -95], [-130, -56], [-138, -16], [-130, 40]] },
  // East lane: from the ford past the station street to the north.
  { surface: 'dirt', half: 4, at: [[130, -40], [118, -74], [110, -110], [128, -160], [150, -204], [146, -250], [140, -298]] },
  // Mill lane along the stream.
  { surface: 'dirt', half: 3.8, at: [[0, -24], [30, -39], [60, -47], [90, -60], [118, -74]] },
  { surface: 'dirt', half: 3.8, at: [[0, -26], [-34, -24], [-66, -14], [-100, -12], [-138, -16]] },
  // Tracks on the flanks.
  { surface: 'dirt', half: 3.6, at: [[214, -206], [238, -170], [240, -132], [235, -98], [246, -50], [250, 0], [242, 60], [228, 127]] },
  { surface: 'dirt', half: 4, at: [[-290, -236], [-250, -236], [-206, -220], [-164, -200]] },
  { surface: 'dirt', half: 3.8, at: [[-250, -236], [-232, -190], [-220, -150], [-204, -127]] },
  { surface: 'dirt', half: 3.6, at: [[-164, -200], [-120, -196], [-78, -176], [-38, -150], [-6, -136]] },
  { surface: 'rail', half: 2.4, at: [[298, -224], [240, -231], [186, -240], [130, -256], [84, -278], [58, -298]] },
];

/** Smaller ways into yards are left out of the plan: tanks simply drive over the meadow. */
export const LINES: readonly Path[] = LANES.flatMap(({ surface, half, at }) => [
  { surface, half, points: curve(at) },
  // On the southern side a field road on a bank answers the railway.
  { surface: surface === 'rail' ? 'dirt' : surface, half, points: curve(at.map(flip)) },
]);

const patch = (cover: Patch['cover'], x: number, z: number, hx: number, hz: number, yaw = 0): Patch => ({ cover, x, z, hx, hz, yaw, sin: Math.sin(yaw), cos: Math.cos(yaw) });
const NORTH: readonly Patch[] = [
  patch('square', -17, -66, 25, 17.5),
  patch('yard', -40, -106, 11, 12),
  patch('yard', -214, -78, 19, 16, 0.12),
  patch('yard', 74, -146, 18, 15, -0.3),
  patch('yard', 222, -226, 26, 11, -0.06),
  patch('plough', -92, -238, 46, 28, 0.12),
  patch('plough', 178, -106, 30, 21, -0.72),
  patch('plough', -258, -30, 25, 32, 0.08),
  patch('stubble', -192, -22, 27, 34, 0.1),
  patch('stubble', 20, -236, 42, 30, -0.08),
  patch('stubble', 268, -160, 18, 26, 0.02),
  patch('orchard', -78, -122, 30, 17, 0.42),
  patch('orchard', 186, -30, 34, 24, 0.24),
  patch('wood', -238, -272, 48, 15, 0.02),
  patch('wood', 92, -238, 26, 14, 0.3),
  patch('wood', -92, -276, 48, 12, 0),
  patch('wood', 276, -30, 12, 44, 0),
  patch('wood', -272, -78, 15, 20, 0.05),
];
export const PATCHES: readonly Patch[] = NORTH.flatMap((p) => [p, { ...p, cover: p.cover === 'yard' && p.x === -40 ? ('grave' as const) : p.cover, x: -p.x, z: -p.z }]);

// Command tanks take two places with their mirror images, and one that both teams reach at
// the same time.
const PAIRED: readonly Spot[] = [{ x: -156, z: -111, yaw: 1.9 }, { x: 60, z: -190, yaw: 1.7 }, { x: -12, z: -62, yaw: 0.6 }, { x: -196, z: -30, yaw: 1.6 }, { x: 77, z: -142, yaw: 2.4 }];
const BETWEEN: readonly Spot[] = [{ x: -204, z: 207, yaw: 0.6 }, { x: 204, z: -207, yaw: 3.7 }, { x: -96, z: 52, yaw: 2 }, { x: 96, z: -52, yaw: 5.1 }];
/** Ammunition (0) and repair (1) in the north. The south has the same. */
const SUPPLIES: readonly (readonly [number, number, 0 | 1])[] = [[-214, -128, 0], [-84, -196, 1], [-132, -22, 0], [18, -104, 1], [70, -88, 0], [206, -196, 1]];

/** Where a building stands. Its ridge runs along its own z, and its front is the gable (+z) or the long side (+x). */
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
  /** Height of the roof above the walls. */
  rise: number;
  hollow: boolean;
  /** Landmarks always stand at the start. */
  keep: boolean;
}

function lot(style: Style, x: number, z: number, hx: number, hz: number, yaw: number, front: 0 | 1, eaves: number, opt: Partial<Lot> = {}): Lot {
  return { style, x: snap(x), z: snap(z), hx: snap(hx), hz: snap(hz), yaw, sin: Math.sin(yaw), cos: Math.cos(yaw), front, eaves, rise: hx * 1.15, hollow: false, keep: false, ...opt };
}

/** The same place on the other side of the bridge, perhaps with another building on it. */
const twin = (l: Lot, style: Style = l.style, opt: Partial<Lot> = {}): Lot => lot(style, -l.x, -l.z, l.hx, l.hz, l.yaw + (l.yaw > 0 ? -3.140625 : 3.140625), l.front, l.eaves, { rise: l.rise, hollow: l.hollow, keep: l.keep, ...opt });

function survey(verge: Float32Array, stream: Float32Array): Lot[] {
  const lots: Lot[] = [];
  const both = (l: Lot, style?: Style, opt?: Partial<Lot>): void => void lots.push(l, twin(l, style, opt));
  const south = heading(1, 0) - 3.140625;
  // Town hall over the market square, and the church across the bridge.
  lots.push(lot(Style.Hall, -19, -93.5, 7.6, 11, south, 1, 8.2, { rise: 8.4, keep: true }));
  lots.push(lot(Style.Steeple, 20, 87.5, 4.2, 4.2, 3.140625, 0, 19, { rise: 16, keep: true }));
  lots.push(lot(Style.Church, 20, 106.5, 8, 14.8, 0, 0, 8.6, { rise: 9.4, keep: true }));
  // The inn beside the square, and the school beside the church.
  both(lot(Style.Inn, 19.5, -53, 6.2, 9, 3.140625, 1, 6.4, { keep: true }));
  // South side of the square, with the bakery and other shops.
  for (const [x, w] of [[-36.5, 5.2], [-25, 5], [-13.8, 4.8]] as const) both(lot(Style.Townhouse, x, -40.8, w, 6, 3.140625, 0, 7.4, { keep: x === -25, hollow: x === -36.5 }));
  // Water mill, with the smithy across the bridge.
  lots.push(lot(Style.Mill, -41, 27.4, 5.4, 6.8, heading(-1, -0.28), 0, 7.2, { keep: true }));
  lots.push(lot(Style.Barn, 41, -27.4, 5.4, 6.8, heading(1, 0.28), 0, 4.2, { hollow: true }));
  // Railway halt with its goods shed. A manor farm stands at the same place in the south.
  lots.push(lot(Style.Halt, 212, -221.5, 5, 9, heading(1, 0.06) - 3.140625, 1, 4.6, { keep: true }));
  lots.push(lot(Style.Townhouse, -212, 221.5, 5.4, 9, heading(1, 0.06), 1, 7.6, { keep: true }));
  both(lot(Style.Barn, 238, -218, 6.4, 10.5, heading(1, 0.06), 0, 4.8, { hollow: true }));
  // Farms around their yards.
  const farm = (x: number, z: number, yaw: number): void => {
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const put = (style: Style, a: number, b: number, hx: number, hz: number, turn: number, eaves: number, front: 0 | 1): void => both(lot(style, x + a * c + b * s, z - a * s + b * c, hx, hz, Math.round((yaw + turn) * 1024) / 1024, front, eaves, { hollow: true }));
    put(Style.Barn, -13, -1, 6.6, 11.5, 0, 4.8, 0);
    put(Style.Cottage, 6, -13, 4.8, 7.4, -Math.PI / 2, 5.4, 1);
    put(Style.Barn, 14, 4, 4.6, 7.5, 0, 3.4, 0);
  };
  farm(-214, -78, 0.12);
  farm(74, -146, -0.3);
  farm(-206, -172, 1.9);

  const squares = PATCHES.filter((p) => p.cover === 'square' || p.cover === 'grave' || (p.cover === 'yard' && p.x === -40));
  const kept: P[] = [...PAIRED, ...BETWEEN].map((p): P => [p.x, p.z]);
  for (const [x, z] of SUPPLIES) kept.push([x, z]);
  const fits = (l: Lot): boolean => {
    const other = twin(l);
    if (Math.abs(l.x) > 272 || Math.abs(l.z) > 272 || !apart(l, other, 1)) return false;
    if (kept.some(([x, z]) => within(l, x, z, 4.5) || within(other, x, z, 4.5))) return false;
    for (const o of lots) if (!apart(l, o, 0.9) || !apart(other, o, 0.9)) return false;
    for (const a of [-1, 0, 1]) {
      for (const b of [-1, 0, 1]) {
        const x = l.x + a * l.hx * l.cos + b * l.hz * l.sin;
        const z = l.z - a * l.hx * l.sin + b * l.hz * l.cos;
        if (squares.some((q) => within(q, x, z, 1))) return false;
        if (stream[at(x, z)]! < STREAM.bank + 2.5) return false;
        if (FORDS.some(([fx, fz]) => (fx - x) ** 2 + (fz - z) ** 2 < 20 ** 2)) return false;
        // The grid is coarse, so look closely only where it is tight.
        const near = verge[at(x, z)]!;
        if (near < 0.2 || (near < 3.5 && LINES.some((p) => lineDistance(p.points, x, z) < p.half + (p.surface === 'cobble' ? 1.9 : 1.5)))) return false;
      }
    }
    return true;
  };
  /** Fills one side of a street with houses. */
  const rng = new Rng(1945);
  const row = (lane: number, side: 1 | -1, from: number, to: number, close: number, setback: number): void => {
    const path = LINES[lane * 2]!;
    const { points } = path;
    for (let s = from; s < Math.min(to, points.length * 3 - 6); ) {
      const [x0, z0] = points[Math.floor(s / 3)]!;
      const [x1, z1] = points[Math.floor(s / 3) + 1]!;
      const len = Math.sqrt((x1 - x0) ** 2 + (z1 - z0) ** 2);
      // Points from the house to the street.
      const nx = (-side * (z1 - z0)) / len;
      const nz = (side * (x1 - x0)) / len;
      const core = Math.sqrt(x0 * x0 + z0 * z0) < 105;
      const tall = core && rng.chance(0.42);
      const gable = rng.chance(0.62);
      const hx = rng.range(4.3, 5.3);
      const hz = rng.range(hx + 0.4, tall ? 7 : 6.8);
      const depth = gable ? hz : hx;
      const off = path.half + setback + rng.range(0, 0.7) + depth;
      const yaw = gable ? heading(nx, nz) : heading(-nz, nx);
      const l = lot(tall ? Style.Townhouse : Style.Cottage, x0 - nx * off, z0 - nz * off, hx, hz, yaw, gable ? 0 : 1, tall ? rng.range(7.2, 8.8) : rng.chance(core ? 0.8 : 0.4) ? rng.range(5, 5.8) : rng.range(3, 3.5), { hollow: !tall });
      if (!fits(l)) {
        s += 1.5;
        continue;
      }
      both(l);
      // Some houses stand wall to wall, others leave room for a tank between them.
      s += (gable ? hx : hz) * 2 + (rng.chance(close) ? rng.range(1, 1.8) : rng.range(9, 14));
    }
  };
  row(0, 1, 128, 356, 0.6, 2.4);
  row(0, -1, 128, 356, 0.6, 2.4);
  row(1, 1, 24, 190, 0.35, 2.2);
  row(1, -1, 24, 190, 0.35, 2.2);
  row(2, 1, 12, 120, 0.2, 2);
  row(2, -1, 12, 120, 0.2, 2);
  row(3, 1, 170, 236, 0.1, 2.2);
  row(3, -1, 170, 236, 0.1, 2.2);
  row(4, 1, 24, 90, 0.1, 2.2);
  row(4, -1, 24, 90, 0.1, 2.2);
  row(5, 1, 10, 110, 0.25, 2);
  row(5, -1, 10, 110, 0.25, 2);
  row(6, 1, 10, 120, 0.25, 2);
  row(6, -1, 10, 120, 0.25, 2);
  row(10, 1, 96, 150, 0, 3);
  return lots;
}

/** Banks across the fields that hide the hull of a tank. */
const RIDGES: readonly (readonly [number, number, number, number, number, number])[] = [
  [-128, -224, -60, -206, 11, 2.3], [-30, -214, 52, -218, 10, 2.1], [-226, -52, -168, -48, 10, 2.1], [150, -78, 212, -132, 10, 2.2], [204, 12, 214, -56, 10, 2], [72, -262, 128, -224, 10, 1.9],
];

interface Land {
  lots: readonly Lot[];
  holes: readonly Hole[];
  /** Heights every two metres, starting at -300. */
  height: Float32Array;
  /** Metres to the edge of the nearest way, up to 20. */
  verge: Float32Array;
  /** What a route pays on top in each place. */
  rough: Uint8Array;
}

const SIDE = 301;
const node = (i: number): number => i * 2 - 300;

/** The land is the same for every seed, so it is only made once. */
let made: Land | null = null;
function land(): Land {
  if (made) return made;
  const height = new Float32Array(SIDE * SIDE);
  const verge = new Float32Array(SIDE * SIDE).fill(20);
  const stream = new Float32Array(SIDE * SIDE).fill(70);
  const rough = new Uint8Array(SIDE * SIDE).fill(1);
  /** Keeps the smallest distance from every grid point to a line, looking no further than `reach`. */
  const measure = (into: Float32Array, points: readonly P[], reach: number, less: number): void => {
    for (let k = 0; k < points.length; k++) {
      const piece = points.slice(k, k + 2);
      const [px, pz] = piece[0]!;
      const i1 = Math.min(SIDE - 1, Math.ceil((px + reach + 300) / 2));
      const j1 = Math.min(SIDE - 1, Math.ceil((pz + reach + 300) / 2));
      for (let j = Math.max(0, Math.floor((pz - reach + 300) / 2)); j <= j1; j++) {
        for (let i = Math.max(0, Math.floor((px - reach + 300) / 2)); i <= i1; i++) {
          const d = piece.length < 2 ? Math.sqrt((node(i) - px) ** 2 + (node(j) - pz) ** 2) : lineDistance(piece, node(i), node(j));
          into[j * SIDE + i] = Math.min(into[j * SIDE + i]!, d - less);
        }
      }
    }
  };
  for (const p of LINES) measure(verge, p.points, 22, p.half);
  measure(stream, STREAM_LINE, 72, 0);
  const banks = new Float32Array(SIDE * SIDE).fill(70);
  for (const p of LINES.slice(-2)) measure(banks, p.points, 14, 0);
  const lots = survey(verge, stream);

  const holes: Hole[] = [];
  const rng = new Rng(1944);
  const blocked = (x: number, z: number, r: number): boolean => verge[at(x, z)]! < r * 0.6 || stream[at(x, z)]! < 13 + r || lots.some((l) => within(l, x, z, r + 1)) || SPAWNS.some((s) => (s[0] - x) ** 2 + (s[1] - z) ** 2 < 32 ** 2)
    || holes.some((h) => (h.x - x) ** 2 + (h.z - z) ** 2 < (h.r + r + 2) ** 2);
  for (let n = 0; n < 400 && holes.length < 74; n++) {
    const x = snap(rng.range(-270, 270));
    const z = snap(rng.range(-270, 0));
    const r = snap(rng.range(2.6, 5.4));
    if (!blocked(x, z, r)) holes.push({ x, z, r }, { x: -x, z: -z, r });
  }

  for (let j = 0; j < SIDE; j++) {
    for (let i = 0; i < SIDE; i++) {
      const x = node(i);
      const z = node(j);
      const o = j * SIDE + i;
      const roll = (a: number, b: number): number => noise2(a / 62 + 9.5, b / 62 + 3.5, 4001) * 0.72 + noise2(a / 25 + 1.5, b / 25 + 7.5, 4002) * 0.28;
      const wide = Math.sqrt((x / 172) ** 2 + (z / 150) ** 2);
      let h = (saturate((roll(x, z) + roll(-x, -z)) / 2 - 0.3) * 8.5) * smoothstep(0.85, 1.35, wide);
      for (const [ax, az, bx, bz, w, top] of RIDGES) {
        for (const s of [1, -1]) h += top * (1 - smoothstep(w * 0.15, w, lineDistance([[ax * s, az * s], [bx * s, bz * s]], x, z)));
      }
      // The market and the church stand a little higher than the houses by the water.
      for (const s of [1, -1]) h += 1.3 * (1 - smoothstep(26, 62, Math.sqrt((x + 14 * s) ** 2 + (z + 88 * s) ** 2)));
      for (const [sx, sz] of SPAWNS) h *= smoothstep(18, 46, Math.sqrt((x - sx) ** 2 + (z - sz) ** 2));
      const wet = stream[o]!;
      h *= smoothstep(13, 60, wet);
      // The railway and the road that mirrors it run on a low bank.
      h = lerp(h, Math.max(h, 0.4) + 0.9, 1 - smoothstep(3, 9, banks[o]!));
      height[o] = h;
    }
  }
  // Level ground under every building.
  for (const l of lots) {
    const level = height[at(l.x, l.z)]!;
    const reach = l.hx + l.hz + 7;
    forGrid(l.x, l.z, reach, (o, x, z) => {
      const dx = x - l.x;
      const dz = z - l.z;
      const ax = Math.abs(dx * l.cos - dz * l.sin) - l.hx - 1.5;
      const az = Math.abs(dx * l.sin + dz * l.cos) - l.hz - 1.5;
      height[o] = lerp(level, height[o]!, smoothstep(0, 5, Math.max(ax, az)));
    });
  }
  for (const h of holes) {
    forGrid(h.x, h.z, h.r * 1.7, (o, x, z) => {
      const d = Math.sqrt((x - h.x) ** 2 + (z - h.z) ** 2) / h.r;
      height[o]! += h.r * (-0.27 * (1 - smoothstep(0, 1, d)) + 0.055 * smoothstep(0.7, 1, d) * (1 - smoothstep(1.1, 1.7, d)));
    });
  }
  for (let j = 0; j < SIDE; j++) {
    for (let i = 0; i < SIDE; i++) {
      const o = j * SIDE + i;
      const d = stream[o]!;
      if (d < 20) {
        const ford = Math.max(...FORDS.map(([fx, fz]) => 1 - smoothstep(8, 18, Math.sqrt((node(i) - fx) ** 2 + (node(j) - fz) ** 2))));
        const steep = STREAM.bed * (1 - smoothstep(STREAM.half, STREAM.bank, d));
        const easy = (STREAM.bed + 0.25) * (1 - smoothstep(3, 18, d));
        height[o]! += lerp(steep, easy, ford);
        if (d < STREAM.bank) rough[o] = ford > 0.6 ? 1 : 7;
      }
      if (verge[o]! < 0.5 && rough[o] === 1) rough[o] = 0;
    }
  }
  made = { lots, holes, height, verge, rough };
  return made;
}

const at = (x: number, z: number): number => clamp(Math.round((z + 300) / 2), 0, SIDE - 1) * SIDE + clamp(Math.round((x + 300) / 2), 0, SIDE - 1);

function forGrid(x: number, z: number, reach: number, fn: (o: number, x: number, z: number) => void): void {
  const i1 = Math.min(SIDE - 1, Math.ceil((x + reach + 300) / 2));
  const j1 = Math.min(SIDE - 1, Math.ceil((z + reach + 300) / 2));
  for (let j = Math.max(0, Math.floor((z - reach + 300) / 2)); j <= j1; j++) for (let i = Math.max(0, Math.floor((x - reach + 300) / 2)); i <= i1; i++) fn(j * SIDE + i, node(i), node(j));
}

/** Middle of each team's starting place. */
const SPAWNS: readonly P[] = [[-248, -236], [248, 236]];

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

/** Clear of the forest at the limit of the map. */
const inside = (x: number, z: number): boolean => Math.abs(x) < 284 && Math.abs(z) < 284;

/** Metres to the edge of the nearest way. Negative on it. */
export const vergeAt = (x: number, z: number): number => land().verge[at(x, z)]!;

class VillageLayout extends Layout {
  private readonly land = land();

  run(): void {
    const { w } = this;
    w.paths.push(...LINES);
    w.patches.push(...PATCHES);
    w.holes.push(...this.land.holes);
    this.edges();
    this.bridge();
    for (const l of this.land.lots) this.lot(l);
    this.quays();
    this.squares();
    for (const l of this.land.lots) this.garden(l);
    this.fields();
    this.streets();
    this.railway();
    this.wilds();
    this.sites();
    this.burning();
  }

  /** Adds a loose thing with one of its looks. */
  private put(kind: Kind, look: number, x: number, z: number, hx: number, hz: number, h: number, yaw = 0, y0?: number): Solid {
    const s = this.add(kind, snap(x), snap(z), hx, hz, h, { yaw: Math.round(yaw * 1024) / 1024, y0 });
    s.variant = (s.variant & 4095) | (look << 12);
    return s;
  }

  /** The forest closes the map on a steep bank. */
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

  private bridge(): void {
    const { half, reach, rise } = BRIDGE;
    this.w.decks.push({ x0: -half, x1: half, z0: -reach, z1: 0, ya: 0.04, yb: rise }, { x0: -half, x1: half, z0: 0, z1: reach, ya: rise, yb: 0.04 });
    // The arches are too low for a tank.
    for (const z of [-5.2, 0, 5.2]) this.put(Kind.Pillar, 3, 0, z, half - 0.2, 0.9, 3.2 - Math.abs(z) * 0.09, 0, -2.6);
    for (const side of [-1, 1]) {
      for (let z = -reach; z < reach - 0.1; z += reach / 3) {
        const mid = z + reach / 6;
        this.put(Kind.Parapet, 0, side * (half - 0.25), mid, 0.25, reach / 6, 2.1, 0, rise * (1 - Math.abs(mid) / reach) - 1);
      }
    }
  }

  private lot(l: Lot): void {
    const r = this.rng;
    const roll = r.next();
    if (!l.keep && roll < 0.1) return this.rubble(l);
    const wear = l.keep || !l.hollow ? (roll < 0.6 ? 0 : 1) : roll < 0.29 ? 2 : roll < 0.58 ? 1 : 0;
    this.building(l, wear);
    if (wear === 2 && r.chance(0.34)) this.w.fires.push({ x: l.x + r.range(-1.5, 1.5), z: l.z + r.range(-1.5, 1.5), size: r.range(0.9, 1.6) });
  }

  private building(l: Lot, wear: Building['wear']): void {
    const { w } = this;
    const y = this.lowest(l.x, l.z, l.hx, l.hz, l.sin, l.cos);
    const b: Building = {
      id: w.buildings.length, style: l.style, x: l.x, z: l.z, hx: l.hx, hz: l.hz, yaw: l.yaw, sin: l.sin, cos: l.cos, y, h: l.eaves + l.rise, eaves: l.eaves, wear,
      hollow: l.hollow, first: w.solids.length, count: 0, front: l.front, seed: this.rng.int(1 << 30), mound: w.mounds.length,
    };
    w.buildings.push(b);
    const local = (kind: Kind, a: number, c: number, hx: number, hz: number, h: number, y0: number): Solid => this.add(kind, l.x + a * l.cos + c * l.sin, l.z - a * l.sin + c * l.cos, hx, hz, h, { yaw: l.yaw, y0, building: b.id });
    if (!l.hollow) {
      local(Kind.Collapse, 0, 0, l.hx, l.hz, l.eaves + l.rise * (l.style === Style.Steeple ? 0.6 : 0.42) + 1, y - 1);
    } else {
      const wall = l.style === Style.Barn ? Kind.Plank : Kind.Brick;
      for (let side = 0; side < 4; side++) {
        const alongX = side % 2 === 0;
        const length = alongX ? l.hx : l.hz;
        const gates = l.style === Style.Barn && alongX;
        const n = gates ? 3 : Math.max(2, Math.round((length * 2) / 4.4));
        const half = length / n;
        for (let i = 0; i < n; i++) {
          // Barns stand open at both ends.
          if (gates && i === 1) continue;
          const along = -length + half * (2 * i + 1);
          const out = (side < 2 ? 1 : -1) * ((alongX ? l.hz : l.hx) - 0.2);
          local(wall, alongX ? along : out, alongX ? out : along, alongX ? half : 0.2, alongX ? 0.2 : half, l.eaves + 0.5, y - 0.5);
        }
      }
      // Two halves of the roof can be shot away on their own.
      if (wear < 2) for (const s of [-1, 1]) local(Kind.Plank, 0, (s * l.hz) / 2, l.hx * 0.86, l.hz / 2, l.rise * 0.55, y + l.eaves);
    }
    b.count = w.solids.length - b.first;
    if (l.style === Style.Steeple) {
      // The tower falls onto the square, away from the church.
      w.mounds.push({ x: l.x + l.sin * 8, z: l.z + l.cos * 8, hx: l.hx + 1.6, hz: l.hz + 9, sin: l.sin, cos: l.cos, h: 1.9, building: b.id });
    } else {
      w.mounds.push({ x: l.x, z: l.z, hx: l.hx + 1.5, hz: l.hz + 1.5, sin: l.sin, cos: l.cos, h: clamp(b.h * 0.13, 0.8, 2.2), building: b.id });
    }
  }

  /** A house that fell before the match: a heap to climb, and a corner that still stands. */
  private rubble(l: Lot): void {
    const r = this.rng;
    this.w.mounds.push({ x: l.x, z: l.z, hx: l.hx + 1.4, hz: l.hz + 1.4, sin: l.sin, cos: l.cos, h: r.range(1.2, 2), building: -1 });
    const sx = r.chance(0.5) ? 1 : -1;
    const sz = r.chance(0.5) ? 1 : -1;
    const stub = (a: number, c: number, hx: number, hz: number, h: number): Solid => this.put(Kind.Brick, Look.Ruin, l.x + a * l.cos + c * l.sin, l.z - a * l.sin + c * l.cos, hx, hz, h, l.yaw);
    stub(sx * (l.hx - 1.9), sz * (l.hz - 0.2), 1.9, 0.2, r.range(2.6, 4.6));
    stub(sx * (l.hx - 0.2), sz * (l.hz - 2.3), 0.2, 1.9, r.range(2, 4));
    if (r.chance(0.6)) stub(-sx * (l.hx - 0.2), -sz * (l.hz - 2), 0.2, 1.8, r.range(1.2, 2.6));
    if (r.chance(0.35)) this.w.fires.push({ x: l.x, z: l.z, size: r.range(0.9, 1.7) });
  }

  /** Low stone walls along the stream in the village, with gaps to drive down. */
  private quays(): void {
    for (let i = 2; i < STREAM_LINE.length - 2; i += 2) {
      const [x, z] = STREAM_LINE[i]!;
      if (Math.abs(x) > 96 || Math.abs(x) < 7 || Math.floor((Math.abs(x) + 9) / 26) % 3 === 2) continue;
      const [ax, az] = STREAM_LINE[i - 1]!;
      const [bx, bz] = STREAM_LINE[i + 1]!;
      const len = Math.sqrt((bx - ax) ** 2 + (bz - az) ** 2);
      for (const side of [-1, 1]) {
        if (this.rng.chance(0.14)) continue;
        const px = x + (side * (STREAM.bank + 0.7) * (bz - az)) / len;
        const pz = z - (side * (STREAM.bank + 0.7) * (bx - ax)) / len;
        if (this.open(px, pz, 0.6) && this.free(px, pz, 0.5)) this.put(Kind.Brick, Look.StoneWall, px, pz, 0.24, 3.05, 1, heading(bx - ax, bz - az));
      }
    }
  }

  /** True beside the ways, not on them. */
  private open(x: number, z: number, pad: number): boolean {
    return this.land.verge[at(x, z)]! > pad && inside(x, z);
  }

  private tree(kind: number, x: number, z: number, room = 1.6): void {
    if (!this.open(x, z, 0.9) || lineDistance(STREAM_LINE, x, z) < 7 || !this.free(x, z, room)) return;
    const r = this.rng;
    const h = [r.range(8, 11.5), r.range(4, 5.4), r.range(9, 15), r.range(12, 17), r.range(5, 8)][kind]!;
    this.put(Kind.Tree, r.chance(0.09) ? Wood.Burnt : kind, x, z, 0.3, 0.3, h, r.range(0, 6.2));
  }

  private squares(): void {
    const r = this.rng;
    this.put(Kind.Column, Look.Fountain, -23, -72, 2.3, 2.3, 1.1);
    this.put(Kind.Column, Look.Memorial, 25, 70, 1.1, 1.1, 3.4);
    for (const s of [1, -1]) {
      for (const [x, z] of [[-38, -79], [-31, -80.5], [-8, -80], [4, -52], [4, -60], [-39, -53]] as const) this.tree(Wood.Linden, x * s, z * s, 1);
      // Market stalls that nobody cleared away.
      for (const [x, z] of [[-13, -77], [-31, -61], [-29.5, -72]] as const) if (r.chance(0.65)) this.put(Kind.Shelter, 0, (x + r.range(-1, 1)) * s, (z + r.range(-1, 1)) * s, 1.1, 1.7, 2.5, r.range(0, 3.1));
    }
    // Graves in rows behind their wall.
    const yard = PATCHES.find((p) => p.cover === 'grave')!;
    for (let x = -8; x <= 8; x += 5.2) for (let z = -9; z <= 9; z += 3.4) if (r.chance(0.9)) this.put(Kind.Fence, Look.Graves, yard.x + x, yard.z + z, 1.7, 0.16, 1, r.range(-0.03, 0.03));
    for (const s of [1, -1]) this.ring(-40 * s, -106 * s, 11, 12, 0, s > 0 ? Kind.Fence : Kind.Brick, s > 0 ? Look.Pickets : Look.StoneWall, s > 0 ? 1.1 : 1.5, 0.12);
    this.put(Kind.Column, Look.Well, -40, -106, 1, 1, 2.6);
    this.tree(Wood.Linden, 47, 114);
    this.tree(Wood.Linden, 33, 97);
  }

  /** Walls or fences around a rectangle, in pieces, with gaps. */
  private ring(x: number, z: number, hx: number, hz: number, yaw: number, kind: Kind, look: number, h: number, gaps: number, skip = -1): void {
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const thick = kind === Kind.Brick ? 0.2 : 0.08;
    for (let side = 0; side < 4; side++) {
      if (side === skip) continue;
      const alongX = side % 2 === 0;
      const length = alongX ? hx : hz;
      const n = Math.max(1, Math.round((length * 2) / 4.6));
      const half = length / n;
      for (let i = 0; i < n; i++) {
        if (this.rng.chance(gaps)) continue;
        const along = -length + half * (2 * i + 1);
        const out = (side < 2 ? 1 : -1) * (alongX ? hz : hx);
        const a = alongX ? along : out;
        const b = alongX ? out : along;
        const px = x + a * c + b * s;
        const pz = z - a * s + b * c;
        const ends = [-0.9, 0, 0.9].every((k) => {
          const ex = px + (alongX ? c : s) * half * k;
          const ez = pz + (alongX ? -s : c) * half * k;
          return this.open(ex, ez, 0.8) && this.free(ex, ez, 0.35) && lineDistance(STREAM_LINE, ex, ez) > STREAM.bank;
        });
        if (ends) this.put(kind, look, px, pz, alongX ? half : thick, alongX ? thick : half, h, yaw);
      }
    }
  }

  /** Land behind a house: a wall or fence, fruit trees, sometimes a cart or a wood pile. */
  private garden(l: Lot): void {
    const r = this.rng;
    if ((l.style !== Style.Cottage && l.style !== Style.Townhouse) || r.chance(0.22)) return;
    const deep = r.range(5, 7);
    // Local direction away from the street.
    const [a, b] = l.front === 0 ? [0, -(l.hz + deep + 0.3)] : [-(l.hx + deep + 0.3), 0];
    const x = l.x + a * l.cos + b * l.sin;
    const z = l.z - a * l.sin + b * l.cos;
    const [hx, hz] = l.front === 0 ? [l.hx + r.range(0, 1.5), deep] : [deep, l.hz + r.range(0, 1.5)];
    const stone = r.chance(0.45);
    this.ring(x, z, hx, hz, l.yaw, stone ? Kind.Brick : Kind.Fence, stone ? Look.GardenWall : r.chance(0.5) ? Look.Pickets : Look.Rails, stone ? 1.7 : 1.15, 0.16, l.front === 0 ? 0 : 1);
    const n = 1 + r.int(3);
    for (let i = 0; i < n; i++) {
      const u = r.range(-0.7, 0.7) * hx;
      const v = r.range(-0.7, 0.7) * hz;
      this.tree(Wood.Apple, x + u * l.cos + v * l.sin, z - u * l.sin + v * l.cos, 1.4);
    }
    if (r.chance(0.25) && this.free(x, z, 2.2) && this.open(x, z, 2)) this.put(Kind.Cart, r.int(2), x, z, 0.85, 1.9, 1.3, r.range(0, 6.2));
  }

  private fields(): void {
    const r = this.rng;
    for (const p of PATCHES) {
      const local = (a: number, b: number): P => [p.x + a * p.cos + b * p.sin, p.z - a * p.sin + b * p.cos];
      const area = p.hx * p.hz * 4;
      if (p.cover === 'orchard') {
        for (let a = -p.hx + 3; a < p.hx - 2; a += 9) for (let b = -p.hz + 3; b < p.hz - 2; b += 8.6) if (r.chance(0.86)) this.tree(Wood.Apple, ...local(a + r.range(-0.5, 0.5), b + r.range(-0.5, 0.5)));
        this.ring(p.x, p.z, p.hx, p.hz, p.yaw, Kind.Fence, Look.Rails, 1.15, 0.35);
      } else if (p.cover === 'wood') {
        for (let i = 0; i < area / 80; i++) this.tree(r.chance(0.8) ? Wood.Spruce : Wood.Linden, ...local(r.range(-1, 1) * p.hx, r.range(-1, 1) * p.hz), 2.3);
      } else if (p.cover === 'stubble') {
        for (let a = -p.hx + 7; a < p.hx - 4; a += 13) {
          for (let b = -p.hz + 7; b < p.hz - 4; b += 14) {
            const [x, z] = local(a + r.range(-2, 2), b + r.range(-2, 2));
            if (r.chance(0.62) && this.open(x, z, 3) && this.free(x, z, 2.4)) this.put(Kind.Hay, 0, x, z, 1.7, 1.7, r.range(2.4, 3.3), r.range(0, 6.2));
          }
        }
      } else if (p.cover === 'plough') {
        this.ring(p.x, p.z, p.hx, p.hz, p.yaw, Kind.Fence, Look.Rails, 1.15, 0.55);
      } else if (p.cover === 'yard' && p.hx > 12) {
        for (let i = 0; i < 5; i++) {
          const [x, z] = local(r.range(-0.8, 0.8) * p.hx, r.range(-0.8, 0.8) * p.hz);
          if (!this.free(x, z, 2.6) || !this.open(x, z, 2.5)) continue;
          if (i < 2) this.put(Kind.Cart, i, x, z, 0.85, 1.9, 1.3, r.range(0, 6.2));
          else if (i === 2) this.put(Kind.Pump, 0, x, z, 0.9, 0.9, 1.1, r.range(0, 3.1));
          else this.put(Kind.Hay, 0, x, z, 1.5, 1.5, r.range(2, 2.8), r.range(0, 6.2));
        }
      }
    }
  }

  private streets(): void {
    const r = this.rng;
    for (const path of LINES) {
      if (path.surface === 'rail') continue;
      const { points, half } = path;
      const cobble = path.surface === 'cobble';
      const beside = (i: number, off: number): { x: number; z: number; yaw: number } => {
        const [ax, az] = points[Math.max(0, i - 1)]!;
        const [bx, bz] = points[Math.min(points.length - 1, i + 1)]!;
        const len = Math.sqrt((bx - ax) ** 2 + (bz - az) ** 2);
        return { x: points[i]![0] + ((bz - az) / len) * off, z: points[i]![1] - ((bx - ax) / len) * off, yaw: heading(bx - ax, bz - az) };
      };
      const core = (x: number, z: number): boolean => (x / 165) ** 2 + (z / 145) ** 2 < 1;
      // Gas lamps in the village, telegraph poles and poplars along the road outside.
      if (cobble) {
        for (let i = 4; i < points.length - 5; i += 4) {
          const side = (i / 4) % 2 ? 1 : -1;
          const p = beside(i, side * (half + 1));
          const lit = core(p.x, p.z);
          if (!lit && i % 8) continue;
          if (!inside(p.x, p.z) || !this.open(p.x, p.z, 0.4) || !this.free(p.x, p.z, 0.5) || lineDistance(STREAM_LINE, p.x, p.z) < 10) continue;
          if (lit) this.put(Kind.Lamp, 0, p.x, p.z, 0.13, 0.13, 3.9, p.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2));
          else this.put(Kind.Signal, 0, p.x, p.z, 0.14, 0.14, 7.2, p.yaw);
          if (!lit) {
            const t = beside(i + 2, -side * (half + 3));
            this.tree(Wood.Poplar, t.x, t.z);
          }
        }
      }
      for (let s = r.range(4, 9); s < points.length - 5; s += r.range(4, 9)) {
        const i = Math.floor(s);
        const p = beside(i, (r.chance(0.5) ? 1 : -1) * (half - r.range(0.6, 1.6)));
        if (!r.chance(cobble ? 0.62 : 0.4) || !inside(p.x, p.z) || !this.free(p.x, p.z, 2.9) || lineDistance(STREAM_LINE, p.x, p.z) < 15) continue;
        const yaw = p.yaw + (r.chance(0.5) ? Math.PI : 0) + r.range(-0.3, 0.3) * (r.chance(0.3) ? 3 : 0.6);
        const roll = r.next();
        if (roll < 0.26) this.put(Kind.Car, r.int(2), p.x, p.z, 0.85, 2.1, 1.6, yaw);
        else if (roll < 0.52) this.put(Kind.Van, r.int(3), p.x, p.z, 1.12, 3.1, 2.7, yaw);
        else if (roll < 0.76) this.put(Kind.Cart, r.int(2), p.x, p.z, 0.85, 1.9, 1.3, yaw);
        else if (roll < 0.83 && cobble) this.put(Kind.Tanker, 0, p.x, p.z, 1.15, 3.7, 2.7, yaw);
        else if (roll < 0.9) this.put(Kind.Pump, 0, p.x, p.z, 0.9, 0.9, 1.1, yaw);
        else this.put(Kind.Barrier, 0, p.x, p.z, 1.9, 0.45, 1, yaw + 1.4);
        if (roll < 0.6 && r.chance(0.12)) this.w.fires.push({ x: p.x + r.range(-1, 1), z: p.z + r.range(-1, 1), size: r.range(0.7, 1.4) });
      }
    }
    // Barricades that close half of a street.
    for (const s of [1, -1]) {
      for (const [x, z, yaw] of [[-101, -86, 1.2], [-3, -34, 0], [52, -79, 1.35], [-124, -100, 0.4], [-136, -34, 0.1], [112, -88, 0.3], [-44, -68, 1.25], [150, -146, 0.8]] as const) {
        if (!r.chance(0.72)) continue;
        const side = r.chance(0.5) ? 1 : -1;
        const c = Math.cos(yaw);
        const n = Math.sin(yaw);
        const place = (kind: Kind, a: number, b: number, hx: number, hz: number, h: number, turn: number): void => {
          const px = (x + a * c + b * n) * s;
          const pz = (z - a * n + b * c) * s;
          if (this.free(px, pz, Math.max(hx, hz) * 0.8)) this.put(kind, 0, px, pz, hx, hz, h, yaw + turn);
        };
        if (r.chance(0.6)) {
          place(Kind.Hedgehog, side * 3.6, 0, 0.75, 0.75, 1.35, r.range(0, 1.5));
          place(Kind.Hedgehog, side * 6, 1, 0.75, 0.75, 1.35, r.range(0, 1.5));
        } else {
          place(Kind.Sandbag, side * 4, 0, 1.6, 0.5, 1.15, 0);
          place(Kind.Sandbag, side * 6.4, 1.7, 0.5, 1.6, 1.15, 0);
        }
      }
      // The place name on the main road, and signposts where lanes meet.
      this.put(Kind.Sign, 0, -196 * s, -119.5 * s, 0.6, 0.12, 2.7, 1.62 + (s > 0 ? 0 : Math.PI));
      this.put(Kind.Sign, 1, -112 * s, -83.5 * s, 0.14, 0.14, 2.9, 1.2);
      this.put(Kind.Sign, 1, 118 * s, -118 * s, 0.14, 0.14, 2.9, 2.2);
    }
  }

  private railway(): void {
    const { points } = LINES.find((p) => p.surface === 'rail')!;
    for (const start of [22, 60, 74]) {
      if (this.rng.chance(0.2)) continue;
      const n = 1 + this.rng.int(2);
      for (let k = 0; k < n; k++) {
        const i = start + k * 4;
        const [ax, az] = points[i - 1]!;
        const [bx, bz] = points[i + 1]!;
        const [x, z] = points[i]!;
        if (inside(x, z) && this.free(x, z, 2.2)) this.put(Kind.Freight, this.rng.int(2), x, z, 1.45, 4.6, 3.7, heading(bx - ax, bz - az));
      }
    }
  }

  /** Single trees and bushes over the meadows and along the water. */
  private wilds(): void {
    const r = this.rng;
    for (let i = 0; i < 64; i++) {
      const x = r.range(-280, 280);
      const z = r.range(-280, 280);
      if (PATCHES.some((p) => within(p, x, z, 2)) || SPAWNS.some((s) => (s[0] - x) ** 2 + (s[1] - z) ** 2 < 30 ** 2)) continue;
      this.tree(r.chance(0.35) ? Wood.Spruce : r.chance(0.5) ? Wood.Apple : Wood.Linden, x, z, 3);
    }
    for (let i = 3; i < STREAM_LINE.length - 3; i += 5) {
      const [x, z] = STREAM_LINE[i]!;
      if (Math.abs(x) < 100 || FORDS.some(([fx, fz]) => (fx - x) ** 2 + (fz - z) ** 2 < 24 ** 2)) continue;
      this.tree(Wood.Linden, x + r.range(-2, 2), z + (r.chance(0.5) ? 1 : -1) * r.range(11, 15));
    }
  }

  /** A few haystacks burn, so that the fields have light too. */
  private burning(): void {
    const hay = this.w.solids.filter((s) => s.kind === Kind.Hay);
    const step = Math.floor(hay.length / 8);
    for (let i = hashInt(this.w.seed, 77) % step; i < hay.length; i += step) {
      const { x, z, yaw } = hay[i]!;
      this.w.fires.push({ x: x + Math.sin(yaw) * 1.4, z: z + Math.cos(yaw) * 1.4, size: 1.3 + (i % 4) * 0.2 });
    }
  }

  private sites(): void {
    const { w, rng } = this;
    const pairs = rng.shuffle([...PAIRED]);
    const first = pairs[0]!;
    const second = pairs.slice(1).find((p) => (p.x - first.x) ** 2 + (p.z - first.z) ** 2 > 110 ** 2)!;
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

export const VILLAGE: Plan = {
  id: MapId.Village,
  key: 'village',
  name: 'German village',
  place: 'Krähenfurt',
  story: 'Krähenfurt, 1945. Five command tanks hold what is left of the village. Hunt them down.',
  views: {
    menu: { x: -29, z: -63, yaw: 1.1 },
    street: { x: -82, z: -80, yaw: 1.25 },
    open: { x: -204, z: -127, yaw: 1.4 },
    hill: { x: -96, z: -215, yaw: 0.6 },
  },
  height: heightAt,
  deep: () => false,
  rough: (x, z) => land().rough[at(x, z)]!,
  wet: (x, y, z) => y < STREAM.water + 0.5 && lineDistance(STREAM_LINE, x, z) < 6,
  covered: () => false,
  build: (w) => new VillageLayout(w, hashInt(w.seed, 1945)).run(),
};
