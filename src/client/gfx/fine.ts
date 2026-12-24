// Houses and towers that are drawn after real ones, stone by stone: the Plönlein in Rothenburg.
// The village's houses take their windows from the wall shader. Here every window, beam and
// corner stone has its own place, and the walls are painted.

import { Rng } from '../../shared/math.ts';
import { ARCH, type Gate } from '../../shared/rothenburg.ts';
import type { Building, World } from '../../shared/world.ts';
import type { FaceBins } from './facade.ts';
import { corners, Mason, roof, type V3, wallFrame } from './houses.ts';
import { Wall } from './timber.ts';

type Face = ReturnType<typeof wallFrame>;
/** Colours of painted walls, in the order of the list in timber.ts. */
export const Hue = { Ochre: 0, Cream: 1, Sky: 2, Mist: 3, Peach: 4, White: 5, Orange: 6, Sage: 7, Sand: 8, Rose: 9 } as const;
type Hue = (typeof Hue)[keyof typeof Hue];

interface Opening {
  /** Middle, as a part of the width from the left. */
  at: number;
  what: 'window' | 'door' | 'arch' | 'shop';
  /** Half its width. */
  wide?: number;
  tall?: number;
  lit?: boolean;
}

interface Recipe {
  hue: Hue;
  slate?: boolean;
  frame: 'stone' | 'white' | 'wood';
  ground: readonly Opening[];
  /** Windows on each floor above, and in each row of the gable. */
  upper: number;
  gable: readonly number[];
  /** Which windows of the upper floors are lit, counted from the lower left. */
  lit?: readonly number[];
  shutters?: boolean;
  quoins?: boolean;
  /** Dark beams on the gable only, or on the whole upper part. */
  beams?: 'gable' | 'upper';
  lantern?: number;
  sign?: number;
  awning?: number;
  barrel?: number;
}

const w = (at: number, lit = false): Opening => ({ at, what: 'window', lit });
const door = (at: number, lit = false): Opening => ({ at, what: 'door', lit });

/** By the number of the house. 1 is the yellow one in the fork, which has a plan of its own. */
const RECIPES: Record<number, Recipe> = {
  2: { hue: Hue.Sand, frame: 'white', ground: [w(0.2), door(0.5), w(0.8, true)], upper: 3, gable: [2, 1], beams: 'gable' },
  3: { hue: Hue.Cream, frame: 'stone', ground: [{ at: 0.17, what: 'window' }, { at: 0.5, what: 'arch', wide: 1.45, tall: 4.1 }, { at: 0.83, what: 'arch', wide: 1.45, tall: 4.1 }], upper: 5, gable: [4, 3, 1] },
  4: { hue: Hue.Sand, frame: 'stone', ground: [door(0.3), w(0.72, true)], upper: 2, gable: [1], sign: 0.8 },
  5: { hue: Hue.Sky, frame: 'white', ground: [w(0.14), door(0.36), { at: 0.62, what: 'arch', wide: 1.2, tall: 3.1 }, w(0.86, true)], upper: 5, gable: [4, 3, 1], quoins: true, sign: 0.92, barrel: 0.98 },
  6: { hue: Hue.Mist, frame: 'white', ground: [w(0.16, true), w(0.4, true), door(0.64), w(0.86, true)], upper: 4, gable: [3, 2], quoins: true, lit: [1] },
  7: { hue: Hue.Peach, frame: 'white', ground: [w(0.14), w(0.38, true), door(0.6), w(0.84)], upper: 4, gable: [3, 1], lit: [2, 5] },
  8: { hue: Hue.Ochre, frame: 'white', ground: [door(0.3), w(0.72)], upper: 2, gable: [1], lit: [0] },
  9: { hue: Hue.Orange, frame: 'stone', ground: [{ at: 0.28, what: 'shop', wide: 1.3, lit: true }, door(0.58), w(0.84, true)], upper: 3, gable: [2, 1], awning: 0.28, lit: [1] },
  10: { hue: Hue.Cream, frame: 'stone', ground: [w(0.2), w(0.52, true), door(0.84)], upper: 3, gable: [2], lantern: 0.96, lit: [2] },
  11: { hue: Hue.Sage, frame: 'white', ground: [{ at: 0.3, what: 'shop', wide: 1.1 }, door(0.75, true)], upper: 3, gable: [2, 1], beams: 'upper', slate: true },
  12: { hue: Hue.White, frame: 'wood', ground: [w(0.2), door(0.5), w(0.8, true)], upper: 3, gable: [2, 1], beams: 'gable', slate: true },
  13: { hue: Hue.Sand, frame: 'white', ground: [w(0.2, true), door(0.52), w(0.82)], upper: 3, gable: [2], shutters: true },
  14: { hue: Hue.Rose, frame: 'white', ground: [door(0.24), w(0.55), w(0.84, true)], upper: 3, gable: [2], beams: 'gable' },
  15: { hue: Hue.Cream, frame: 'white', ground: [w(0.18), door(0.5), w(0.82)], upper: 3, gable: [2, 1], shutters: true, lit: [0] },
  16: { hue: Hue.Mist, frame: 'white', ground: [w(0.2, true), door(0.52), w(0.82)], upper: 3, gable: [2, 1] },
  17: { hue: Hue.Peach, frame: 'white', ground: [w(0.14), w(0.38), door(0.62), w(0.86, true)], upper: 4, gable: [3, 2], beams: 'gable' },
};

/** What the house asks for besides its own shape. */
export interface Extras {
  /** Places where a lamp shines. */
  lamps: { at: V3; power: number; range: number; halo: number }[];
  signs: { at: V3; yaw: number }[];
}

/** How far the upper floor of the yellow house stands out. */
const JUT = 0.42;

const seedOf = (n: number): number => n / 64;

/** Tools that draw on the walls of one building. */
class Craft {
  /** Large faces, and small ones that are only drawn from nearby. */
  readonly big: Mason;
  readonly small: Mason;
  readonly id: number;

  constructor(walls: FaceBins, trim: FaceBins, at: { x: number; y: number; z: number; sin: number; cos: number }, hue: number, id: number) {
    this.big = new Mason(walls, at, seedOf(hue), new Rng(hue + 11));
    this.small = new Mason(trim, at, seedOf(hue), new Rng(hue + 12));
    this.id = id;
  }

  /** Raised rectangle on a wall. */
  slab(m: Mason, f: Face, u0: number, u1: number, y0: number, y1: number, out0: number, out1: number, kind: number): void {
    m.block(this.id, corners(f, u0, u1, out1, y0, y1), corners(f, u0, u1, out0, y0, y1), [kind, -1, kind]);
  }

  /** Beam between two points of a wall. */
  beam(f: Face, u0: number, y0: number, u1: number, y1: number, wide = 0.17, out = 0.05): void {
    const len = Math.hypot(u1 - u0, y1 - y0);
    if (len < 0.05) return;
    const [du, dy] = [((y1 - y0) / len) * (wide / 2), (-(u1 - u0) / len) * (wide / 2)];
    // The corners run round against the clock, whichever way the beam goes.
    const ring: [number, number][] = [[u0 + du, y0 + dy], [u1 + du, y1 + dy], [u1 - du, y1 - dy], [u0 - du, y0 - dy]];
    const o = ring.map(([u, y]) => f.at(u, out, y)) as unknown as [V3, V3, V3, V3];
    const i = ring.map(([u, y]) => f.at(u, 0, y)) as unknown as [V3, V3, V3, V3];
    this.big.block(this.id, o, i, [Wall.Beam, -1, Wall.Beam]);
  }

  cross(f: Face, u0: number, u1: number, y0: number, y1: number): void {
    this.beam(f, u0, y0, u1, y1, 0.13, 0.04);
    this.beam(f, u0, y1, u1, y0, 0.13, 0.045);
  }

  window(f: Face, u: number, y: number, hw: number, hh: number, frame: Recipe['frame'], lit: boolean, shutters = false): void {
    const { small } = this;
    const edge = frame === 'stone' ? 0.17 : 0.08;
    const kind = frame === 'stone' ? Wall.Ashlar : frame === 'white' ? Wall.White : Wall.Beam;
    const out = frame === 'stone' ? 0.07 : 0.09;
    this.big.card(this.id, f.at(u, 0.03, y), f.right, hw, hh, lit ? Wall.Glow : Wall.Glass);
    this.slab(small, f, u - hw - edge, u - hw, y - hh, y + hh, 0, out, kind);
    this.slab(small, f, u + hw, u + hw + edge, y - hh, y + hh, 0, out, kind);
    this.slab(small, f, u - hw - edge, u + hw + edge, y + hh, y + hh + edge, 0, out, kind);
    this.slab(small, f, u - hw - edge - 0.05, u + hw + edge + 0.05, y - hh - 0.13, y - hh, 0, out + 0.08, frame === 'stone' ? Wall.Ashlar : Wall.White);
    if (shutters) for (const s of [-1, 1]) {
      const a = u + s * (hw + edge + 0.01);
      const b = a + s * hw * 0.95;
      this.slab(small, f, Math.min(a, b), Math.max(a, b), y - hh, y + hh, 0.02, 0.07, Wall.Shutter);
    }
  }

  door(f: Face, u: number, frame: Recipe['frame'], lit: boolean): void {
    const { small } = this;
    const kind = frame === 'stone' ? Wall.Ashlar : Wall.Beam;
    this.slab(small, f, u - 0.76, u - 0.56, -0.3, 2.35, 0, 0.1, kind);
    this.slab(small, f, u + 0.56, u + 0.76, -0.3, 2.35, 0, 0.1, kind);
    this.slab(small, f, u - 0.76, u + 0.76, 2.35, 2.57, 0, 0.1, kind);
    this.slab(small, f, u - 0.56, u + 0.56, 0.1, 1.95, 0, 0.04, Wall.Door);
    small.card(this.id, f.at(u, 0.05, 2.15), f.right, 0.54, 0.18, lit ? Wall.Glow : Wall.Glass);
    this.slab(small, f, u - 0.9, u + 0.9, -0.8, 0.1, 0, 0.6, Wall.Ashlar);
  }

  /** Large round arch with a ring of cut stones, and a gate or a lit hall in it. */
  arch(f: Face, u: number, hw: number, tall: number, lit: boolean): void {
    const n = 12;
    const spring = tall - hw;
    const at = (r: number, i: number): [number, number] => [u - r * Math.cos((i / n) * Math.PI), spring + r * Math.sin((i / n) * Math.PI)];
    const ring = 0.52;
    for (let i = 0; i < n; i++) {
      const pts = [at(hw, i), at(hw, i + 1), at(hw + ring, i + 1), at(hw + ring, i)];
      // From the inside to the outside runs with the clock, so the order is turned round.
      const order = [pts[0]!, pts[1]!, pts[2]!, pts[3]!];
      const o = order.map(([a, y]) => f.at(a, 0.14, y)) as unknown as [V3, V3, V3, V3];
      const k = order.map(([a, y]) => f.at(a, 0, y)) as unknown as [V3, V3, V3, V3];
      this.big.block(this.id, o, k, [Wall.Ashlar, -1, Wall.Ashlar]);
      // The gate itself, in slices.
      const [a0, y0] = at(hw, i);
      const [a1, y1] = at(hw, i + 1);
      this.big.block(this.id, [f.at(a0, 0.025, spring - 0.01), f.at(a1, 0.025, spring - 0.01), f.at(a1, 0.025, y1), f.at(a0, 0.025, y0)], [f.at(a0, 0, spring), f.at(a1, 0, spring), f.at(a1, 0, y1), f.at(a0, 0, y0)], [Wall.Panel, -1, -1]);
    }
    for (const s of [-1, 1]) {
      const [a, b] = [u + s * hw, u + s * (hw + ring)];
      this.slab(this.big, f, Math.min(a, b), Math.max(a, b), -1, spring, 0, 0.14, Wall.Ashlar);
      // A wider foot and a ledge where the arch begins.
      this.slab(this.big, f, Math.min(a, b) - 0.05, Math.max(a, b) + 0.05, -1, 0.7, 0, 0.24, Wall.Ashlar);
      this.slab(this.small, f, Math.min(a, b) - 0.06, Math.max(a, b) + 0.06, spring - 0.12, spring + 0.1, 0, 0.21, Wall.Ashlar);
    }
    this.slab(this.big, f, u - hw, u + hw, -0.6, spring, 0, 0.025, Wall.Panel);
    // Two leaves with small windows, and a band across.
    this.slab(this.small, f, u - 0.04, u + 0.04, 0, tall - 0.05, 0.02, 0.07, Wall.White);
    this.slab(this.small, f, u - hw, u + hw, spring - 0.05, spring + 0.07, 0.02, 0.08, Wall.White);
    for (const s of [-1, 1]) for (let j = 0; j < 2; j++) this.big.card(this.id, f.at(u + s * hw * 0.5, 0.06, spring * (0.45 + j * 0.34)), f.right, hw * 0.36, spring * 0.14, lit ? Wall.Glow : Wall.Glass);
  }

  /** Alternating long and short stones at the corners of a wall. */
  quoins(f: Face, top: number, big = false): void {
    const step = big ? 0.62 : 0.45;
    for (let j = 0; j * step < top - 0.1; j++) {
      const long = (j % 2 ? 0.42 : 0.72) * (big ? 1.5 : 1);
      const [y0, y1] = [j * step + 0.01, Math.min(top, (j + 1) * step - 0.01)];
      this.slab(this.small, f, -0.05, long, y0, y1, 0, 0.05, Wall.Ashlar);
      this.slab(this.small, f, f.width - long, f.width + 0.05, y0, y1, 0, 0.05, Wall.Ashlar);
    }
  }

  /** Round body from radii and heights, for turrets, barrels and balls. */
  lathe(cx: number, cz: number, profile: readonly (readonly [number, number])[], sides: number, kind: number, m = this.big): void {
    for (let j = 1; j < profile.length; j++) {
      const [[r0, y0], [r1, y1]] = [profile[j - 1]!, profile[j]!];
      for (let i = 0; i < sides; i++) {
        const p = (k: number, r: number, y: number): V3 => {
          const a = ((k + 0.5) / sides) * Math.PI * 2;
          return [cx + Math.sin(a) * r, y, cz + Math.cos(a) * r];
        };
        const [a, b] = [i, i + 1];
        const o = [p(a, r0, y0), p(b, r0, y0), p(b, r1, y1), p(a, r1, y1)] as const;
        const wide = (r0 * Math.PI * 2) / sides;
        m.block(this.id, o, [[cx, y0, cz], [cx, y0, cz], [cx, y1, cz], [cx, y1, cz]], [kind, -1, -1], [i * wide, y0, (i + 1) * wide, y0, (i + 1) * wide, y1, i * wide, y1]);
      }
    }
  }
}

/** Painted walls with a foot of stone. Pieces stay small, so that they fly apart when the house falls. */
function shell(c: Craft, b: Building, blind: readonly boolean[]): Face[] {
  return [0, 1, 2, 3].map((side) => {
    const f = wallFrame(b.hx, b.hz, side);
    const cols = Math.max(1, Math.round(f.width / (blind[side] ? 6 : 3)));
    const rows = blind[side] ? 1 : 2;
    for (let i = 0; i < cols; i++) {
      const [u0, u1] = [(f.width * i) / cols, (f.width * (i + 1)) / cols];
      for (let j = 0; j < rows; j++) {
        const [y0, y1] = [j ? (b.eaves * j) / rows : -0.2, (b.eaves * (j + 1)) / rows];
        c.big.block(c.id, corners(f, u0, u1, 0, y0, y1), corners(f, u0, u1, -0.5, y0, y1), [Wall.Paint, -1, -1], [u0, y0, u1, y0, u1, y1, u0, y1]);
      }
      if (!blind[side]) c.slab(c.big, f, u0 - (i ? 0 : 0.07), u1 + (i < cols - 1 ? 0 : 0.07), -3, 0.55, -0.3, 0.07, Wall.Ashlar);
    }
    return f;
  });
}

/** Width of the gable to each side of its middle, at a height above the eaves. */
const reach = (b: Building, y: number): number => b.hx * (1 - (y - b.eaves) / (b.h - b.eaves));

export function buildFine(walls: FaceBins, trim: FaceBins, world: World, b: Building, blind: readonly boolean[]): Extras {
  const id = world.solids.length + b.id;
  const out: Extras = { lamps: [], signs: [] };
  if (b.look === 1) return yellow(walls, trim, world, b, id, out);
  const recipe = RECIPES[b.look!]!;
  const c = new Craft(walls, trim, b, recipe.hue, id);
  const faces = shell(c, b, blind);
  roof(c.big, world, b, new Rng(b.look! * 77), 0, 0, Wall.Paint, id, recipe.slate ? Wall.Slate : Wall.Tiles);
  const floors = Math.max(1, Math.round(b.eaves / 3));
  const S = b.eaves / floors;
  const front = faces[0]!;
  const W = front.width;

  for (const o of recipe.ground) {
    const u = o.at * W;
    const lit = o.lit === true;
    if (o.what === 'door') c.door(front, u, recipe.frame, lit);
    else if (o.what === 'arch') c.arch(front, u, o.wide!, o.tall!, lit);
    else if (o.what === 'shop') {
      const n = 3;
      for (let i = 0; i < n; i++) c.window(front, u + ((i - 1) * o.wide! * 2) / n, 1.55, o.wide! / n - 0.05, 0.85, recipe.frame === 'stone' ? 'wood' : recipe.frame, lit);
    } else c.window(front, u, 1.62, Math.min(0.46, W * 0.07), 0.66, recipe.frame, lit, recipe.shutters);
    if (lit) out.lamps.push({ at: c.big.world(front.at(u, 0.8, 1.7)), power: o.what === 'shop' ? 26 : 8, range: o.what === 'shop' ? 16 : 9, halo: 0 });
  }
  const arches = recipe.ground.some((o) => o.what === 'arch' && o.tall! > S);
  let count = 0;
  for (let level = 1; level < floors; level++) {
    // Above tall arches the windows sit a little higher.
    const y = level * S + (arches && level === 1 ? 2.25 : 1.62);
    if (y + 0.8 > b.eaves) continue;
    for (let i = 0; i < recipe.upper; i++) {
      const lit = recipe.lit?.includes(count++) === true;
      c.window(front, (W * (i + 0.5)) / recipe.upper, y, Math.min(0.5, (W / recipe.upper) * 0.27), 0.7, recipe.frame, lit, recipe.shutters);
    }
    if (recipe.frame === 'stone') c.slab(c.small, front, 0, W, level * S - 0.08, level * S + 0.1, 0, 0.09, Wall.Ashlar);
  }
  // Rows of windows in the gable.
  const row = (b.h - b.eaves) / (recipe.gable.length + 0.9);
  recipe.gable.forEach((n, j) => {
    const y = b.eaves + row * (j + 0.5);
    const half = reach(b, y + 0.75);
    for (let i = 0; i < n; i++) c.window(front, W / 2 + (n === 1 ? 0 : (-0.72 + (1.44 * i) / (n - 1)) * half), y, 0.36, 0.52, recipe.frame, false);
  });
  if (recipe.beams) timbers(c, b, front, recipe, S);
  // The long sides are plain.
  for (const side of [1, 3]) {
    if (blind[side]) continue;
    const f = faces[side]!;
    const n = Math.max(1, Math.round(f.width / 2.6));
    for (let level = 0; level < floors; level++) for (let i = 0; i < n; i++) {
      if ((i * 7 + level * 3 + b.look!) % 5 === 0) continue;
      c.window(f, (f.width * (i + 0.5)) / n, level * S + 1.62, 0.4, 0.6, recipe.frame === 'stone' ? 'stone' : 'white', (i * 5 + level * 7 + b.look! * 3) % 11 === 0, recipe.shutters);
    }
  }
  if (recipe.quoins) for (const f of [faces[0]!, faces[1]!, faces[3]!]) c.quoins(f, b.eaves);
  // Drain pipe from the gutter to the street.
  c.small.box(id, b.hx - 0.02, b.hx + 0.09, -0.4, b.eaves - 0.1, b.hz + 0.02, b.hz + 0.13, Wall.Beam);

  if (recipe.lantern !== undefined) {
    // Iron arm with a lantern that lights the street.
    const u = recipe.lantern * W;
    c.slab(c.small, front, u - 0.025, u + 0.025, 3.72, 3.78, 0, 1.25, Wall.Beam);
    c.beam(front, u, 3.1, u, 3.75, 0.06, 0.06);
    const [x, , z] = front.at(u, 1.12, 0);
    c.lathe(x, z, [[0.07, 3.02], [0.2, 3.45]], 6, Wall.Glow, c.small);
    c.lathe(x, z, [[0.26, 3.45], [0.06, 3.66], [0.02, 3.76]], 6, Wall.Beam, c.small);
    out.lamps.push({ at: c.big.world([x, 3.3, z]), power: 75, range: 30, halo: 1 });
  }
  if (recipe.sign !== undefined) out.signs.push({ at: c.big.world(front.at(recipe.sign * W, 0.02, S + 0.45)), yaw: b.yaw });
  if (recipe.awning !== undefined) {
    const u = recipe.awning * W;
    const o = [front.at(u - 1.6, 1.3, 2.62), front.at(u + 1.6, 1.3, 2.62), front.at(u + 1.6, 0, 3.2), front.at(u - 1.6, 0, 3.2)] as const;
    const i = o.map((p) => [p[0], p[1] - 0.05, p[2]] as const) as unknown as [V3, V3, V3, V3];
    c.small.block(id, o, i, [Wall.White, Wall.White, Wall.White]);
  }
  if (recipe.barrel !== undefined) {
    const [x, , z] = front.at(recipe.barrel * W, 0.7, 0);
    c.lathe(x, z, [[0.33, -0.3], [0.42, 0.3], [0.42, 0.55], [0.34, 1], [0.02, 1]], 12, Wall.Plank, c.small);
    for (const y of [0.12, 0.72]) c.lathe(x, z, [[0.41, y], [0.44, y + 0.08]], 12, Wall.Beam, c.small);
  }
  return out;
}

/** Dark frame on the gable, and on the upper floor if the house has one. */
function timbers(c: Craft, b: Building, f: Face, recipe: Recipe, S: number): void {
  const mid = f.width / 2;
  const row = (b.h - b.eaves) / (recipe.gable.length + 0.9);
  const lines = [0, ...recipe.gable.map((_, j) => row * (j + 1))];
  for (const y of lines) {
    const half = reach(b, b.eaves + y);
    c.beam(f, mid - half, b.eaves + y, mid + half, b.eaves + y, 0.2);
  }
  recipe.gable.forEach((n, j) => {
    const [y0, y1] = [b.eaves + row * j, b.eaves + row * (j + 1)];
    const half = reach(b, y0);
    const posts = (n + 1) * 2 - 1;
    for (let i = 0; i <= posts; i++) {
      const u = -half + (half * 2 * i) / posts;
      if (Math.abs(u) > half - 0.2) continue;
      c.beam(f, mid + u, y0, mid + u, Math.min(y1, b.eaves + (b.h - b.eaves) * (1 - Math.abs(u) / b.hx)), 0.15);
    }
  });
  for (const s of [-1, 1]) c.beam(f, mid + s * b.hx, b.eaves, mid, b.h - 0.05, 0.2, 0.06);
  if (recipe.beams !== 'upper') return;
  const n = recipe.upper * 2;
  for (const y of [S, S + 0.8, S + 2.45]) c.beam(f, 0, y, f.width, y, 0.17);
  for (let i = 0; i <= n; i++) c.beam(f, (f.width * i) / n, S, (f.width * i) / n, b.eaves, 0.15);
  for (let i = 0; i < n; i += 2) c.cross(f, (f.width * i) / n, (f.width * (i + 1)) / n, S, S + 0.8);
}

/** The yellow house in the fork: narrow, steep, and full of crosses. */
function yellow(walls: FaceBins, trim: FaceBins, world: World, b: Building, id: number, out: Extras): Extras {
  const c = new Craft(walls, trim, b, Hue.Ochre, id);
  const under = shell(c, { ...b, eaves: 2.9 }, [false, false, false, false]);
  // The upper floor and the gable stand out over the street on all sides.
  const top: Building = { ...b, hx: b.hx + JUT, hz: b.hz + JUT };
  const faces = [0, 1, 2, 3].map((side) => {
    const f = wallFrame(top.hx, top.hz, side);
    const n = Math.round(f.width / 3);
    for (let i = 0; i < n; i++) {
      const [u0, u1] = [(f.width * i) / n, (f.width * (i + 1)) / n];
      c.big.block(id, corners(f, u0, u1, 0, 2.8, b.eaves), corners(f, u0, u1, -0.8, 2.8, b.eaves), [Wall.Paint, -1, Wall.Board], [u0, 2.8, u1, 2.8, u1, b.eaves, u0, b.eaves]);
    }
    return f;
  });
  roof(c.big, world, top, new Rng(4), 0, 0, Wall.Paint, id, Wall.Tiles);
  const { eaves, h } = b;
  const floor = 2.95;
  const sill = floor + 1.05;
  const head = floor + 2.75;
  for (const side of [0, 1, 2, 3]) {
    const f = faces[side]!;
    const n = Math.round(f.width / 1.1);
    const step = f.width / n;
    for (const y of [floor, floor + 0.24, sill, head, eaves - 0.08]) c.beam(f, 0, y, f.width, y, y === floor ? 0.2 : 0.15);
    for (let i = 0; i <= n; i++) {
      const u = Math.max(0.09, Math.min(f.width - 0.09, i * step));
      c.beam(f, u, floor, u, eaves, 0.17);
    }
    for (const u of [0.1, f.width - 0.1]) c.beam(f, u, floor - 0.1, u, eaves, 0.3, 0.08);
    for (let i = 0; i < n; i++) c.cross(f, i * step, (i + 1) * step, floor + 0.24, sill);
    // On the gable side there is glass from post to post.
    for (let i = 0; i < n; i++) {
      if (side === 0 ? i === 0 && n > 5 : (i * 3 + side) % 5 > 2) continue;
      c.window(f, (i + 0.5) * step, (sill + head) / 2, step * 0.36, (head - sill) / 2 - 0.13, 'white', side === 3 && i === 4);
    }
    // Ground floor: plain, with lit windows and shutters to the street.
    const g = under[side]!;
    if (side === 0) {
      for (const [at, lit] of [[0.42, true], [0.62, true], [0.84, false]] as const) c.window(g, g.width * at, 1.75, 0.38, 0.58, 'white', lit, at !== 0.62);
      c.door(g, 0.95, 'wood', true);
      out.lamps.push({ at: c.big.world(g.at(g.width * 0.5, 1, 1.9)), power: 12, range: 11, halo: 0 });
    } else for (let i = 1; i < n; i += 3) c.window(g, ((i + 0.5) * g.width) / n, 1.7, 0.4, 0.58, 'white', side === 3 && i === 4, true);
  }

  // The gable, in rows that get narrower.
  for (const side of [0, 2]) {
    const f = faces[side]!;
    const mid = f.width / 2;
    const to = (y: number): number => reach(top, y);
    const rows = [eaves + 0.12, eaves + 1.05, eaves + 2.45, eaves + 3.4, eaves + 4.8];
    rows.forEach((y) => c.beam(f, mid - to(y), y, mid + to(y), y, 0.17));
    const under = (u: number): number => eaves + (h - eaves) * (1 - Math.abs(u) / top.hx);
    // Crosses below, two windows between posts, crosses again, and a post up to the ridge.
    const bays = [[-2.2, -1.32], [-1.32, -0.44], [-0.44, 0.44], [0.44, 1.32], [1.32, 2.2]] as const;
    for (const [u0, u1] of bays) c.cross(f, mid + u0, mid + u1, rows[0]!, rows[1]!);
    for (const u of [-2.2, -1.32, -0.44, 0.44, 1.32, 2.2]) c.beam(f, mid + u, rows[0]!, mid + u, Math.min(under(u), rows[2]!), 0.16);
    for (const s of [-1, 1]) {
      c.window(f, mid + s * 0.88, (rows[1]! + rows[2]!) / 2, 0.32, 0.44, 'white', false);
      c.beam(f, mid + s * 1.32, rows[1]!, mid + s * 1.9, rows[1]! + 0.62, 0.13);
      c.cross(f, mid + Math.min(s * 0.1, s * 1.1), mid + Math.max(s * 0.1, s * 1.1), rows[2]!, rows[3]!);
      c.beam(f, mid + s * 1.1, rows[2]!, mid + s * 1.1, Math.min(under(1.1), rows[3]!), 0.14);
      c.beam(f, mid + s * (top.hx + 0.06), eaves - 0.05, mid, h - 0.02, 0.24, 0.07);
    }
    c.window(f, mid, (rows[3]! + rows[4]!) / 2, 0.22, 0.36, 'white', false);
    c.beam(f, mid, rows[4]!, mid, h - 0.2, 0.16);
  }

  // Dark wooden porch at the front left, and a lean-to with a slate roof at the front right.
  const z = b.hz;
  const s = c.small;
  for (let i = 0; i < 13; i++) s.box(id, -b.hx + 0.1 + i * 0.22, -b.hx + 0.27 + i * 0.22, -1.2, 1.12, z + 1.6, z + 1.66, Wall.Board);
  for (const y of [0.2, 0.95]) s.box(id, -b.hx, -b.hx + 3, y, y + 0.1, z + 1.66, z + 1.74, Wall.Beam);
  for (const x of [-b.hx, -b.hx + 1.5, -b.hx + 2.9]) s.box(id, x, x + 0.14, -1.2, 1.25, z + 1.58, z + 1.74, Wall.Beam);
  s.box(id, -b.hx, -b.hx + 0.08, -1.2, 1.12, z, z + 1.6, Wall.Board);
  c.big.box(id, 1.1, 2.9, -1.6, 0.95, z, z + 1.5, Wall.Plank);
  c.big.block(id, [[0.9, 0.85, z + 1.8], [3.1, 0.85, z + 1.8], [3.1, 1.6, z], [0.9, 1.6, z]], [[0.9, 0.75, z + 1.8], [3.1, 0.75, z + 1.8], [3.1, 1.5, z], [0.9, 1.5, z]], [Wall.Slate, Wall.Board, Wall.Beam], [0, 0, 2.2, 0, 2.2, 1.9, 0, 1.9]);
  return out;
}

/** The two gate towers of the Plönlein, in the frame of the gate. The passage below is built by the town. */
export function buildTower(walls: FaceBins, trim: FaceBins, id: number, g: Gate, y: number): Extras {
  const at = { x: g.x, y, z: g.z, sin: Math.sin(g.yaw), cos: Math.cos(g.yaw) };
  const siebers = g.look === 'siebers';
  const c = new Craft(walls, trim, at, siebers ? Hue.White : Hue.Cream, id);
  // The shafts are slimmer than the gates below them, which have to let a tank through.
  const [hw, hd] = siebers ? [3.55, 3.4] : [2.95, 2.8];
  const { eaves } = g;
  const foot = ARCH + 0.5;
  const faces = [0, 1, 2, 3].map((side) => wallFrame(hw, hd, side));
  for (const [side, f] of faces.entries()) {
    // Grey stone at the edges and plaster between them, which begin and end unevenly.
    const step = 0.66;
    const n = Math.round((eaves - foot) / step);
    const mid = f.width / 2;
    for (let j = 0; j < n; j++) {
      const [y0, y1] = [foot + ((eaves - foot) * j) / n, foot + ((eaves - foot) * (j + 1)) / n];
      const edge = siebers ? f.width * (j % 2 ? 0.17 : 0.215) : j % 2 ? 0.45 : 0.75;
      const bare = siebers && (j < 1 || j === n - 1);
      if (bare) c.big.block(id, corners(f, 0, f.width, 0, y0, y1), corners(f, 0, f.width, -0.5, y0, y1), [Wall.Ashlar, -1, -1], [0, y0, f.width, y0, f.width, y1, 0, y1]);
      else {
        for (const [a, b] of [[0, edge], [f.width - edge, f.width]] as const) c.big.block(id, corners(f, a, b, 0, y0, y1), corners(f, a, b, -0.5, y0, y1), [Wall.Ashlar, -1, -1], [a, y0, b, y0, b, y1, a, y1]);
        c.big.block(id, corners(f, edge, f.width - edge, -0.02, y0, y1), corners(f, edge, f.width - edge, -0.5, y0, y1), [Wall.Paint, -1, -1], [edge, y0, f.width - edge, y0, f.width - edge, y1, edge, y1]);
      }
    }
    // Ledges above the gate and under the roof.
    c.slab(c.big, f, -0.22, f.width + 0.22, eaves - 0.32, eaves, 0, 0.22, Wall.Ashlar);
    if (siebers) {
      c.window(f, mid, eaves - 1.75, 0.36, 0.5, 'stone', false);
      c.window(f, mid, foot + 1.75, 0.42, 0.55, 'white', side % 2 === 0);
      if (side % 2 === 0) {
        // Dark red dial in a pale square.
        const cy = foot + (eaves - foot) * 0.56;
        c.slab(c.big, f, mid - 1.35, mid + 1.35, cy - 1.35, cy + 1.35, -0.02, 0.03, Wall.White);
        c.big.card(id, f.at(mid, 0.07, cy), f.right, 1.22, 1.22, Wall.Dial);
      }
    } else {
      for (const j of [0, 1, 2]) c.window(f, mid + (j % 2 ? -0.9 : 0.8), foot + 1.5 + j * 2.35, 0.33, 0.5, 'stone', side === 2 && j === 1);
    }
  }

  // The shoulders of the gate, under a skirt of tiles.
  for (const side of [0, 1, 2, 3]) {
    const [lo, hi] = [wallFrame(g.half + 0.2, g.deep + 0.2, side), wallFrame(hw, hd, side)];
    c.big.block(id, [lo.at(0, 0, foot - 0.05), lo.at(lo.width, 0, foot - 0.05), hi.at(hi.width, 0, foot + 0.6), hi.at(0, 0, foot + 0.6)], [lo.at(0, 0, foot - 0.2), lo.at(lo.width, 0, foot - 0.2), hi.at(hi.width, 0, foot), hi.at(0, 0, foot)], [Wall.Slate, -1, -1], [0, 0, lo.width, 0, lo.width, 1.2, 0, 1.2]);
  }

  // Hipped roof whose lower edge swings outwards.
  const [tw, td] = siebers ? [0.95, 0.95] : [1.3, 0.25];
  const levels = [[0, 1], [0.12, 0.86], [0.4, 0.56], [0.72, 0.26], [1, 0]] as const;
  for (const side of [0, 1, 2, 3]) {
    const size = (k: number): [number, number] => [tw + (hw + 0.75 - tw) * k, td + (hd + 0.75 - td) * k];
    let run = 0;
    for (let j = 1; j < levels.length; j++) {
      const [t0, k0] = levels[j - 1]!;
      const [t1, k1] = levels[j]!;
      const [lo, hi] = [wallFrame(...size(k0), side), wallFrame(...size(k1), side)];
      const [y0, y1] = [eaves + g.rise * t0 - 0.1, eaves + g.rise * t1 - 0.1];
      const long = Math.hypot(y1 - y0, (k0 - k1) * hd);
      c.big.block(id, corners(lo, 0, lo.width, 0, y0, y1).map((_, i) => (i < 2 ? lo.at(i * lo.width, 0, y0) : hi.at(i === 2 ? hi.width : 0, 0, y1))) as unknown as [V3, V3, V3, V3],
        [lo.at(0, -0.15, y0 - 0.1), lo.at(lo.width, -0.15, y0 - 0.1), hi.at(hi.width, 0, y1 - 0.15), hi.at(0, 0, y1 - 0.15)], [siebers ? Wall.Tiles : Wall.Slate, Wall.Board, -1],
        [-lo.width / 2 + 20, run, lo.width / 2 + 20, run, hi.width / 2 + 20, run + long, -hi.width / 2 + 20, run + long]);
      run += long;
    }
  }
  const top = eaves + g.rise - 0.15;
  if (siebers) {
    // Open lantern with eight posts, an onion of slate, a ball and a point.
    c.lathe(0, 0, [[1.15, top - 0.1], [1.15, top + 0.12]], 8, Wall.Beam);
    c.lathe(0, 0, [[0.34, top], [0.34, top + 1.5]], 8, Wall.Inside);
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * Math.PI * 2;
      const [x, z] = [Math.sin(a) * 0.86, Math.cos(a) * 0.86];
      c.big.box(id, x - 0.09, x + 0.09, top + 0.1, top + 1.5, z - 0.09, z + 0.09, Wall.White);
    }
    c.lathe(0, 0, [[0.95, top + 1.42], [1.12, top + 1.5], [1.08, top + 1.66], [0.8, top + 1.86], [0.72, top + 2.05], [0.74, top + 2.25], [0.56, top + 2.55], [0.26, top + 2.8], [0.12, top + 3.1], [0.06, top + 3.5]], 8, Wall.Slate);
    c.lathe(0, 0, [[0.03, top + 3.42], [0.2, top + 3.58], [0.2, top + 3.72], [0.03, top + 3.9], [0.02, top + 4.9]], 8, Wall.Ashlar);
  } else {
    c.lathe(-0.7, 0, [[0.3, top - 0.2], [0.3, top + 0.5], [0.42, top + 0.55], [0.06, top + 1.2], [0.02, top + 1.9]], 6, Wall.Slate);
  }
  const lamp = (z: number, up: number, power: number, halo: number, range = 20): void => void out.lamps.push({ at: c.big.world([0, up, z]), power, range, halo });
  const out: Extras = { lamps: [], signs: [] };
  // Lamps under the arch, and one over it on the side of the town.
  lamp(0, ARCH - 1.1, 110, 1, 24);
  if (siebers) {
    lamp(-hd - 0.9, foot + 1, 60, 1, 60);
    c.small.box(id, -0.12, 0.12, foot + 0.8, foot + 1.2, -hd - 1, -hd - 0.8, Wall.Beam);
  }
  return out;
}

/** Weathered posts of stone with an iron rail between them. The ground falls along the way. */
export function buildRail(walls: FaceBins, id: number, s: { x: number; z: number; hz: number; sin: number; cos: number }, y: number, height: (x: number, z: number) => number, first: boolean, last: boolean): void {
  const m = new Mason(walls, { x: s.x, y, z: s.z, sin: s.sin, cos: s.cos }, 0.3, new Rng(Math.round(s.z)));
  const at = (l: number): number => height(s.x + l * s.sin, s.z + l * s.cos) - y;
  const lean = first ? 0.09 : 0;
  const post = (l: number, tall: number, tip: number): void => {
    const g = at(l);
    m.box(id, -0.19, 0.19, g - 0.4, g + tall, l - 0.19, l + 0.19, Wall.Ashlar, (p) => (p[1] > g ? [p[0] * 0.9 + tip * tall, p[1], p[2] + tip * 0.6] : p));
    m.box(id, -0.21, 0.21, g + tall - 0.02, g + tall + 0.07, l - 0.21, l + 0.21, Wall.Ashlar, (p) => [p[0] * 0.95 + tip * tall, p[1], p[2] + tip * 0.6]);
  };
  post(-s.hz, first ? 1.3 : 1.1, lean);
  if (last) post(s.hz, 1.1, 0);
  const n = 4;
  for (let i = 0; i < n; i++) {
    const [a, b] = [-s.hz + (s.hz * 2 * i) / n, -s.hz + (s.hz * 2 * (i + 1)) / n];
    for (const up of [0.82, 0.42]) {
      const [ya, yb] = [at(a) + up, at(b) + up];
      m.block(id, [[0.025, ya, b], [0.025, ya, a], [0.025, ya + 0.05, a], [0.025, yb + 0.05, b]].map((p, k) => [p[0]!, (k === 0 || k === 3 ? yb : ya) + (k > 1 ? 0.05 : 0), p[2]!] as V3) as unknown as [V3, V3, V3, V3],
        [[-0.025, yb, b], [-0.025, ya, a], [-0.025, ya + 0.05, a], [-0.025, yb + 0.05, b]], [Wall.Beam, Wall.Beam, Wall.Beam]);
    }
  }
  if (!first) return;
  // The boulder that holds up the last post.
  const g = at(-s.hz);
  const r = new Rng(5);
  const rings = [[0.42, -0.3], [0.46, 0.08], [0.4, 0.34], [0.28, 0.54], [0.06, 0.62]] as const;
  for (let j = 1; j < rings.length; j++) for (let i = 0; i < 7; i++) {
    const p = (k: number, [rad, up]: readonly [number, number]): V3 => {
      const q = ((k % 7) / 7) * Math.PI * 2;
      const wob = 1 + Math.sin((k % 7) * 2.3 + up * 5) * 0.16;
      return [-0.35 + Math.sin(q) * rad * wob, g + up, -s.hz - 0.3 + Math.cos(q) * rad * wob];
    };
    m.block(id, [p(i, rings[j - 1]!), p(i + 1, rings[j - 1]!), p(i + 1, rings[j]!), p(i, rings[j]!)], [[-0.35, g, -s.hz], [-0.35, g, -s.hz], [-0.35, g, -s.hz], [-0.35, g, -s.hz]], [Wall.Ashlar, -1, -1], [i * 0.5, r.next(), i * 0.5 + 0.5, 0, i * 0.5 + 0.5, 0.4, i * 0.5, 0.4]);
  }
}
