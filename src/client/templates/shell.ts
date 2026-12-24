// Turns the outline of a real building into walls and a roof that carry the template pictures.
// x points east, z south and y up, in metres.

import * as THREE from 'three/webgpu';
import { hashInt } from '../../shared/math.ts';
import { KINDS, type Layout, type Opening, type Panes } from '../gfx/panes.ts';
import type { Glass } from './art.ts';
import { ROWS } from './material.ts';
import { across, bands, doorShift, type Sheet, storeysFor, wallHeight } from './sheet.ts';
import { known, paint, pickGable, pickRoof, pickStyle, pickWall, type Region, type RoofShape, roofShape, STYLES, type StyleName, type Style, type Tags } from './styles.ts';

export type Point = readonly [x: number, z: number];
type P3 = readonly [number, number, number];

export interface Site {
  outline: readonly Point[];
  tags: Tags;
  seed: number;
  /** Height of the ground. */
  y?: number;
  /** Chooses the template instead of the tags. */
  style?: StyleName;
  /** Height of the walls alone, when the caller has settled it. */
  eaves?: number;
  /** Direction of the street as seen from the building. Otherwise a long side faces it. */
  street?: Point;
  /** Direction of the ridge in the x, z plane. Otherwise it follows the longer side. */
  ridge?: Point;
}

/** The game's own buildings: a middle, half sizes and an angle, with the ridge along the second side. */
export function boxSite(b: { x: number; z: number; hx: number; hz: number; angle: number; eaves?: number }, rest: Omit<Site, 'outline' | 'ridge' | 'eaves'>): Site {
  const sin = Math.sin(b.angle);
  const cos = Math.cos(b.angle);
  const at = (p: number, q: number): Point => [b.x + p * cos + q * sin, b.z - p * sin + q * cos];
  return { ...rest, outline: [at(-b.hx, -b.hz), at(b.hx, -b.hz), at(b.hx, b.hz), at(-b.hx, b.hz)], ridge: [sin, cos], eaves: b.eaves };
}

export function area(o: readonly Point[]): number {
  return o.reduce((sum, p, i) => sum + p[0] * o[(i + 1) % o.length]![1] - o[(i + 1) % o.length]![0] * p[1], 0) / 2;
}

/** Drops repeated and in-line corners, and makes the outline run so that outside is on a known side. */
export function tidy(outline: readonly Point[]): Point[] {
  let o = outline.filter((p, i) => {
    const q = outline[(i + 1) % outline.length]!;
    return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05;
  });
  o = o.filter((p, i) => {
    const a = o[(i + o.length - 1) % o.length]!;
    const b = o[(i + 1) % o.length]!;
    const cross = (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
    return Math.abs(cross) > 0.02 * Math.hypot(b[0] - a[0], b[1] - a[1]);
  });
  return area(o) < 0 ? o.reverse() : o;
}

export interface Box {
  corners: [Point, Point, Point, Point];
  /** Share of the box that the outline fills. */
  fill: number;
}

/** Smallest turned box around an outline. Its first side runs across the ridge. */
export function boxAround(o: readonly Point[], ridge?: Point): Box {
  let best: { size: number; c: Box['corners'] } | null = null;
  const turns = ridge ? [ridge] : o.map((p, i) => [o[(i + 1) % o.length]![0] - p[0], o[(i + 1) % o.length]![1] - p[1]] as const);
  for (const [dx, dz] of turns) {
    const len = Math.hypot(dx, dz) || 1;
    let [ax, az] = [dx / len, dz / len];
    const span = (x: number, z: number): [number, number] => {
      const d = o.map((p) => p[0] * x + p[1] * z);
      return [Math.min(...d), Math.max(...d)];
    };
    let a = span(ax, az);
    let b = span(-az, ax);
    // `a` runs along the ridge, which is the longer side unless the caller knows better.
    if (!ridge && a[1] - a[0] < b[1] - b[0]) {
      [ax, az] = [-az, ax];
      a = span(ax, az);
      b = span(-az, ax);
    }
    const size = (a[1] - a[0]) * (b[1] - b[0]);
    if (best && size >= best.size) continue;
    const at = (s: number, t: number): Point => [ax * s - az * t, az * s + ax * t];
    best = { size, c: [at(a[0], b[1]), at(a[0], b[0]), at(a[1], b[0]), at(a[1], b[1])] };
  }
  return { corners: best!.c, fill: area(o) / best!.size };
}

/** Moves every side inwards by `d`. Gives null where sides would swallow each other. */
export function inset(o: readonly Point[], d: number): Point[] | null {
  const n = o.length;
  const side = o.map((p, i) => {
    const q = o[(i + 1) % n]!;
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    return [(q[0] - p[0]) / len, (q[1] - p[1]) / len] as const;
  });
  const out = o.map((p, i): Point => {
    const a = side[(i + n - 1) % n]!;
    const b = side[i]!;
    const k = d / Math.max(0.15, 1 + a[0] * b[0] + a[1] * b[1]);
    return [p[0] + (-a[1] - b[1]) * k, p[1] + (a[0] + b[0]) * k];
  });
  const kept = out.every((p, i) => {
    const q = out[(i + 1) % n]!;
    return (q[0] - p[0]) * side[i]![0] + (q[1] - p[1]) * side[i]![1] > 0;
  });
  if (!kept) return null;
  const turn = (a: Point, b: Point, c: Point): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [a, b, c, e] = [out[i]!, out[i + 1]!, out[j]!, out[(j + 1) % n]!];
      if (turn(a, b, c) * turn(a, b, e) < 0 && turn(c, e, a) * turn(c, e, b) < 0) return null;
    }
  }
  return out;
}

export interface Plan {
  name: StyleName;
  style: Style;
  /** Pictures for the wall material, the roof and the gable. */
  wall: string | null;
  roof: string;
  gable: string;
  /** Side of the outline that faces the street. */
  front: number;
  outline: Point[];
  shape: RoofShape;
  storeys: number;
  eaves: number;
  rise: number;
  colour: string | null;
  ridge?: Point;
}

/** Decides style, storeys, height and roof of a building, filling in what the map leaves out. */
export function plan(site: Site, region: Region, sheets: (name: string) => Sheet): Plan | null {
  let outline = tidy(site.outline);
  if (outline.length < 3 || area(outline) < 4) return null;
  const { tags, seed } = site;
  const name = site.style ?? pickStyle(tags, area(outline), region, seed);
  const s: Style = STYLES[name];
  const sheet = sheets(s.facade);
  const shape = roofShape(tags, s);
  const box = boxAround(outline, site.ridge);
  // Slightly crooked houses become true boxes, so that their roofs close.
  if (shape !== 'flat' && box.fill > 0.9) outline = tidy(box.corners);
  const front = streetSide(outline, seed, site.street);
  const wall = pickWall(tags, s, region, seed);
  const [a, b, c] = box.corners;
  const width = Math.min(Math.hypot(b[0] - a[0], b[1] - a[1]), site.ridge ? Infinity : Math.hypot(c[0] - b[0], c[1] - b[1]));
  let rise = shape === 'flat' ? 0 : Math.min(9, (width / 2) * (s.pitch || 0.6));

  const { height, storeys: levels } = known(tags);
  const [least, most] = s.storeys;
  const guess = least + (hashInt(seed, 33) % (most - least + 1));
  let eaves = site.eaves;
  if (!eaves && height) {
    // The height on the map includes the roof.
    rise = Math.min(rise, height * 0.6);
    eaves = Math.max(2.4, height - rise);
  }
  eaves ??= wallHeight(sheet, levels ?? guess);
  // A wrong number of levels must not squash or stretch the picture beyond belief.
  const fits = storeysFor(sheet, eaves);
  const ratio = levels ? eaves / wallHeight(sheet, levels) : 0;
  return { name, style: s, wall, roof: pickRoof(tags, s, region, seed), gable: pickGable(s, wall), front, outline, shape, storeys: ratio > 0.75 && ratio < 1.4 ? levels! : fits, eaves, rise, colour: paint(tags, s, wall, seed), ridge: site.ridge };
}

function streetSide(o: readonly Point[], seed: number, street?: Point): number {
  const worth = o.map((a, i) => {
    const b = o[(i + 1) % o.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // Outwards is to the left of the way the outline runs.
    const facing = street ? ((b[1] - a[1]) * street[0] - (b[0] - a[0]) * street[1]) / (len * (Math.hypot(...street) || 1)) : 0;
    return street ? facing + len * 0.001 : len + (hashInt(seed, i, 36) & 255) / 1000;
  });
  return worth.indexOf(Math.max(...worth));
}

/**
 * Plans a whole map. Each different facade costs about 11 MB on the graphics card, so rare
 * ones give way to the most common style with the same use once there are more than `most`.
 */
export function planAll(sites: readonly Site[], region: Region, sheets: (name: string) => Sheet, most = 16): { site: Site; plan: Plan }[] {
  const out = sites.flatMap((site) => {
    const p = plan(site, region, sheets);
    return p ? [{ site, plan: p }] : [];
  });
  const count = new Map<StyleName, number>();
  for (const { plan: p } of out) count.set(p.name, (count.get(p.name) ?? 0) + 1);
  const order = [...count].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  if (order.length <= most) return out;
  // Every use keeps its most common style, then the rest go by number.
  const firsts = order.filter((n, i) => order.findIndex((m) => STYLES[m].use === STYLES[n].use) === i);
  const kept = [...firsts, ...order.filter((n) => !firsts.includes(n))].slice(0, most);
  return out.map((e) => {
    if (kept.includes(e.plan.name)) return e;
    const style = kept.find((n) => STYLES[n].use === STYLES[e.plan.name].use) ?? kept[0]!;
    return { site: e.site, plan: plan({ ...e.site, style }, region, sheets)! };
  });
}

const linear = (hex: string): number[] => new THREE.Color(hex).toArray();

interface Bin {
  position: number[];
  normal: number[];
  art: number[];
  tone: number[];
  /** Centre of the piece, and which building it belongs to. Only for buildings that can fall. */
  piv: number[];
  surf: number[];
}

/** Rectangle in a building that can fall: its middle and half sizes, turned like the building. */
export interface Block {
  x: number;
  z: number;
  hx: number;
  hz: number;
}

/** Kinds of walls: two for each facade, because backs repeat an upper storey on the ground. */
const BACK = 2;

const CHUNK = 100;
type UV = readonly [number, number];

/** Collects buildings and turns them into a few meshes, sorted into tiles of the map. */
export class ShellBuilder {
  private readonly bins = new Map<string, Bin>();
  private readonly sheet: (name: string) => Sheet;
  private readonly layer: (name: string) => number;
  private readonly panes: Panes | null;
  /** Corners, normals and wall coordinates of everything with windows, for finding the ones that break. */
  private readonly glazed: { position: number[]; normal: number[]; wall: number[] } = { position: [], normal: [], wall: [] };
  private key = '';
  private seed = 0;
  private facade = '';
  /** What the next faces are part of when the building falls. */
  private piece: [number, number, number, number, number] | null = null;

  constructor(sheet: (name: string) => Sheet, layer: (name: string) => number, panes: Panes | null = null) {
    this.sheet = sheet;
    this.layer = layer;
    this.panes = panes;
  }

  private bin(kind: 'wall' | 'roof'): Bin {
    const key = `${kind},${this.key}`;
    let b = this.bins.get(key);
    if (!b) this.bins.set(key, (b = { position: [], normal: [], art: [], tone: [], piv: [], surf: [] }));
    return b;
  }

  /** Flat shape with corners counter-clockwise as seen from its front. */
  private face(kind: 'wall' | 'roof', p: readonly P3[], uv: readonly UV[], layer: number, tint: readonly number[], storey = -1): void {
    const b = this.bin(kind);
    const [o, q] = [p[0]!, p[1]!];
    const r = p[p.length - 1]!;
    const u = [q[0] - o[0], q[1] - o[1], q[2] - o[2]] as const;
    const v = [r[0] - o[0], r[1] - o[1], r[2] - o[2]] as const;
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
    const len = Math.hypot(...n) || 1;
    for (let i = 1; i < p.length - 1; i++) {
      for (const k of [0, i, i + 1]) {
        b.position.push(...p[k]!);
        b.normal.push(n[0] / len, n[1] / len, n[2] / len);
        b.art.push(...uv[k]!, layer, this.seed);
        b.tone.push(tint[0]!, tint[1]!, tint[2]!, storey);
        if (!this.piece) continue;
        b.piv.push(this.piece[0], this.piece[1], this.piece[2], this.piece[3]);
        b.surf.push(0, 0, 0, this.piece[4]);
      }
    }
  }

  /** What the painted parts are multiplied with, so that they end up in `colour`. */
  private tint(name: string, p: Plan): number[] {
    const { colour } = p;
    const base = p.wall ? this.sheet(p.wall).paint : this.sheet(name).paint;
    if (!base || !colour) return [1, 1, 1];
    const from = linear(base);
    return linear(colour).map((v, i) => Math.min(2.5, Math.max(0.2, v / from[i]!)));
  }

  /** Notes a strip of windows from bay `u0` to `u1`, with corners as in `face`. */
  private windows(p: readonly P3[], n: Point, number: number, kind: number, u0: number, u1: number, storey: number): void {
    const { position, normal, wall } = this.glazed;
    for (const q of p) {
      position.push(...q);
      normal.push(n[0] * 127, 0, n[1] * 127, 0);
    }
    const code = number * KINDS + kind;
    wall.push(u0, storey, code, 0, u1, storey, code, 0, u1, storey + 1, code, 0, u0, storey + 1, code, 0);
  }

  /** Slab of a floor or roof. Its sides show bare concrete. */
  private slab(at: (a: number, c: number, y: number) => P3, x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, top: number, roof: Sheet): void {
    const raw = [0.75, 0.72, 0.68];
    const uv = (c: readonly P3[]): UV[] => c.map((q) => [q[0] / roof.width, q[2] / roof.height]);
    const up = [at(x0, z1, y1), at(x1, z1, y1), at(x1, z0, y1), at(x0, z0, y1)];
    this.face('roof', up, uv(up), top, [1, 1, 1]);
    const down = [at(x0, z0, y0), at(x1, z0, y0), at(x1, z1, y0), at(x0, z1, y0)];
    this.face('roof', down, uv(down), top, raw);
    for (const [ax, az, bx, bz] of [[x0, z1, x1, z1], [x1, z1, x1, z0], [x1, z0, x0, z0], [x0, z0, x0, z1]] as const) {
      this.face('roof', [at(ax, az, y0), at(bx, bz, y0), at(bx, bz, y1), at(ax, az, y1)], [[0, 0], [1, 0], [1, 0.05], [0, 0.05]], top, raw);
    }
  }

  /**
   * A building that can come down: walls in pieces of a storey and a few bays, with floors inside.
   * `id` is its entry in the store of broken things, and `blocks` are its parts seen from above.
   */
  addFalling(site: Site, p: Plan, id: number, blocks: readonly Block[], yaw: number): void {
    const { outline, eaves, style } = p;
    const y = site.y ?? 0;
    let count = 0;
    const cut = (x: number, h: number, z: number): void => void (this.piece = [x, h, z, id, (hashInt(site.seed, count++, 39) & 255) / 255]);
    this.start(site, p);
    const sheet = this.sheet(style.facade);
    const layer = this.layer(style.facade);
    const tint = this.tint(style.facade, p);
    const roof = this.sheet(p.roof);
    const roofLayer = this.layer(p.roof);
    const raw = [0.75, 0.72, 0.68];
    const [front, back] = [bands(sheet, eaves, p.storeys), sheet.door === null ? null : bands(sheet, eaves, p.storeys, true)];
    const hair = 0.6 / 1024;
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % outline.length]!;
      const width = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const facing = i === p.front;
      const part = across(sheet, width, facing && sheet.door !== null ? doorShift(sheet, width) : hashInt(site.seed, i, 35) % sheet.bays);
      const [dx, dz] = [(a[0] - b[0]) / width, (a[1] - b[1]) / width];
      // The left end is the later corner, and outwards is on the right of the way from left to right.
      const out: Point = [-dz, dx];
      const number = this.panes && !part.plain ? this.panes.another() : 0;
      const n = Math.max(1, Math.round(width / 4.2));
      const rows = facing || !back ? front : back;
      for (let k = 0; k < n; k++) {
        const [s0, s1] = [(width * k) / n, (width * (k + 1)) / n];
        const [u0, u1] = [part.from + ((part.to - part.from) * k) / n, part.from + ((part.to - part.from) * (k + 1)) / n];
        const at = (s: number, h: number, deep: number): P3 => [b[0] + dx * s - out[0] * deep, y + h, b[1] + dz * s - out[1] * deep];
        rows.forEach((r, j) => {
          const low = j ? r.y0 : -1.2;
          cut(...at((s0 + s1) / 2, (low + r.y1) / 2, 0.18));
          const quad = [at(s0, r.y0, 0), at(s1, r.y0, 0), at(s1, r.y1, 0), at(s0, r.y1, 0)];
          this.face('wall', quad, [[u0 / sheet.bays, r.v0 - hair], [u1 / sheet.bays, r.v0 - hair], [u1 / sheet.bays, r.v1 + hair], [u0 / sheet.bays, r.v1 + hair]], layer, tint, part.plain ? -1 : number * ROWS + r.storey);
          if (number && r.storey < p.storeys) this.windows(quad, out, number, layer * BACK + (facing || !back ? 0 : 1), u0, u1, r.storey);
          if (!j) this.face('wall', [at(s0, low, 0), at(s1, low, 0), at(s1, 0, 0), at(s0, 0, 0)], [[u0 / sheet.bays, 1 - hair], [u1 / sheet.bays, 1 - hair], [u1 / sheet.bays, 1 - hair * 2], [u0 / sheet.bays, 1 - hair * 2]], layer, tint);
          const plain: UV[] = [[0, 0], [(s1 - s0) / roof.width, 0], [(s1 - s0) / roof.width, (r.y1 - low) / roof.height], [0, (r.y1 - low) / roof.height]];
          this.face('roof', [at(s1, low, 0.35), at(s0, low, 0.35), at(s0, r.y1, 0.35), at(s1, r.y1, 0.35)], plain, roofLayer, raw);
          this.face('roof', [at(s0, r.y1, 0), at(s1, r.y1, 0), at(s1, r.y1, 0.35), at(s0, r.y1, 0.35)], [[0, 0], [1, 0], [1, 0.05], [0, 0.05]], roofLayer, raw);
          this.face('roof', [at(s1, low, 0), at(s0, low, 0), at(s0, low, 0.35), at(s1, low, 0.35)], [[0, 0], [1, 0], [1, 0.05], [0, 0.05]], roofLayer, raw);
          for (const [s, q0, q1] of [[s0, 0.35, 0], [s1, 0, 0.35]] as const) this.face('roof', [at(s, low, q0), at(s, low, q1), at(s, r.y1, q1), at(s, r.y1, q0)], [[0, 0], [0.05, 0], [0.05, 1], [0, 1]], roofLayer, raw);
        });
      }
    });
    const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
    const floors = front.filter((r) => r.storey < p.storeys);
    for (const b of blocks) {
      const at = (a: number, c: number, h: number): P3 => [b.x + a * cos + c * sin, y + h, b.z - a * sin + c * cos];
      const [nx, nz] = [Math.max(1, Math.round(b.hx / 2.3)), Math.max(1, Math.round(b.hz / 2.3))];
      floors.forEach((r, j) => {
        const last = j === floors.length - 1;
        const h = last ? eaves - (p.shape === 'flat' ? 0.5 : 0.2) : r.y1;
        for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) {
          if (!last && (i + j + k) % 2) continue;
          const [x0, x1] = [-b.hx + (b.hx * 2 * i) / nx, -b.hx + (b.hx * 2 * (i + 1)) / nx];
          const [z0, z1] = [-b.hz + (b.hz * 2 * k) / nz, -b.hz + (b.hz * 2 * (k + 1)) / nz];
          cut(...at((x0 + x1) / 2, (z0 + z1) / 2, h - 0.15));
          this.slab(at, x0, x1, z0, z1, h - 0.3, h, roofLayer, roof);
        }
      });
    }
    if (p.shape !== 'flat') this.roof(p, y, cut);
    this.piece = null;
  }

  /** Starts a building that is laid face by face. `facade` is the picture with its windows. The last cell of that picture is plain wall. */
  begin(at: P3, name: string, facade: string): void {
    this.key = `${Math.floor(at[0] / CHUNK)},${Math.floor(at[2] / CHUNK)}`;
    this.seed = (hashInt([...name].reduce((s, c) => s * 31 + c.charCodeAt(0), 7) & 0xffff, 34) & 1023) / 1024;
    this.facade = facade;
  }

  /** Flat piece of a wall material or a roof, with corners counter-clockwise as seen from its front. */
  laid(p: readonly P3[], what: string): void {
    if (what.startsWith('roof')) {
      const sheet = this.sheet(what);
      const [a, b, r] = [p[0]!, p[1]!, p[p.length - 1]!];
      const n = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(r[0] - a[0], r[1] - a[1], r[2] - a[2])).normalize();
      // The picture runs straight up the slope.
      const side = Math.hypot(n.x, n.z) < 0.02 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(n.z, 0, -n.x).normalize();
      const up = n.clone().cross(side);
      this.face('roof', p, p.map((q): UV => [(q[0] * side.x + q[2] * side.z) / sheet.width, -(q[0] * up.x + q[1] * up.y + q[2] * up.z) / sheet.height]), this.layer(what), [1, 1, 1]);
      return;
    }
    const seed = this.seed;
    this.seed += this.layer(what) + 1;
    this.face('wall', p, p.map((): UV => [1 - 0.5 / this.sheet(this.facade).bays, 0.75]), this.layer(this.facade), [1, 1, 1]);
    this.seed = seed;
  }

  /** One window of the picture, with its corners as in `laid`, from the lower left. */
  pane(p: readonly [P3, P3, P3, P3], what: string, bay: number, storey: number): void {
    const { bays } = this.sheet(this.facade);
    const layer = this.layer(this.facade);
    const number = this.panes?.another() ?? 0;
    const [u0, u1, v0, v1] = [(bay + 0.004) / bays, (bay + 0.996) / bays, storey ? 0.499 : 0.999, storey ? 0.001 : 0.501];
    const seed = this.seed;
    this.seed += this.layer(what) + 1;
    this.face('wall', p, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], layer, [1, 1, 1], number * ROWS + storey);
    this.seed = seed;
    const [a, b] = [p[0], p[1]];
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (number) this.windows(p, [-(b[2] - a[2]) / len, (b[0] - a[0]) / len], number, layer * BACK, bay, bay + 1, storey);
  }

  private start(site: Site, p: Plan): void {
    const { outline } = p;
    const mid = outline.reduce((s, q) => [s[0] + q[0] / outline.length, s[1] + q[1] / outline.length] as const, [0, 0] as Point);
    this.key = `${Math.floor(mid[0] / CHUNK)},${Math.floor(mid[1] / CHUNK)}`;
    // The whole part says which wall material, counted from 1, and the rest is the seed.
    this.seed = (hashInt(site.seed, 34) & 1023) / 1024 + (p.wall ? this.layer(p.wall) + 1 : 0);
  }

  add(site: Site, p: Plan): void {
    const { outline, eaves, style } = p;
    const y = site.y ?? 0;
    this.start(site, p);
    const sheet = this.sheet(style.facade);
    const tint = this.tint(style.facade, p);
    const layer = this.layer(style.facade);
    const rows = bands(sheet, eaves, p.storeys);
    const backs = sheet.door === null ? rows : bands(sheet, eaves, p.storeys, true);
    const hair = 0.6 / 1024;
    outline.forEach((a, i) => {
      const b = outline[(i + 1) % outline.length]!;
      const width = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const facing = i === p.front;
      const part = across(sheet, width, facing && sheet.door !== null ? doorShift(sheet, width) : hashInt(site.seed, i, 35) % sheet.bays);
      const [u0, u1] = [part.from / sheet.bays, part.to / sheet.bays];
      // As seen from outside, the left end is the later corner.
      const wall = (y0: number, y1: number, v0: number, v1: number, storey: number): void => this.face('wall', [[b[0], y + y0, b[1]], [a[0], y + y0, a[1]], [a[0], y + y1, a[1]], [b[0], y + y1, b[1]]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], layer, tint, storey);
      const number = this.panes && !part.plain ? this.panes.another() : 0;
      const out: Point = [(b[1] - a[1]) / width, (a[0] - b[0]) / width];
      for (const r of facing ? rows : backs) {
        wall(r.y0, r.y1, r.v0 - hair, r.v1 + hair, part.plain ? -1 : number * ROWS + r.storey);
        if (number && r.storey < p.storeys) this.windows([[b[0], y + r.y0, b[1]], [a[0], y + r.y0, a[1]], [a[0], y + r.y1, a[1]], [b[0], y + r.y1, b[1]]], out, number, layer * BACK + (facing || backs === rows ? 0 : 1), part.from, part.to, r.storey);
      }
      // A foot in the ground, for slopes.
      wall(-1.5, 0, 1 - hair, 1 - hair * 2, -1);
    });
    this.roof(p, y);
  }

  /** `cut` starts a new piece around a point, for roofs that can fall. */
  private roof(p: Plan, y: number, cut?: (x: number, y: number, z: number) => void): void {
    const { style, outline, eaves, rise } = p;
    const top = y + eaves;
    const sheet = this.sheet(p.roof);
    const layer = this.layer(p.roof);
    const plain = [1, 1, 1];
    const flat = (o: readonly Point[], h: number): void => {
      const tris = THREE.ShapeUtils.triangulateShape(o.map((q) => new THREE.Vector2(q[0], q[1])), []);
      for (const t of tris) {
        const c = t.map((k) => o[k]!);
        if (area(c) > 0) c.reverse();
        this.face('roof', c.map((q) => [q[0], h, q[1]] as const), c.map((q) => [q[0] / sheet.width, q[1] / sheet.height] as const), layer, plain);
      }
    };
    if (p.shape === 'flat') {
      const inner = inset(outline, 0.3);
      if (!inner) return flat(outline, top);
      outline.forEach((a, i) => {
        const j = (i + 1) % outline.length;
        const [b, c, d] = [outline[j]!, inner[j]!, inner[i]!];
        this.face('roof', [[b[0], top, b[1]], [a[0], top, a[1]], [d[0], top, d[1]], [c[0], top, c[1]]], [[0, 0], [1, 0], [1, 0.05], [0, 0.05]], layer, plain);
        this.face('roof', [[d[0], top - 0.8, d[1]], [c[0], top - 0.8, c[1]], [c[0], top, c[1]], [d[0], top, d[1]]], [[0, 0], [1, 0], [1, 0.13], [0, 0.13]], layer, plain);
      });
      return flat(inner, top - 0.8);
    }

    // Slab of roof. The picture runs up the slope from the first side.
    const slab = (whole: readonly P3[]): void => {
      if (!cut) return sheeted(whole);
      const middle = (c: readonly P3[]): P3 => [0, 1, 2].map((k) => c.reduce((s, q) => s + q[k]!, 0) / c.length) as unknown as P3;
      const [a, b, c, d] = whole as [P3, P3, P3, P3?];
      const n = d ? Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 3)) : 1;
      const mix = (q: P3, r: P3, t: number): P3 => [q[0] + (r[0] - q[0]) * t, q[1] + (r[1] - q[1]) * t, q[2] + (r[2] - q[2]) * t];
      for (let i = 0; i < n; i++) {
        const part = d ? [mix(a, b, i / n), mix(a, b, (i + 1) / n), mix(d, c, (i + 1) / n), mix(d, c, i / n)] : whole;
        cut(...middle(part));
        sheeted(part);
      }
    };
    const sheeted = (c: readonly P3[]): void => {
      const [a, b] = [c[0]!, c[1]!];
      const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
      const [dx, dz] = [(b[0] - a[0]) / len, (b[2] - a[2]) / len];
      const uv = c.map((q): UV => {
        const s = (q[0] - a[0]) * dx + (q[2] - a[2]) * dz;
        const t = Math.hypot(q[0] - a[0] - s * dx, q[1] - a[1], q[2] - a[2] - s * dz);
        return [s / sheet.width, -t / sheet.height];
      });
      this.face('roof', c, uv, layer, plain);
      const low = c.map((q): P3 => [q[0], q[1] - 0.16, q[2]]);
      this.face('roof', [...low].reverse(), [...uv].reverse(), layer, [0.35, 0.33, 0.3]);
      c.forEach((_, i) => {
        const j = (i + 1) % c.length;
        this.face('roof', [low[i]!, low[j]!, c[j]!, c[i]!], [[0, 0], [0.5, 0], [0.5, 0.02], [0, 0.02]], layer, [0.5, 0.48, 0.45]);
      });
    };

    const box = outline.length === 4 ? boxCorners(outline, p) : null;
    if (!box) {
      // Any other outline gets slopes all round and a flat middle, as steep and wide as fits.
      let d = Math.min(3.5, rise / (style.pitch || 0.6));
      let inner = inset(outline, d);
      while (!inner && d > 0.3) inner = inset(outline, (d *= 0.75));
      if (!inner) return flat(outline, top);
      const up = top + d * (style.pitch || 0.6);
      outline.forEach((a, i) => {
        const j = (i + 1) % outline.length;
        const [b, c, e] = [outline[j]!, inner[j]!, inner[i]!];
        slab([[b[0], top, b[1]], [a[0], top, a[1]], [e[0], up, e[1]], [c[0], up, c[1]]]);
      });
      return flat(inner, up);
    }

    const { mid, across: w, along: l, half, long } = box;
    const at = (s: number, t: number, h: number): P3 => [mid[0] + w[0] * s + l[0] * t, h, mid[1] + w[1] * s + l[1] * t];
    const over = 0.45;
    const drop = (rise / half) * over;
    const ridge = top + rise + 0.12;
    const edge = top - drop + 0.12;
    const [s, t] = [half + over, long + over];
    if (p.shape === 'hip') {
      const cut = Math.max(0, long - half);
      if (cut > 0.05) {
        slab([at(s, t, edge), at(s, -t, edge), at(0, -cut, ridge), at(0, cut, ridge)]);
        slab([at(-s, -t, edge), at(-s, t, edge), at(0, cut, ridge), at(0, -cut, ridge)]);
      } else {
        slab([at(s, t, edge), at(s, -t, edge), at(0, 0, ridge)]);
        slab([at(-s, -t, edge), at(-s, t, edge), at(0, 0, ridge)]);
      }
      slab([at(-s, t, edge), at(s, t, edge), at(0, cut, ridge)]);
      slab([at(s, -t, edge), at(-s, -t, edge), at(0, -cut, ridge)]);
      return;
    }
    slab([at(s, t, edge), at(s, -t, edge), at(0, -t, ridge), at(0, t, ridge)]);
    slab([at(-s, -t, edge), at(-s, t, edge), at(0, t, ridge), at(0, -t, ridge)]);
    const gable = this.layer(p.gable);
    const tint = this.tint(p.gable, p);
    for (const g of [1, -1]) {
      cut?.(...at(0, long * g, top + rise / 3));
      this.face('roof', [at(-half * g, long * g, top), at(half * g, long * g, top), at(0, long * g, top + rise)], [[0, 0.998], [1, 0.998], [0.5, 0.002]], gable, tint);
      // The back of it shows once the roof has gone.
      if (cut) this.face('roof', [at(half * g, long * g, top), at(-half * g, long * g, top), at(0, long * g, top + rise)], [[0, 0.998], [1, 0.998], [0.5, 0.002]], gable, [0.4, 0.38, 0.35]);
    }
  }

  build(wall: THREE.Material, roof: THREE.Material): THREE.Mesh[] {
    const out = [...this.bins].map(([key, b]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b.position), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(b.normal), 3));
      g.setAttribute('art', new THREE.BufferAttribute(new Float32Array(b.art), 4));
      g.setAttribute('tone', new THREE.BufferAttribute(new Float32Array(b.tone), 4));
      if (b.piv.length) {
        g.setAttribute('piv', new THREE.BufferAttribute(new Float32Array(b.piv), 4));
        g.setAttribute('surf', new THREE.BufferAttribute(new Float32Array(b.surf), 4));
      }
      g.computeBoundingSphere();
      // Pieces that fly off are still in view.
      if (b.piv.length) g.boundingSphere!.radius += 12;
      const mesh = new THREE.Mesh(g, key.startsWith('wall') ? wall : roof);
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    });
    this.bins.clear();
    const { position, normal, wall: coords } = this.glazed;
    // In lots, so that a shot only looks through what is near.
    for (let q = 0; q < position.length / 12; q += 256) {
      const place = new Float32Array(position.slice(q * 12, (q + 256) * 12));
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(place, 3));
      g.computeBoundingSphere();
      this.panes?.note(g.boundingSphere!, place, new Float32Array(normal.slice(q * 16, (q + 256) * 16)), new Float32Array(coords.slice(q * 16, (q + 256) * 16)));
    }
    return out;
  }
}

/** Where the windows of the template walls are. `glass` fills up as the pictures are drawn. */
export function templateLayout(glass: () => (Glass | null)[][][]): Layout {
  return {
    has: () => true,
    loose: () => false,
    within(kind, u0, v0, u1, v1) {
      const rows = glass()[Math.floor(kind / BACK)];
      const out: Opening[] = [];
      if (!rows?.length) return out;
      const floors = rows.length - 1;
      for (let j = Math.floor(v0); j <= Math.floor(v1); j++) {
        // The same storeys as in `bands`.
        const row = rows[j ? floors - 1 - ((j - 1) % floors) : kind % BACK ? floors - 1 : floors];
        if (!row) continue;
        for (let i = Math.floor(u0); i <= Math.floor(u1); i++) {
          const g = row[((i % row.length) + row.length) % row.length];
          if (!g) continue;
          const o = { i, j, u: i + g.u, v: j + g.v, hu: g.hu, hv: g.hv };
          if (o.u + o.hu > u0 && o.u - o.hu < u1 && o.v + o.hv > v0 && o.v - o.hv < v1) out.push(o);
        }
      }
      return out;
    },
  };
}

/** Middle and directions of a four-sided house, with the ridge along `along`. */
function boxCorners(o: readonly Point[], p: Plan): { mid: Point; across: Point; along: Point; half: number; long: number } | null {
  const [a, b, c, d] = o as [Point, Point, Point, Point];
  const box = boxAround(o);
  if (box.fill < 0.97) return null;
  const mid: Point = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
  const ab: Point = [(b[0] - a[0]) / 2, (b[1] - a[1]) / 2];
  const ad: Point = [(d[0] - a[0]) / 2, (d[1] - a[1]) / 2];
  const [la, ld] = [Math.hypot(...ab), Math.hypot(...ad)];
  const ua: Point = [ab[0] / la, ab[1] / la];
  const ud: Point = [ad[0] / ld, ad[1] / ld];
  const alongAb = p.ridge ? Math.abs(ua[0] * p.ridge[0] + ua[1] * p.ridge[1]) > 0.7 : la > ld;
  // Keeps across, up and along a right-handed set, so that every face looks outwards.
  return alongAb ? { mid, across: [-ud[0], -ud[1]], along: ua, half: ld, long: la } : { mid, across: ua, along: ud, half: la, long: ld };
}
