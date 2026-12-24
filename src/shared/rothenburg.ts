// The old town of Rothenburg ob der Tauber: real streets, houses, wall and towers at true size,
// from OpenStreetMap. Heights are not in that data, so the slopes are made up after the real
// ones: level around the market, falling towards the Plönlein, and steep below the western wall.
// The seed decides what the war did to each house, and where wrecks, barricades and command
// tanks are.

import { MapId } from './config.ts';
import type { PlaceName, Plan } from './layout.ts';
import { heading, Look, type Lot, lot, LotLayout, snap, Wood } from './lots.ts';
import { clamp, hashInt, lerp, noise2, Rng, smoothstep } from './math.ts';
import { FOUNTAINS, HOUSES, STREETS, TREES, WALLS } from './rothenburgdata.ts';
import { type Hole, Kind, type Patch, type Path, type Spot, Style, within } from './things.ts';
import { curve, lineDistance, type P } from './village.ts';

const pairs = (v: readonly number[]): P[] => Array.from({ length: v.length / 2 }, (_, i): P => [v[i * 2]!, v[i * 2 + 1]!]);

/** Points every three metres, which is what routes, ground and minimap expect. */
export const LINES: readonly Path[] = STREETS.map(([, half, at]) => ({ surface: 'cobble' as const, half, points: curve(pairs(at)) }));
const WALL_LINES = WALLS.map(pairs);
/** Streets, churches, towers and the town hall. The town wall and its outworks speak for themselves. */
const NAMES: readonly PlaceName[] = [
  ...HOUSES.filter((h) => h[10] && !/wehr|Turm an/.test(h[10])).map((h) => ({ text: h[10], points: [[h[0], h[1]] as const] })),
  ...STREETS.flatMap(([text], i) => (text ? [{ text, points: LINES[i]!.points }] : [])),
];

/** Gate towers that a street runs through: middle, direction of the street, and height of the walls. */
export interface Gate {
  name: string;
  x: number;
  z: number;
  yaw: number;
  eaves: number;
  rise: number;
  /** Half its width and depth, and half the width of the way through. */
  half: number;
  deep: number;
  open: number;
  /** One of the two towers of the Plönlein, which are drawn after the real ones. */
  look?: 'siebers' | 'kobolzell';
}
const WIDE = { half: 6, deep: 4, open: 4 };
export const GATES: readonly Gate[] = [
  { name: 'Weißer Turm', x: 45, z: -109.6, yaw: 1.05, eaves: 21, rise: 7, ...WIDE },
  { name: 'Markusturm', x: 109.9, z: 14, yaw: 1.55, eaves: 18, rise: 7, ...WIDE },
  { name: 'Siebersturm', x: 42.9, z: 361, yaw: 0.17, eaves: 21.2, rise: 3.8, half: 4.3, deep: 3.7, open: 3.2, look: 'siebers' },
  { name: 'Kobolzeller Tor', x: 15.1, z: 368.5, yaw: -0.31, eaves: 13.5, rise: 5.4, half: 4.2, deep: 3.2, open: 3.25, look: 'kobolzell' },
  { name: 'Klingentor', x: -234.9, z: -338.6, yaw: 0.09, eaves: 23, rise: 7, ...WIDE },
  { name: 'Galgentorturm', x: 299.6, z: -251.7, yaw: -1.07, eaves: 22, rise: 8, ...WIDE },
  { name: 'Rödertor', x: 311.6, z: 40.6, yaw: 1.4, eaves: 19, rise: 7, ...WIDE },
];
/** Height of the way through every gate. */
export const ARCH = 5.4;

/** The houses at the Plönlein, the fork south of the market that everybody has seen on a picture:
 * their number, the middle of the house in the data, and what the real one looks like. */
const FINE: readonly (readonly [look: number, x: number, z: number, opt: Partial<Lot>])[] = [
  // The yellow house in the fork, with its gable to the north.
  [1, 29, 328.6, { x: 29.2, z: 328.5, hx: 3.4, hz: 5.6, yaw: 0.1 - Math.PI, eaves: 6.9, rise: 6.5 }],
  [2, 28.9, 338.4, { eaves: 8, rise: 6.4 }],
  // East side, on the left when looking south.
  [3, 42.7, 280.7, { eaves: 7.6, rise: 8 }], [4, 40.4, 292, { eaves: 8.2, rise: 3.6 }], [5, 48, 299, { eaves: 8.4, rise: 8.4 }], [6, 47.2, 313.3, { eaves: 7.6, rise: 6.2 }],
  [7, 51.1, 333.6, { yaw: 1.89 - Math.PI, eaves: 7.8, rise: 6 }], [8, 49.3, 343.6, { eaves: 6.6, rise: 4 }],
  // West side, down the Kobolzeller Steige.
  [9, 13.1, 287.8, { eaves: 7.4, rise: 5.4 }], [10, 10.4, 295.8, { eaves: 6.8, rise: 4.8 }], [11, 8.8, 302.5, { eaves: 7.6, rise: 5 }], [12, 9.4, 310.3, { eaves: 7.2, rise: 5.6 }],
  [13, 11.4, 318.4, { x: 10.4, eaves: 6.8, rise: 4.8 }], [14, 11.9, 326, { eaves: 7, rise: 5 }], [15, 9, 334, { eaves: 6.6, rise: 5.4 }], [16, 8.5, 343, { eaves: 6.4, rise: 5.2 }],
  [17, 29.2, 347.7, { eaves: 6.4, rise: 6.4 }],
];
/** Stone posts with an iron rail between the two streets of the Plönlein. */
const RAIL: readonly P[] = [[25.1, 284.4], [26.4, 290.2], [27.7, 296], [28.8, 301], [29.7, 306], [30.3, 311], [31, 316], [31.6, 320.6]];
/** The town wall is thinner than the real one, but as high. */
export const WALL = { half: 0.7, height: 6.4 };
/** Places where the wall has fallen, so that the slopes and the ditch outside can be reached. */
const BREACHES: readonly P[] = [[-120, 187], [-25, 249], [235, 207], [130, 303], [292, 121]];

const patch = (cover: Patch['cover'], x: number, z: number, hx: number, hz: number, yaw = 0): Patch => ({ cover, x, z, hx, hz, yaw, sin: Math.sin(yaw), cos: Math.cos(yaw) });
export const PATCHES: readonly Patch[] = [
  patch('square', -52, 19, 25, 13, -0.08), patch('square', -36, -7, 11, 22, -0.16),
  patch('square', 27.6, 309, 4.6, 15, 0.13), patch('orchard', -206, 287, 38, 24, 0.2), patch('orchard', -102, 305, 30, 22, -0.1), patch('plough', -202, 219, 34, 18, -0.35), patch('orchard', 152, 353, 46, 14, -0.2),
];

const HALF = 403;
/** The relief reaches a little further than the map. */
const REACH = 412;
const SIDE = REACH + 1;
const node = (i: number): number => i * 2 - REACH;
const at = (x: number, z: number): number => clamp(Math.round((z + REACH) / 2), 0, SIDE - 1) * SIDE + clamp(Math.round((x + REACH) / 2), 0, SIDE - 1);

function forGrid(x: number, z: number, reach: number, fn: (o: number, x: number, z: number) => void): void {
  const i1 = Math.min(SIDE - 1, Math.ceil((x + reach + REACH) / 2));
  const j1 = Math.min(SIDE - 1, Math.ceil((z + reach + REACH) / 2));
  for (let j = Math.max(0, Math.floor((z - reach + REACH) / 2)); j <= j1; j++) for (let i = Math.max(0, Math.floor((x - reach + REACH) / 2)); i <= i1; i++) fn(j * SIDE + i, node(i), node(j));
}

/** Turns the houses of the data into lots. */
function survey(): Lot[] {
  const rng = new Rng(1274);
  const lots: Lot[] = [];
  for (const [x, z, hx, hz, turn, levels, kind, front, height, , name] of HOUSES) {
    // Low works outside the wall are not towers.
    if (GATES.some((g) => g.name === name) || /wehr/.test(name)) continue;
    if (GATES.some((g) => Math.hypot(g.x - x, g.z - z) < 5)) continue;
    const fine = FINE.find((f) => Math.hypot(f[1] - x, f[2] - z) < 0.4);
    const yaw = turn / 1024;
    if (fine) {
      const o = fine[3];
      lots.push(lot(Style.Cottage, o.x ?? x, o.z ?? z, o.hx ?? hx, o.hz ?? hz, o.yaw ?? yaw, 0, o.eaves!, { rise: o.rise!, keep: true, look: fine[0] }));
      continue;
    }
    const rise = Math.min(9.5, hx * 1.2);
    if (kind === 2) {
      const great = name === 'St. Jakob';
      const [w, l] = great ? [9.5, 22] : [Math.min(hx, 7.4), Math.min(hz, 20)];
      lots.push(lot(Style.Church, x, z, w, l, yaw, 0, great ? 15 : 9, { rise: great ? 11 : 8, keep: true }));
      // Two unequal towers stand at the western end of St. Jakob.
      if (great) for (const s of [-1, 1]) lots.push(lot(Style.Steeple, x - Math.abs(Math.sin(yaw)) * (l + 3.8) + s * 5.2 * Math.cos(yaw), z - Math.cos(yaw) * Math.sign(Math.sin(yaw)) * (l + 3.8) - s * 5.2 * Math.sin(yaw), 3.6, 3.6, yaw, 0, s > 0 ? 33 : 31, { rise: 21, keep: true }));
    } else if (kind === 3) {
      // The town hall is two long houses side by side: the old one carries the white tower.
      const s = Math.sin(yaw);
      const c = Math.cos(yaw);
      lots.push(lot(Style.Hall, x + 7.8 * c, z - 7.8 * s, 7.4, Math.min(hz, 17.5), yaw, 1, 12.6, { rise: 9.5, keep: true }));
      lots.push(lot(Style.Hall, x - 7.8 * c + 3.6 * s, z + 7.8 * s + 3.6 * c, 7.4, 13.4, yaw, 1, 11.4, { rise: 9.5, keep: true }));
      lots.push(lot(Style.Steeple, x - 7.8 * c - 13.6 * s, z + 7.8 * s - 13.6 * c, 3.2, 3.2, yaw, 0, 39, { rise: 13, keep: true }));
    } else if (kind === 4) {
      const r = clamp(Math.min(hx, hz), 3, 4.2);
      lots.push(lot(Style.Steeple, x, z, r, r, yaw, 0, height ? height - 9 : 13, { rise: 8, keep: true }));
    } else {
      // Small houses can be driven through. Large ones only come down under fire.
      const small = hx * hz * 4 < 125 && Math.abs(x) < HALF - 22;
      const hollow = small && rng.chance(0.46);
      const tall = levels >= 3;
      // The corner house of market and Hafengasse is smaller than the real one, or no tank could pass.
      const corner = Math.hypot(x + 17.4, z - 22.6) < 1.5 ? 0.72 : 1;
      const eaves = kind === 1 ? rng.range(4.4, 5.2) : tall ? rng.range(7.6, 8.8) : levels === 1 ? rng.range(3, 3.5) : rng.range(5.1, 5.9);
      lots.push(lot(kind === 1 ? Style.Barn : tall ? Style.Townhouse : Style.Cottage, x, z - (1 - corner) * 5, hx * corner, hz * corner, yaw, front as 0 | 1, eaves, { hollow, rise: rise * corner }));
    }
  }
  return lots;
}

interface Land {
  lots: readonly Lot[];
  holes: readonly Hole[];
  height: Float32Array;
  verge: Float32Array;
  rough: Uint8Array;
}

/** The Kobolzeller Steige falls away beside the level way to the Siebers Tower. */
const named = (...names: string[]): P[][] => STREETS.flatMap(([name], i) => (names.includes(name) ? [LINES[i]!.points as P[]] : []));
const LOWER = named('Kobolzeller Steige');
const UPPER = named('Untere Schmiedgasse', 'Plönlein', 'Spitalgasse', 'Röderschütt');
const away = (lines: readonly P[][], x: number, z: number): number => Math.min(...lines.map((l) => lineDistance(l, x, z)));
function dip(x: number, z: number): number {
  if (z < 299 || x < -32 || x > 62) return 0;
  const low = away(LOWER, x, z);
  if (low > 42) return 0;
  const [a, b] = [Math.max(0, low - 3.9), Math.max(0, away(UPPER, x, z) - 4.3)];
  const t = clamp((z - 299) / 72, 0, 1);
  return 6.8 * (t * 0.6 + t * t * (3 - 2 * t) * 0.4) * smoothstep(0, 1, b / (a + b + 1e-3)) * (1 - smoothstep(20, 42, low));
}

/** The town wall above the Tauber valley, north and south of the castle garden. The land drops outside it. */
const BROWS: readonly (readonly P[])[] = [
  [[-262, -440], [-240, -384], [-268, -334], [-313, -302], [-336, -276], [-318, -257], [-300, -210], [-302, -176], [-316, -130], [-312, -88], [-315, -47], [-336, -1], [-347, 34], [-358, 41], [-384, 54], [-411, 71], [-440, 88]],
  [[-440, 160], [-411, 149], [-375, 134], [-332, 119], [-280, 115], [-231, 125], [-198, 143], [-146, 170], [-95, 197], [-81, 196], [-54, 191], [-44, 187], [-37, 228], [-10, 296], [-5, 309], [6, 370], [2, 383], [-8, 407], [-8, 440]],
];
/** Corners of the map that close the outlines. */
const RINGS: readonly (readonly P[])[] = [[...BROWS[0]!, [-440, -440]], [...BROWS[1]!, [-440, 440]]];

let made: Land | null = null;
function land(): Land {
  if (made) return made;
  const height = new Float32Array(SIDE * SIDE);
  const verge = new Float32Array(SIDE * SIDE).fill(20);
  const rough = new Uint8Array(SIDE * SIDE).fill(1);
  for (const p of LINES) {
    for (let k = 1; k < p.points.length; k++) {
      const piece = p.points.slice(k - 1, k + 1);
      const [ax, az] = piece[0]!;
      forGrid(ax, az, 24, (o, x, z) => {
        verge[o] = Math.min(verge[o]!, lineDistance(piece, x, z) - p.half);
      });
    }
  }
  const lots = survey();
  for (let j = 0; j < SIDE; j++) {
    for (let i = 0; i < SIDE; i++) {
      const x = node(i);
      const z = node(j);
      const o = j * SIDE + i;
      // Down the Schmiedgasse to the Plönlein, and a little up towards the north.
      let h = 0.9 * smoothstep(31, -169, z) - 4.6 * smoothstep(111, 361, z) + (noise2(x / 70 + 4.5, z / 70 + 8.5, 1274) - 0.5) * 1.4;
      const outside = below(x, z);
      const brow = outside ? slopeAt(x, z) : 0;
      if (outside) h -= 13 * smoothstep(3, 120, brow) + 1.1 * Math.max(0, Math.sin(brow / 7)) * smoothstep(16, 40, brow) * 0.5;
      height[o] = h - dip(x, z);
      if (verge[o]! < 0.5) rough[o] = 0;
      else if (outside) rough[o] = 2;
    }
  }
  // Level ground under every house, so that rows step down a slope.
  const flat = Float32Array.from(height);
  const pull = new Float32Array(SIDE * SIDE);
  for (const l of lots) {
    const level = flat[at(l.x, l.z)]!;
    forGrid(l.x, l.z, l.hx + l.hz + 4, (o, x, z) => {
      const dx = x - l.x;
      const dz = z - l.z;
      const out = Math.max(Math.abs(dx * l.cos - dz * l.sin) - l.hx, Math.abs(dx * l.sin + dz * l.cos) - l.hz);
      const k = 1 - smoothstep(0, 3, out);
      if (k > pull[o]!) {
        pull[o] = k;
        height[o] = lerp(flat[o]!, level, k * (verge[o]! < 0 ? 0.25 : 1));
      }
    });
  }
  const holes: Hole[] = [];
  const rng = new Rng(1945);
  for (let n = 0; n < 1700 && holes.length < 84; n++) {
    const x = snap(rng.range(-HALF + 22, HALF - 22));
    const z = snap(rng.range(-HALF + 22, HALF - 22));
    const r = snap(rng.range(2.2, 4.4));
    if (verge[at(x, z)]! < r * 0.7 || lots.some((l) => within(l, x, z, r + 0.8)) || holes.some((q) => (q.x - x) ** 2 + (q.z - z) ** 2 < (q.r + r + 3) ** 2) || WALL_LINES.some((w) => lineDistance(w, x, z) < r + 2)) continue;
    holes.push({ x, z, r });
  }
  for (const q of holes) {
    forGrid(q.x, q.z, q.r * 1.7, (o, x, z) => {
      const d = Math.sqrt((x - q.x) ** 2 + (z - q.z) ** 2) / q.r;
      height[o]! += q.r * (-0.27 * (1 - smoothstep(0, 1, d)) + 0.055 * smoothstep(0.7, 1, d) * (1 - smoothstep(1.1, 1.7, d)));
    });
  }
  made = { lots, holes, height, verge, rough };
  return made;
}

/** True on the valley side of the western and southern wall. */
export function below(x: number, z: number): boolean {
  if (x > 10) return false;
  return RINGS.some((ring) => {
    let odd = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, az] = ring[i]!;
      const [bx, bz] = ring[j]!;
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
    }
    return odd;
  });
}

/** Metres from the wall above the valley. */
export const slopeAt = (x: number, z: number): number => Math.min(...BROWS.map((b) => lineDistance(b, x, z)));

function heightAt(x: number, z: number): number {
  const { height } = land();
  const u = clamp((x + REACH) / 2, 0, SIDE - 1.001);
  const v = clamp((z + REACH) / 2, 0, SIDE - 1.001);
  const i = Math.floor(u);
  const j = Math.floor(v);
  const o = j * SIDE + i;
  const a = height[o]! + (height[o + 1]! - height[o]!) * (u - i);
  const b = height[o + SIDE]! + (height[o + SIDE + 1]! - height[o + SIDE]!) * (u - i);
  return a + (b - a) * (v - j);
}

/** Metres to the edge of the nearest street. Negative on it. */
export const vergeAt = (x: number, z: number): number => land().verge[at(x, z)]!;

/** Pairs of places, one near each team, whose ways are equally long for both. */
const PAIRED: readonly (readonly [P, P])[] = [
  [[-104, -15], [93, -3]], [[-99, -186], [18, -202]], [[-110, 102], [82, 57]], [[-168, 136], [190, 145]], [[-148, -198], [117, -151]], [[-164, -97], [88, -89]],
];
/** Places in the middle. They lie a little farther from the western spawn, because its team gets through the wide Herrngasse more easily. */
const BETWEEN: readonly P[] = [[0, -159], [25, -154], [13, 164], [24, 155]];
/** Ammunition (0) and repair (1), in pairs that are fair in the same way. */
const SUPPLIES: readonly (readonly [number, number, 0 | 1])[] = [
  [-40, 32, 1], [32, 24, 1], [-191, 39, 0], [182, 25, 0], [-269, 110, 1], [255, 92, 1], [-162, -32, 0], [112, -47, 0], [-88, -112, 1], [45, -156, 1], [-230, -114, 0], [207, -104, 0], [-312, -255, 1], [236, -312, 1], [20, 259, 0], [-52, -290, 0],
];

/** Rödergasse and Hafengasse, the only straight way from the eastern gate to the market. Nothing stands in it, or the team in the east would have farther to go. */
const MAIN: readonly P[] = [[290, 26], [195, 15], [83, 19], [3, 31], [-20, 30]];

/** A place on a street, looking along it. */
function on([x, z]: P): Spot {
  let best: Spot = { x, z, yaw: 0 };
  let least = Infinity;
  for (const { points } of LINES) for (let i = 1; i < points.length - 1; i++) {
    const [px, pz] = points[i]!;
    const d = (px - x) ** 2 + (pz - z) ** 2;
    if (d >= least) continue;
    least = d;
    best = { x: px, z: pz, yaw: heading(points[i + 1]![0] - points[i - 1]![0], points[i + 1]![1] - points[i - 1]![1]) };
  }
  return best;
}

/** Turns a place on a street towards the east (1) or the west (-1). */
const facing = (p: Spot, side: number): Spot => (Math.sin(p.yaw) * side > 0 ? p : { ...p, yaw: p.yaw + Math.PI });

/** Nothing stands in the view of the fork that everybody knows. The houses there carry their own lamps. */
const postcard = (x: number, z: number): boolean => x > 12 && x < 48 && z > 274 && z < 350;

const inside = (x: number, z: number): boolean => Math.abs(x) < HALF - 8 && Math.abs(z) < HALF - 8;

class TownLayout extends LotLayout {
  private readonly land = land();

  run(): void {
    const { w } = this;
    w.paths.push(...LINES);
    w.patches.push(...PATCHES);
    w.holes.push(...this.land.holes);
    this.edges();
    for (const g of GATES) this.gate(g);
    for (const l of this.land.lots) this.lot(l);
    this.wall();
    this.squares();
    this.streets();
    this.greens();
    this.sites();
  }

  private edges(): void {
    const { plan } = this.w;
    for (let i = 0; i < 28; i++) {
      const m = -HALF + 14.4 + i * 28.8;
      for (const side of [-1, 1]) {
        this.put(Kind.Edge, 0, m, side * (HALF + 5), 14.8, 5, 24, 0, plan.height(m, side * HALF) - 6);
        this.put(Kind.Edge, 0, side * (HALF + 5), m, 5, 14.8, 24, 0, plan.height(side * HALF, m) - 6);
      }
    }
  }

  /** Two legs and the tower above them. A tank fits through the arch. */
  private gate(g: (typeof GATES)[number]): void {
    const y = this.w.plan.height(g.x, g.z);
    const c = Math.cos(g.yaw);
    const s = Math.sin(g.yaw);
    const leg = (g.half - g.open) / 2;
    for (const side of [-1, 1]) this.put(Kind.Pillar, 0, g.x + side * (g.open + leg) * c, g.z - side * (g.open + leg) * s, leg, g.deep, ARCH + 1, g.yaw, y - 1);
    this.put(Kind.Pillar, 1, g.x, g.z, g.half, g.deep, g.eaves - ARCH, g.yaw, y + ARCH);
  }

  private wall(): void {
    const r = this.rng;
    const placed: P[] = [];
    for (const line of WALL_LINES) {
      const points = curve(line, 5.4);
      for (let i = 1; i < points.length; i++) {
        const [ax, az] = points[i - 1]!;
        const [bx, bz] = points[i]!;
        const len = Math.sqrt((bx - ax) ** 2 + (bz - az) ** 2);
        const [x, z] = [(ax + bx) / 2, (az + bz) / 2];
        if (len < 2 || Math.abs(x) > HALF - 1 || Math.abs(z) > HALF - 1) continue;
        // The data draws both faces of the wall. One is enough.
        if (placed.some((p) => (p[0] - x) ** 2 + (p[1] - z) ** 2 < 4.4 ** 2)) continue;
        placed.push([x, z]);
        const ends: P[] = [[ax, az], [x, z], [bx, bz]];
        if (ends.some(([px, pz]) => this.land.verge[at(px, pz)]! < 1)) continue;
        if (this.land.lots.some((l) => within(l, x, z, 0.4) || within(l, ax * 0.8 + x * 0.2, az * 0.8 + z * 0.2, 0.2) || within(l, bx * 0.8 + x * 0.2, bz * 0.8 + z * 0.2, 0.2))) continue;
        if (BREACHES.some((b) => (b[0] - x) ** 2 + (b[1] - z) ** 2 < 8.5 ** 2)) {
          if (!this.w.mounds.some((m) => (m.x - x) ** 2 + (m.z - z) ** 2 < 5 ** 2)) this.w.mounds.push({ x, z, hx: 3.4, hz: 3.6, sin: 0, cos: 1, h: 0.9, building: -1 });
          continue;
        }
        if (r.chance(0.03)) continue;
        this.put(Kind.Container, 0, x, z, WALL.half, len / 2 + 0.12, WALL.height, heading(bx - ax, bz - az));
      }
    }
  }

  private open(x: number, z: number, pad: number): boolean {
    return this.land.verge[at(x, z)]! > pad && inside(x, z);
  }

  private tree(kind: number, x: number, z: number, room = 1.6): void {
    if (!this.open(x, z, 0.4) || !this.free(x, z, room)) return;
    const r = this.rng;
    const h = [r.range(8, 11.5), r.range(4, 5.4), r.range(9, 15), r.range(12, 17), r.range(5, 8)][kind]!;
    this.put(Kind.Tree, r.chance(0.07) ? Wood.Burnt : kind, x, z, 0.3, 0.3, h, r.range(0, 6.2));
  }

  private squares(): void {
    const r = this.rng;
    for (let i = 1; i < RAIL.length; i++) {
      const [[ax, az], [bx, bz]] = [RAIL[i - 1]!, RAIL[i]!];
      this.put(Kind.Fence, Look.Posts, (ax + bx) / 2, (az + bz) / 2, 0.14, Math.hypot(bx - ax, bz - az) / 2, 1, heading(bx - ax, bz - az));
    }
    for (const [x, z] of FOUNTAINS) {
      // The one in the fork would stand in front of the yellow house.
      if (lineDistance(RAIL, x, z) < 5) continue;
      // Fountains stand beside the middle of a street here, so that tanks can pass.
      const v = this.land.verge[at(x, z)]!;
      if (v < -1.5 && !PATCHES.some((p) => p.cover === 'square' && within(p, x, z))) continue;
      if (this.free(x, z, 2)) this.put(Kind.Column, Look.Fountain, x, z, 2, 2, 1.1);
    }
    for (const [x, z] of [[-64, 15], [-70, 17], [-44, 7], [-30, -13], [-42, -17]] as const) if (r.chance(0.75) && this.free(x, z, 2)) this.put(Kind.Shelter, 0, x + r.range(-1, 1), z + r.range(-1, 1), 1.1, 1.7, 2.5, r.range(0, 3.1));
  }

  private streets(): void {
    const r = this.rng;
    for (const { points, half } of LINES) {
      const beside = (i: number, off: number): { x: number; z: number; yaw: number } => {
        const [ax, az] = points[Math.max(0, i - 1)]!;
        const [bx, bz] = points[Math.min(points.length - 1, i + 1)]!;
        const len = Math.sqrt((bx - ax) ** 2 + (bz - az) ** 2);
        return { x: points[i]![0] + ((bz - az) / len) * off, z: points[i]![1] - ((bx - ax) / len) * off, yaw: heading(bx - ax, bz - az) };
      };
      for (let i = 3; i < points.length - 3; i += 8) {
        const side = (i >> 3) % 2 ? 1 : -1;
        const p = beside(i, side * (half + 0.05));
        if (inside(p.x, p.z) && !postcard(p.x, p.z) && this.free(p.x, p.z, 0.2)) this.put(Kind.Lamp, 0, p.x, p.z, 0.13, 0.13, 3.9, p.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2));
      }
      for (let s = r.range(4, 12); s < points.length - 4; s += r.range(9, 20)) {
        const i = Math.floor(s);
        const p = beside(i, (r.chance(0.5) ? 1 : -1) * (half - r.range(0.7, 1.1)));
        if (!inside(p.x, p.z) || postcard(p.x, p.z) || !this.free(p.x, p.z, 1.2) || GATES.some((g) => Math.hypot(g.x - p.x, g.z - p.z) < 16) || lineDistance(MAIN, p.x, p.z) < 9) continue;
        const yaw = p.yaw + (r.chance(0.5) ? Math.PI : 0) + r.range(-0.12, 0.12);
        // Only light things stand in narrow lanes, or ways would differ too much from match to match.
        const roll = half < 4 ? 0.46 + r.next() * 0.34 : r.next();
        if (roll < 0.3) this.put(Kind.Car, r.int(2), p.x, p.z, 0.85, 2.1, 1.6, yaw);
        else if (roll < 0.46) this.put(Kind.Van, r.int(3), p.x, p.z, 1.12, 3.1, 2.7, yaw);
        else if (roll < 0.72) this.put(Kind.Cart, r.int(2), p.x, p.z, 0.85, 1.9, 1.3, yaw);
        else if (roll < 0.8) this.put(Kind.Pump, 0, p.x, p.z, 0.9, 0.9, 1.1, yaw);
        else if (roll < 0.9) this.put(Kind.Sandbag, 0, p.x, p.z, 1.6, 0.5, 1.15, yaw + Math.PI / 2);
        else this.put(Kind.Barrier, 0, p.x, p.z, 1.5, 0.45, 1, yaw + 1.4);
        if (roll < 0.46 && r.chance(0.14)) this.w.fires.push({ x: p.x + r.range(-1, 1), z: p.z + r.range(-1, 1), size: r.range(0.7, 1.4) });
      }
    }
  }

  /** The real trees of the town, more in the yards, and orchards below the wall. */
  private greens(): void {
    const r = this.rng;
    for (const [x, z] of pairs(TREES)) if (r.chance(0.55)) this.tree(Wood.Linden, x, z, 1);
    for (const p of PATCHES) {
      if (p.cover !== 'orchard') continue;
      for (let a = -p.hx + 3; a < p.hx - 2; a += 9) for (let b = -p.hz + 3; b < p.hz - 2; b += 8.6) if (r.chance(0.86)) this.tree(Wood.Apple, p.x + a * p.cos + b * p.sin + r.range(-0.5, 0.5), p.z - a * p.sin + b * p.cos + r.range(-0.5, 0.5));
    }
    for (let i = 0; i < 220; i++) {
      const [x, z] = [r.range(-HALF + 10, HALF - 10), r.range(-HALF + 10, HALF - 10)];
      this.tree(below(x, z) && r.chance(0.5) ? Wood.Spruce : r.chance(0.6) ? Wood.Apple : Wood.Linden, x, z, 2.4);
    }
  }

  private sites(): void {
    const { w, rng } = this;
    const order = rng.shuffle(PAIRED.map((q) => q.map(on)));
    const far = (p: Spot, metres: number): boolean => w.commandSites.every((o) => Math.hypot(p.x - o.x, p.z - o.z) > metres);
    w.commandSites.push(...order[0]!);
    w.commandSites.push(...order.slice(1).find((q) => q.every((p) => far(p, 62)))!);
    w.commandSites.push(rng.shuffle(BETWEEN.map(on)).find((p) => far(p, 50))!);
    for (const [x, z, type] of SUPPLIES) w.supplies.push({ x, z, type });
    for (let i = 0; i < 4; i++) {
      // Herrngasse in the west against Rödergasse in the east.
      w.spawns[0].push(facing(on([-300 + i * 12, 40]), 1));
      w.spawns[1].push(facing(on([284 - i * 12, 23.5 - i * 3.6]), -1));
    }
    this.clearSpots();
  }
}

export const ROTHENBURG: Plan = {
  id: MapId.Rothenburg,
  half: HALF,
  sky: 'clear',
  source: { text: 'Map data © OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' },
  names: NAMES,
  key: 'rothenburg',
  name: 'Rothenburg',
  place: 'Rothenburg ob der Tauber',
  story: 'Rothenburg ob der Tauber, 1945. Five command tanks hold the old town behind its wall. Hunt them down.',
  views: {
    menu: { x: -82, z: 29, yaw: 1.5 },
    street: { x: -20, z: 77, yaw: 0.2 },
    open: { x: -180, z: 38.5, yaw: 1.55 },
    hill: { x: -150, z: 261, yaw: 2.6 },
  },
  height: heightAt,
  deep: () => false,
  rough: (x, z) => land().rough[at(x, z)]!,
  wet: () => false,
  covered: (x, y, z) => GATES.some((g) => {
    const dx = x - g.x;
    const dz = z - g.z;
    return y < heightAt(g.x, g.z) + ARCH && Math.abs(dx * Math.cos(g.yaw) - dz * Math.sin(g.yaw)) < g.half && Math.abs(dx * Math.sin(g.yaw) + dz * Math.cos(g.yaw)) < g.deep;
  }),
  build: (w) => new TownLayout(w, hashInt(w.seed, 1274)).run(),
};

/** The same town in the evening after rain, with its lamps lit. */
export const ROTHENBURG_DUSK: Plan = {
  ...ROTHENBURG,
  id: MapId.RothenburgDusk,
  key: 'dusk',
  name: 'Rothenburg at dusk',
  sky: 'dusk',
  story: 'Rothenburg ob der Tauber, 1945. The rain has stopped and the lamps are lit. Five command tanks hold the old town behind its wall. Hunt them down.',
  views: { ...ROTHENBURG.views, menu: { x: 30.6, z: 297, yaw: Math.PI } },
};
