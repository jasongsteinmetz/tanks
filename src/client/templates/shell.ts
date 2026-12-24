// Turns the outline of a real building into walls and a roof that carry the template pictures.
// x points east, z south and y up, in metres.

import * as THREE from 'three/webgpu';
import { hashInt } from '../../shared/math.ts';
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
}

const CHUNK = 100;
type UV = readonly [number, number];

/** Collects buildings and turns them into a few meshes, sorted into tiles of the map. */
export class ShellBuilder {
  private readonly bins = new Map<string, Bin>();
  private readonly sheet: (name: string) => Sheet;
  private readonly layer: (name: string) => number;
  private key = '';
  private seed = 0;

  constructor(sheet: (name: string) => Sheet, layer: (name: string) => number) {
    this.sheet = sheet;
    this.layer = layer;
  }

  private bin(kind: 'wall' | 'roof'): Bin {
    const key = `${kind},${this.key}`;
    let b = this.bins.get(key);
    if (!b) this.bins.set(key, (b = { position: [], normal: [], art: [], tone: [] }));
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

  add(site: Site, p: Plan): void {
    const { outline, eaves, style } = p;
    const y = site.y ?? 0;
    const mid = outline.reduce((s, q) => [s[0] + q[0] / outline.length, s[1] + q[1] / outline.length] as const, [0, 0] as Point);
    this.key = `${Math.floor(mid[0] / CHUNK)},${Math.floor(mid[1] / CHUNK)}`;
    // The whole part says which wall material, counted from 1, and the rest is the seed.
    this.seed = (hashInt(site.seed, 34) & 1023) / 1024 + (p.wall ? this.layer(p.wall) + 1 : 0);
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
      for (const r of facing ? rows : backs) wall(r.y0, r.y1, r.v0 - hair, r.v1 + hair, part.plain ? -1 : r.storey);
      // A foot in the ground, for slopes.
      wall(-1.5, 0, 1 - hair, 1 - hair * 2, -1);
    });
    this.roof(p, y);
  }

  private roof(p: Plan, y: number): void {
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
    const slab = (c: readonly P3[]): void => {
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
    for (const g of [1, -1]) this.face('roof', [at(-half * g, long * g, top), at(half * g, long * g, top), at(0, long * g, top + rise)], [[0, 0.998], [1, 0.998], [0.5, 0.002]], gable, tint);
  }

  build(wall: THREE.Material, roof: THREE.Material): THREE.Mesh[] {
    const out = [...this.bins].map(([key, b]) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b.position), 3));
      g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(b.normal), 3));
      g.setAttribute('art', new THREE.BufferAttribute(new Float32Array(b.art), 4));
      g.setAttribute('tone', new THREE.BufferAttribute(new Float32Array(b.tone), 4));
      const mesh = new THREE.Mesh(g, key.startsWith('wall') ? wall : roof);
      mesh.castShadow = mesh.receiveShadow = true;
      return mesh;
    });
    this.bins.clear();
    return out;
  }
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
