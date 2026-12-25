// One hundred mazes, each worked out from its id alone. Id 1 is the smallest with 800 m along each side and id 100
// the largest with 1,400 m. Players know them by number, from the easiest to the hardest. The walls are always the
// same for an id. The seed of the match only decides what stands about between them.

import { MapId } from './config.ts';
import { Layout } from './layout.ts';
import { clamp, hashInt, Rng } from './math.ts';
import { CityTree, type P, type PlaceData, type PlacePlan, placePlan } from './place.ts';
import { climate } from './sky.ts';
import { Kind, type Solid, type Spot } from './things.ts';
import type { World } from './world.ts';

export const MAZES = 100;
const SMALL = 800;
const BIG = 1400;
/** Height of the walls. The wide chase view must not look over them. */
export const WALL = 11;
/** Half their thickness. */
export const THICK = 1.5;
/** How close to the middle of the exit counts as out. */
export const EXIT = 13;

export interface Maze {
  /** Place among all mazes by difficulty, from 1. */
  readonly no: number;
  /** What it is made from. Best times are kept under it, so that they last when the order changes. */
  readonly id: number;
  /** Metres along each side, and of one cell. */
  readonly size: number;
  readonly cell: number;
  /** Cells along each side. */
  readonly n: number;
  /** 1 where a wall stands on the east or the south side of a cell. */
  readonly east: Uint8Array;
  readonly south: Uint8Array;
  readonly start: number;
  readonly exit: number;
  /** Cells on the shortest way from the start to the exit, with both. */
  readonly way: readonly number[];
  /** What the walls and the ground are made of. */
  readonly look: MazeLook;
}

export interface MazeLook {
  readonly wall: string;
  readonly cap: string;
  /** Color of the walls from far away. */
  readonly tone: number;
  readonly ground: 'grass' | 'paved' | 'sand';
}

const LOOKS: readonly MazeLook[] = [
  { wall: 'wall-concrete-board', cap: 'roof-gravel', tone: 0x8f8d88, ground: 'grass' },
  { wall: 'wall-brick-old', cap: 'roof-slate', tone: 0x7d4a3a, ground: 'grass' },
  { wall: 'wall-sandstone', cap: 'roof-white', tone: 0xa9805c, ground: 'sand' },
  { wall: 'wall-fieldstone', cap: 'roof-slate', tone: 0x857d70, ground: 'grass' },
  { wall: 'wall-metal-corten', cap: 'roof-rusty', tone: 0x8a4a2c, ground: 'paved' },
];

export const mazeNo = (v: unknown): number => clamp(Math.round(Number(v)) || 1, 1, MAZES);
/** Ids from the easiest maze to the hardest, as measured by tools/maze-order.ts. */
const ORDER: readonly number[] = [
  6, 10, 1, 25, 14, 20, 7, 13, 8, 45, 15, 22, 3, 31, 16, 49, 28, 24, 42, 18,
  9, 33, 29, 23, 44, 4, 2, 19, 5, 43, 32, 11, 62, 56, 51, 41, 37, 36, 35, 17,
  12, 66, 46, 27, 40, 55, 69, 52, 39, 68, 57, 21, 71, 97, 30, 26, 34, 78, 47, 59,
  60, 48, 38, 77, 53, 54, 82, 96, 65, 67, 61, 64, 80, 87, 100, 75, 86, 73, 79, 85,
  50, 99, 81, 74, 84, 76, 98, 91, 92, 94, 88, 58, 93, 70, 63, 72, 90, 83, 95, 89,
];
/** Longest time in seconds for three stars, in the same order and from the same tool, because making all mazes takes long. */
const THREE: readonly number[] = [
  210, 230, 190, 295, 245, 270, 220, 245, 225, 380, 255, 285, 205, 325, 260, 405, 320, 300, 380, 275,
  235, 345, 325, 300, 395, 220, 210, 285, 225, 395, 350, 255, 485, 455, 435, 395, 370, 370, 365, 285,
  265, 515, 425, 330, 395, 465, 535, 455, 395, 535, 480, 315, 555, 670, 360, 340, 375, 580, 445, 505,
  510, 450, 405, 600, 480, 485, 625, 695, 545, 555, 530, 545, 620, 655, 725, 605, 660, 600, 625, 660,
  485, 735, 645, 610, 655, 625, 740, 705, 710, 715, 695, 535, 720, 600, 570, 615, 710, 680, 745, 715,
];
export const mazeId = (no: number): number => ORDER[no - 1]!;
const sizeOf = (id: number): number => Math.round((SMALL + ((BIG - SMALL) * (id - 1)) / (MAZES - 1)) / 10) * 10;
export const mazeSize = (no: number): number => sizeOf(mazeId(no));

/** The four neighbours of a cell: step, and whether the wall between belongs to this cell or to the other. */
function* doors(n: number, c: number): Generator<readonly [next: number, side: 'east' | 'south', owner: number]> {
  const [i, j] = [c % n, (c / n) | 0];
  if (i < n - 1) yield [c + 1, 'east', c];
  if (i > 0) yield [c - 1, 'east', c - 1];
  if (j < n - 1) yield [c + n, 'south', c];
  if (j > 0) yield [c - n, 'south', c - n];
}

/** Neighbours that can be reached from a cell. */
export const ways = (m: Pick<Maze, 'n' | 'east' | 'south'>, c: number): number[] => [...doors(m.n, c)].filter(([, side, owner]) => !m[side][owner]).map(([d]) => d);

/** Steps from a cell to every other. */
export function steps(m: Pick<Maze, 'n' | 'east' | 'south'>, from: number): Int32Array {
  const far = new Int32Array(m.n * m.n).fill(-1);
  const queue = [from];
  far[from] = 0;
  for (let q = 0; q < queue.length; q++) {
    const c = queue[q]!;
    for (const [d, side, owner] of doors(m.n, c)) {
      if (far[d]! >= 0 || m[side][owner]) continue;
      far[d] = far[c]! + 1;
      queue.push(d);
    }
  }
  return far;
}

function carve(n: number, r: Rng): Pick<Maze, 'n' | 'east' | 'south'> {
  const m = { n, east: new Uint8Array(n * n).fill(1), south: new Uint8Array(n * n).fill(1) };
  const seen = new Uint8Array(n * n);
  const open = [r.int(n * n)];
  seen[open[0]!] = 1;
  // Mostly on from the last cell, which makes long bends. Sometimes from an older one, which makes forks.
  while (open.length) {
    const at = r.chance(0.72) ? open.length - 1 : r.int(open.length);
    const c = open[at]!;
    const free = [...doors(n, c)].filter(([d]) => !seen[d]);
    if (!free.length) {
      open.splice(at, 1);
      continue;
    }
    const [d, side, owner] = r.pick(free);
    m[side][owner] = 0;
    seen[d] = 1;
    open.push(d);
  }
  // Some dead ends get a second way out, so that a chase does not always end at a wall.
  for (let c = 0; c < n * n; c++) {
    const shut = [...doors(n, c)].filter(([, side, owner]) => m[side][owner]);
    if (shut.length < [...doors(n, c)].length - 1 || !r.chance(0.4)) continue;
    const [, side, owner] = r.pick(shut);
    m[side][owner] = 0;
  }
  return m;
}

const kept = new Map<number, Maze>();

export const maze = (no: number): Maze => byId(mazeId(no));

export function byId(id: number): Maze {
  const old = kept.get(id);
  if (old) return old;
  const size = sizeOf(id);
  const rng = new Rng(hashInt(id, 40507));
  const n = Math.round(size / rng.range(30, 36));
  // Of several mazes, the one whose way out is closest to a good length: about two minutes at the start and seven at the end.
  const goal = (1500 + (3300 * (id - 1)) / (MAZES - 1)) / (size / n);
  let best: Maze | null = null;
  let off = Infinity;
  for (let k = 0; k < 14; k++) {
    const m = carve(n, rng);
    const start = [0, n - 1, n * (n - 1), n * n - 1][rng.int(4)]!;
    const far = steps(m, start);
    // The exit lies at the rim, on one of the two sides away from the start.
    const rim: number[] = [];
    for (let i = 0; i < n; i++) rim.push(start < n ? n * (n - 1) + i : i, start % n ? i * n : i * n + n - 1);
    const exit = rim.reduce((a, b) => (Math.abs(far[b]! - goal) < Math.abs(far[a]! - goal) ? b : a));
    const miss = Math.abs(far[exit]! - goal);
    if (miss >= off) continue;
    off = miss;
    const way = [exit];
    while (way[0] !== start) {
      const c = way[0]!;
      way.unshift([...doors(n, c)].find(([d, side, owner]) => !m[side][owner] && far[d] === far[c]! - 1)![0]);
    }
    best = { ...m, no: ORDER.indexOf(id) + 1, id, size, cell: size / n, start, exit, way, look: LOOKS[(id - 1) % LOOKS.length]! };
  }
  kept.set(id, best!);
  return best!;
}

/** Longest times in seconds for three stars and for two. */
export const starTimes = (no: number): readonly [three: number, two: number] => [THREE[no - 1]!, THREE[no - 1]! * 2];

/** Stars for a time, from one to three, or 0 for a maze that is not finished. */
export function stars(no: number, time: number | undefined): number {
  if (time === undefined) return 0;
  const [three, two] = starTimes(no);
  return time <= three ? 3 : time <= two ? 2 : 1;
}

/** Middle of a cell. */
export const middle = (m: Maze, c: number): P => [((c % m.n) + 0.5) * m.cell - m.size / 2, (((c / m.n) | 0) + 0.5) * m.cell - m.size / 2];

/** Cells with only one way in. */
export const deadEnds = (m: Maze): number[] =>
  Array.from({ length: m.n * m.n }, (_, c) => c).filter((c) => ways(m, c).length === 1);

/** Walls as boxes along the axes, each up to four cells long. */
export function walls(m: Maze): { x: number; z: number; hx: number; hz: number }[] {
  const { n, cell, size, east, south } = m;
  const half = size / 2;
  const out: { x: number; z: number; hx: number; hz: number }[] = [];
  /** Runs along one line of the grid. */
  const line = (at: number, wall: (i: number) => boolean, put: (mid: number, reach: number, at: number) => void): void => {
    for (let i = 0; i < n; i++) {
      if (!wall(i)) continue;
      const from = i;
      while (i + 1 < n && i - from < 3 && wall(i + 1)) i++;
      put(((from + i + 1) / 2) * cell - half, ((i + 1 - from) / 2) * cell + THICK, at);
    }
  };
  const across = (mid: number, reach: number, z: number): unknown => out.push({ x: mid, z, hx: reach, hz: THICK });
  const down = (mid: number, reach: number, x: number): unknown => out.push({ x, z: mid, hx: THICK, hz: reach });
  for (const s of [-1, 1]) {
    line(s * half, () => true, across);
    line(s * half, () => true, down);
  }
  for (let k = 0; k < n - 1; k++) {
    const at = (k + 1) * cell - half;
    line(at, (i) => south[k * n + i] === 1, across);
    line(at, (i) => east[i * n + k] === 1, down);
  }
  return out;
}

/**
 * What can be seen from a point between the walls, up to `reach` metres, as the corners of a shape. It goes a little
 * into the walls, so that they are part of it.
 */
export function sight(m: Maze, x: number, z: number, reach: number, rays = 240): P[] {
  const { n, cell, size, east, south } = m;
  const half = size / 2;
  const [u, v] = [(x + half) / cell, (z + half) / cell];
  const out: P[] = [];
  for (let k = 0; k < rays; k++) {
    // Never exactly along a wall.
    const a = ((k + 0.37) / rays) * Math.PI * 2;
    const [dx, dz] = [Math.sin(a), Math.cos(a)];
    let i = clamp(Math.floor(u), 0, n - 1);
    let j = clamp(Math.floor(v), 0, n - 1);
    let tx = ((dx > 0 ? i + 1 - u : u - i) / Math.abs(dx)) * cell;
    let tz = ((dz > 0 ? j + 1 - v : v - j) / Math.abs(dz)) * cell;
    let far = reach;
    for (;;) {
      const t = Math.min(tx, tz);
      if (t >= reach) break;
      let shut: boolean;
      if (tx < tz) {
        const o = dx > 0 ? i : i - 1;
        shut = o < 0 || o >= n - 1 || east[j * n + o] === 1;
        i += dx > 0 ? 1 : -1;
        tx += cell / Math.abs(dx);
      } else {
        const o = dz > 0 ? j : j - 1;
        shut = o < 0 || o >= n - 1 || south[o * n + i] === 1;
        j += dz > 0 ? 1 : -1;
        tz += cell / Math.abs(dz);
      }
      if (!shut) continue;
      far = t + THICK * 1.3;
      break;
    }
    out.push([x + dx * far, z + dz * far]);
  }
  return out;
}

class MazeLayout extends Layout {
  private readonly m: Maze;

  constructor(w: World, m: Maze) {
    super(w, hashInt(w.seed, 5081 + m.id));
    this.m = m;
  }

  run(): void {
    const { m, w, rng: r } = this;
    const { half } = w;
    // The outer walls stand a little inside the limit of the map.
    for (const s of walls(m)) this.add(Kind.Mass, clamp(s.x, THICK - half, half - THICK), clamp(s.z, THICK - half, half - THICK), Math.min(s.hx, half), Math.min(s.hz, half), WALL + 1, { y0: -1 });
    for (const s of [-1, 1]) {
      this.add(Kind.Edge, 0, s * (half + 5), half + 10, 5, 24, { y0: -6 });
      this.add(Kind.Edge, s * (half + 5), 0, 5, half + 10, 24, { y0: -6 });
    }
    const start = middle(m, m.start);
    const exit = middle(m, m.exit);
    const yaw = this.toward(m.way[0]!, m.way[1]!);
    w.exit = { x: exit[0], z: exit[1], yaw: this.toward(m.way.at(-2)!, m.exit) };
    const [sin, cos] = [Math.round(Math.sin(yaw)), Math.round(Math.cos(yaw))];
    for (const [a, c] of [[0, 0], [7, -4], [-7, -4], [0, -9]] as const) {
      const p: Spot = { x: start[0] + a * cos + c * sin, z: start[1] - a * sin + c * cos, yaw };
      w.spawns[0].push(p);
      w.spawns[1].push(p);
    }
    // Ammunition and repairs reward a look into dead ends.
    const ends = r.shuffle(deadEnds(m).filter((c) => c !== m.start && c !== m.exit)).slice(0, Math.round(m.size / 90));
    ends.forEach((c, i) => {
      const [x, z] = middle(m, c);
      w.supplies.push({ x, z, type: (i % 2) as 0 | 1 });
    });
    this.things(new Set([m.start, m.exit, ...ends]));
    this.clearSpots();
  }

  private toward(a: number, b: number): number {
    const d = b - a;
    return d === 1 ? Math.PI / 2 : d === -1 ? -Math.PI / 2 : d > 0 ? 0 : Math.PI;
  }

  /** Things beside the walls that make one corner look unlike the next. */
  private things(keep: ReadonlySet<number>): void {
    const { m, w, rng: r } = this;
    const sand = m.look.ground === 'sand';
    for (let c = 0; c < m.n * m.n; c++) {
      if (keep.has(c) || r.chance(0.5)) continue;
      const [x, z] = middle(m, c);
      const side = (): number => (r.chance(0.5) ? 1 : -1) * (m.cell / 2 - THICK - r.range(2.4, 5));
      const put = (kind: Kind, hx: number, hz: number, h: number): Solid => {
        return this.add(kind, Math.round((x + side()) * 8) / 8, Math.round((z + side()) * 8) / 8, hx, hz, h, { yaw: Math.round(r.range(0, 6.2) * 64) / 64 });
      };
      const roll = r.next();
      if (roll < 0.3) {
        const tree = put(Kind.Tree, 0.3, 0.3, r.range(6, 9));
        tree.variant = (tree.variant & 4095) | ((sand ? CityTree.Palm : CityTree.Oak) << 12);
      }
      else if (roll < 0.42) put(Kind.Container, 1.22, 3.03, 2.6);
      else if (roll < 0.54) put(Kind.Car, 0.92, 2.25, 1.45);
      else if (roll < 0.62) put(Kind.Humvee, 1.08, 2.29, 1.85);
      else if (roll < 0.74) for (let k = 0; k < 2; k++) put(Kind.Barrier, 1.6, 0.4, 0.95);
      else if (roll >= 0.9) {
        const [px, pz] = [x + side(), z + side()];
        w.fires.push({ x: px, z: pz, size: r.range(0.8, sand ? 1.6 : 1.3) });
      }
    }
  }
}

export interface MazePlan extends PlacePlan {
  readonly maze: Maze;
}
export const isMaze = (p: object): p is MazePlan => 'maze' in p;

/** Turns a maze into a map. */
export function mazePlan(no: number): MazePlan {
  const m = maze(no);
  const half = m.size / 2;
  const [x, z] = middle(m, m.start);
  const [ax, az] = middle(m, m.way[1]!);
  const yaw = Math.atan2(ax - x, az - z);
  const [hx, hz] = middle(m, m.way[m.way.length >> 1]!);
  const all = [-half, -half, half, -half, half, half, -half, half].map((v) => v * 10);
  const spot: Spot = { x, z, yaw };
  const data: PlaceData = {
    key: `maze ${m.look.wall}`, name: 'Maze', place: `Maze ${no}`, region: 'europe', source: { text: '', url: '' },
    story: `Maze ${no}, ${m.size.toLocaleString('en-US')} m on each side. You see the whole map for five seconds. Then find the way out.`,
    half, margin: 60, land: { step: half + 100, n: 3, heights: [0, 0, 0, 0, 0, 0, 0, 0, 0] }, water: -5000,
    houses: [], streets: [], bridges: [], waters: [], rails: [], parking: [], lawns: [], crossings: [], tracks: [], signals: [], trees: [],
    // Open country lies around it, and not a city.
    banks: [], plazas: m.look.ground === 'paved' ? [all] : [], ...(m.look.ground === 'sand' && { dry: true as const }),
    fight: [30, 130], palms: m.look.ground === 'sand', snow: m.look.ground !== 'sand', names: [], spawns: [], pairs: [], between: [], supplies: [],
    views: { menu: spot, street: { x: hx, z: hz, yaw }, open: spot, hill: { x: hx, z: hz, yaw } },
  };
  const { source: _, ...plan } = placePlan(MapId.Maze, data);
  return {
    ...plan, key: 'maze', maze: m,
    ...(data.dry && { dry: true, weathers: climate({ dust: true }) }),
    build: (w) => new MazeLayout(w, m).run(),
  };
}
