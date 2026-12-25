// A real place as a map. Everything that comes from the city data is worked out beforehand by
// src/mapdata/make.ts and arrives here as plain numbers. The seed decides what the war did to
// the houses, and where cars, barricades, supplies and command tanks are.

import type { MapId } from './config.ts';
import type { PlaceName, Plan, Views } from './layout.ts';
import { heading, LotLayout, snap } from './lots.ts';
import { clamp, hashInt, lerp, smoothstep } from './math.ts';
import type { Model } from './shapes.ts';
import { climate, Time, Weather } from './sky.ts';
import { type Building, Kind, type Path, type Solid, type Spot, Style } from './things.ts';
import { gapTo, type TramData, TramLine } from './tram.ts';
import type { World } from './world.ts';

export type P = readonly [number, number];
/** Points one after the other: x, z, x, z. In decimetres in the data. */
type Flat = readonly number[];

export interface HouseData {
  /** Template for the walls. */
  look: string;
  style: Style;
  /** Height of the walls in decimetres. */
  tall: number;
  outline: Flat;
  /** Boxes that stop tanks and shells: middle, half sizes, in decimetres, and the height if it is not that of the walls. All turned by `yaw`, in 1/1024. */
  boxes: readonly Flat[];
  yaw: number;
  /** Comes down under fire. Everything else stands for good. */
  weak?: 1;
  /** A landmark that lays its own walls. */
  own?: 1;
  /** Stands beyond the limit of the map, where it is only seen. */
  far?: 1;
  tags?: Readonly<Record<string, string>>;
}

export interface StreetData {
  name: string;
  /** Half its width in decimetres. */
  half: number;
  /** 0 is a service lane, 3 a main street. */
  rank: number;
  at: Flat;
}

export interface BridgeData {
  half: number;
  at: Flat;
  /** Height of the deck in centimetres at each point. */
  y: Flat;
}

/** Where the model of a landmark stands, and its raised floors: middle, half sizes and height, all in decimetres. */
export interface MarkData {
  key: string;
  at: Flat;
  /** Turn in 1/1024. */
  yaw: number;
  decks: readonly Flat[];
  /** Place without trees: middle and radius in decimetres. */
  clear?: Flat;
  /** A model from the library, with its foundations: middle and half sizes in decimetres, in its own axes. */
  model?: Model;
  foot?: readonly Flat[];
}

/** Paving of an airfield. Runways and taxiways have a middle line and half a width in decimetres. */
export interface AirfieldData {
  strips: readonly { half: number; at: Flat; runway?: 1 }[];
  aprons: readonly Flat[];
}

export interface PlaceData {
  key: string;
  name: string;
  place: string;
  story: string;
  region: string;
  source: { text: string; url: string };
  half: number;
  /** How far the data reaches beyond the limit of the map. */
  margin: number;
  /** Which way the top of the map looks, in degrees clockwise from north. Missing where that is north. */
  turn?: number;
  /** Ground on a grid of `step` metres around the middle, in centimetres. */
  land: { step: number; n: number; heights: Flat };
  /** Level of the water in centimetres. */
  water: number;
  houses: readonly HouseData[];
  marks?: readonly MarkData[];
  streets: readonly StreetData[];
  bridges: readonly BridgeData[];
  waters: readonly Flat[];
  /** Railings along the water: middle, half length, angle. */
  rails: readonly Flat[];
  /** Lanes of car parks. */
  parking: readonly Flat[];
  lawns: readonly Flat[];
  airfield?: AirfieldData;
  /** Banks of earth on open ground: ends, half width and height in decimetres. */
  banks?: readonly Flat[];
  /** Containers and trucks on open ground: kind, place in decimetres and angle in 1/1024. */
  stores?: readonly Flat[];
  /** The ground is sand and stone. */
  dry?: true;
  /** Distances at which tanks like to fight here, where they differ from those in a town. */
  fight?: readonly [near: number, far: number];
  plazas: readonly Flat[];
  crossings: readonly Flat[];
  tracks: readonly Flat[];
  /** The line on which streetcars run. */
  tram?: TramData;
  /** Traffic lights: place in decimetres and angle. */
  signals: readonly Flat[];
  trees: Flat;
  palms: boolean;
  snow: boolean;
  names: readonly { text: string; at: Flat }[];
  /** Spots in decimetres and 1/1024. */
  spawns: readonly (readonly Flat[])[];
  pairs: readonly (readonly [Flat, Flat])[];
  between: readonly Flat[];
  supplies: readonly Flat[];
  views: Views;
}

/** Half the width of the posts that carry the wire of the streetcars, which tells them from street lamps. */
export const POST = 0.15;
/** Looks of trees in a city. */
export const CityTree = { Oak: 0, Palm: 1 } as const;
/** Half the width of the paved strip that lies along the water. */
export const QUAY = 6;

export const points = (v: Flat): P[] => Array.from({ length: v.length / 2 }, (_, i): P => [v[i * 2]! / 10, v[i * 2 + 1]! / 10]);

/** Calls `fn` for every node of a grid that lies inside an outline. */
export function fillRing(ring: readonly P[], reach: number, step: number, fn: (i: number, j: number) => void): void {
  const side = Math.round((reach * 2) / step) + 1;
  let [lo, hi] = [Infinity, -Infinity];
  for (const [, z] of ring) {
    lo = Math.min(lo, z);
    hi = Math.max(hi, z);
  }
  const j1 = Math.min(side - 1, Math.floor((hi + reach) / step));
  for (let j = Math.max(0, Math.ceil((lo + reach) / step)); j <= j1; j++) {
    const z = j * step - reach;
    const cuts: number[] = [];
    for (let k = 0; k < ring.length; k++) {
      const [ax, az] = ring[k]!;
      const [bx, bz] = ring[(k + 1) % ring.length]!;
      if (az > z !== bz > z) cuts.push(ax + ((bx - ax) * (z - az)) / (bz - az));
    }
    cuts.sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k += 2) {
      const i1 = Math.min(side - 1, Math.floor((cuts[k + 1]! + reach) / step));
      for (let i = Math.max(0, Math.ceil((cuts[k]! + reach) / step)); i <= i1; i++) fn(i, j);
    }
  }
}

const CELL = 2;
/** What lies at each node of the ground. */
const Bed = 1;
const Bridge = 2;
const Street = 4;
/** A track is near. */
const Rail = 8;

/** Heights and streets of a place, worked out once. */
export class Land {
  readonly data: PlaceData;
  readonly reach: number;
  readonly water: number;
  readonly lines: readonly Path[];
  readonly tram: TramLine | null;
  /** Middle lines of all tracks, of trains and of streetcars. */
  readonly rails: readonly { readonly points: readonly P[] }[];
  private readonly side: number;
  private readonly height: Float32Array;
  private readonly flags: Uint8Array;
  /** The same without bridges. */
  private readonly below: Float32Array;

  constructor(data: PlaceData) {
    this.data = data;
    this.water = data.water / 100;
    this.reach = Math.ceil((data.half + data.margin) / CELL) * CELL;
    this.side = this.reach / (CELL / 2) + 1;
    this.height = new Float32Array(this.side * this.side);
    this.flags = new Uint8Array(this.side * this.side);
    this.lines = data.streets.map((s) => ({ surface: 'asphalt' as const, half: s.half / 10, points: points(s.at) }));
    this.tram = data.tram ? new TramLine(data.tram) : null;
    this.rails = [...data.tracks.map((t) => ({ points: points(t) })), ...(this.tram ? [this.tram.there, this.tram.back] : [])];
    this.shape();
    this.below = new Float32Array(this.height);
    this.span();
  }

  /** Calls `fn` for the nodes near a line, with their distance and how far along they are in points. */
  private along(line: readonly P[], wide: number, fn: (o: number, d: number, at: number) => void): void {
    const { reach, side } = this;
    for (let k = 1; k < line.length; k++) {
      const [ax, az] = line[k - 1]!;
      const [bx, bz] = line[k]!;
      const [dx, dz] = [bx - ax, bz - az];
      const len = dx * dx + dz * dz || 1;
      const i1 = Math.min(side - 1, Math.floor((Math.max(ax, bx) + wide + reach) / CELL));
      const j1 = Math.min(side - 1, Math.floor((Math.max(az, bz) + wide + reach) / CELL));
      for (let j = Math.max(0, Math.ceil((Math.min(az, bz) - wide + reach) / CELL)); j <= j1; j++) {
        for (let i = Math.max(0, Math.ceil((Math.min(ax, bx) - wide + reach) / CELL)); i <= i1; i++) {
          const [px, pz] = [i * CELL - reach - ax, j * CELL - reach - az];
          const t = clamp((px * dx + pz * dz) / len, 0, 1);
          const d = Math.sqrt((px - dx * t) ** 2 + (pz - dz * t) ** 2);
          if (d <= wide) fn(j * side + i, d, k - 1 + t);
        }
      }
    }
  }

  private shape(): void {
    const { data, side, reach, height, flags } = this;
    const { step, n, heights } = data.land;
    const edge = ((n - 1) * step) / 2;
    const shore = this.water + 1.3;
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) {
        const u = clamp((i * CELL - reach + edge) / step, 0, n - 1.001);
        const v = clamp((j * CELL - reach + edge) / step, 0, n - 1.001);
        const [a, b] = [Math.floor(u), Math.floor(v)];
        const o = b * n + a;
        const h = lerp(lerp(heights[o]!, heights[o + 1]!, u - a), lerp(heights[o + n]!, heights[o + n + 1]!, u - a), v - b) / 100;
        height[j * side + i] = data.waters.length ? Math.max(h, shore) : h;
      }
    }
    for (const [ax, az, bx, bz, wide, top] of (data.banks ?? []).map((b) => b.map((v) => v / 10))) {
      this.along([[ax!, az!], [bx!, bz!]], wide!, (o, d) => (height[o]! += top! * (1 - smoothstep(wide! * 0.2, wide!, d))));
    }
    for (const l of this.lines) this.along(l.points, l.half, (o) => (flags[o]! |= Street));
    for (const l of this.rails) this.along(l.points, 8, (o) => (flags[o]! |= Rail));
    for (const s of data.airfield?.strips ?? []) this.along(points(s.at), s.half / 10, (o) => (flags[o]! |= Street));
    for (const a of data.airfield?.aprons ?? []) fillRing(points(a), reach, CELL, (i, j) => (flags[j * side + i]! |= Street));
    for (const w of data.waters) {
      const ring = points(w);
      fillRing(ring, reach, CELL, (i, j) => (flags[j * side + i]! |= Bed));
      // So far out that no slope of the ground comes through the wall along the water.
      this.along([...ring, ring[0]!], CELL * 1.45, (o) => (flags[o]! |= Bed));
    }
    for (let o = 0; o < height.length; o++) if (flags[o]! & Bed) height[o] = this.water - 3;
  }

  /** Lays the bridges over it. */
  private span(): void {
    const { data, side, height, flags } = this;
    const best = new Float32Array(side * side).fill(Infinity);
    for (const b of data.bridges) {
      this.along(points(b.at), b.half / 10 + 0.3, (o, d, at) => {
        if (d >= best[o]!) return;
        best[o] = d;
        const k = Math.min(b.y.length - 2, Math.floor(at));
        flags[o] = (flags[o]! & ~Bed) | Bridge | Street;
        height[o] = lerp(b.y[k]!, b.y[k + 1]!, at - k) / 100;
      });
    }
  }

  private flag(x: number, z: number): number {
    const at = (v: number): number => clamp(Math.round((v + this.reach) / CELL), 0, this.side - 1);
    return this.flags[at(z) * this.side + at(x)]!;
  }

  heightAt(x: number, z: number): number {
    return this.read(this.height, x, z);
  }

  /** Height of the ground or river bed below any bridge. */
  under(x: number, z: number): number {
    return this.read(this.below, x, z);
  }

  private read(height: Float32Array, x: number, z: number): number {
    const { side, reach } = this;
    const u = clamp((x + reach) / CELL, 0, side - 1.001);
    const v = clamp((z + reach) / CELL, 0, side - 1.001);
    const i = Math.floor(u);
    const j = Math.floor(v);
    const o = j * side + i;
    return lerp(lerp(height[o]!, height[o + 1]!, u - i), lerp(height[o + side]!, height[o + side + 1]!, u - i), v - j);
  }

  /** How far a point is from the middle of the nearest track, up to 6 m. Beyond that it is Infinity. */
  railGap(x: number, z: number): number {
    if (!(this.flag(x, z) & Rail)) return Infinity;
    const d = Math.min(...this.rails.map((l) => gapTo(l, x, z)));
    return d < 6 ? d : Infinity;
  }

  /** True over open water, but not on a bridge. */
  afloat(x: number, z: number): boolean {
    return (this.flag(x, z) & Bed) !== 0;
  }

  onStreet(x: number, z: number): boolean {
    return (this.flag(x, z) & Street) !== 0;
  }

  onBridge(x: number, z: number): boolean {
    return (this.flag(x, z) & Bridge) !== 0;
  }
}

/** A place with its ground at hand. */
export interface PlacePlan extends Plan {
  land(): Land;
}
export const isPlace = (p: Plan): p is PlacePlan => 'land' in p;

const spot = (v: Flat): Spot => ({ x: v[0]! / 10, z: v[1]! / 10, yaw: v[2]! / 1024 });

class PlaceLayout extends LotLayout {
  private readonly land: Land;

  constructor(w: World, seed: number, land: Land) {
    super(w, seed);
    this.land = land;
  }

  /** Nothing is put on the tracks of trains and streetcars. */
  protected override free(x: number, z: number, r: number): boolean {
    return super.free(x, z, r) && this.land.railGap(x, z) >= r + 1.5;
  }

  run(): void {
    const { w, land } = this;
    const { half } = w;
    const rails = land.rails.map((l): Path => ({ surface: 'rail', half: 1.35, points: l.points as P[] }));
    for (const l of [...land.lines, ...rails]) {
      // Only what lies on the map counts for the match.
      let open: P[] = [];
      const close = (): void => {
        if (open.length > 1) w.paths.push({ ...l, points: open });
        open = [];
      };
      for (const p of l.points) {
        if (Math.abs(p[0]) < half + 4 && Math.abs(p[1]) < half + 4) open.push(p);
        else close();
      }
      close();
    }
    this.edges();
    this.waterside();
    land.data.houses.forEach((h, i) => {
      if (!h.far) this.house(h, i);
    });
    for (const [x, z, yaw] of land.data.signals) {
      const p = [x! / 10, z! / 10] as const;
      if (this.inside(...p, 6) && this.free(...p, 0.5)) this.add(Kind.Signal, ...p, 0.14, 0.14, 5.5, { yaw: yaw! / 1024 });
    }
    this.wires();
    this.streets();
    this.parking();
    this.stores();
    this.greens();
    this.sites();
  }

  private inside(x: number, z: number, pad: number): boolean {
    return Math.abs(x) < this.w.half - pad && Math.abs(z) < this.w.half - pad;
  }

  private edges(): void {
    const { half, plan } = this.w;
    const n = Math.ceil(half / 14.4);
    const wide = half / n;
    for (let i = 0; i < n; i++) {
      const m = -half + wide * (2 * i + 1);
      for (const side of [-1, 1]) {
        this.add(Kind.Edge, m, side * (half + 5), wide + 0.4, 5, 24, { y0: plan.height(m, side * half) - 6 });
        this.add(Kind.Edge, side * (half + 5), m, 5, wide + 0.4, 24, { y0: plan.height(side * half, m) - 6 });
      }
    }
  }

  /** Railings along the water and on both sides of every bridge. */
  private waterside(): void {
    const { data } = this.land;
    for (const mark of data.marks ?? []) for (const [x, z, hx, hz, h] of mark.decks) {
      if (this.inside(x! / 10, z! / 10, 0)) this.add(Kind.Parapet, x! / 10, z! / 10, hx! / 10, hz! / 10, h! / 10, { yaw: mark.yaw / 1024 });
    }
    for (const [x, z, l, yaw] of data.rails) this.add(Kind.Parapet, x! / 10, z! / 10, 0.2, l! / 10, 1.1, { yaw: yaw! / 1024 });
    for (const b of data.bridges) {
      const line = points(b.at);
      const out = b.half / 10 - 0.35;
      for (const side of [-1, 1]) {
        for (let i = 0; i + 1 < line.length; i += 2) {
          const [p, q] = [line[i]!, line[Math.min(line.length - 1, i + 2)]!];
          const [dx, dz] = [q[0] - p[0], q[1] - p[1]];
          const len = Math.sqrt(dx * dx + dz * dz);
          const x = snap((p[0] + q[0]) / 2 + ((dz * side) / len) * out);
          const z = snap((p[1] + q[1]) / 2 - ((dx * side) / len) * out);
          if (this.inside(x, z, 0)) this.add(Kind.Parapet, x, z, 0.3, len / 2 + 0.1, 1.2, { yaw: heading(dx, dz), y0: (b.y[i]! + b.y[Math.min(b.y.length - 1, i + 2)]!) / 200 - 0.3 });
        }
      }
    }
  }

  private house(h: HouseData, index: number): void {
    const { w } = this;
    const r = this.rng;
    const yaw = h.yaw / 1024;
    const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
    const seed = hashInt(index, 55);
    const boxes = h.boxes.map(([x, z, hx, hz, high]) => ({ x: x! / 10, z: z! / 10, hx: hx! / 10, hz: hz! / 10, high: (high ?? h.tall) / 10 }));
    // The whole house as one box in its own frame.
    let [a0, a1, c0, c1] = [Infinity, -Infinity, Infinity, -Infinity];
    let y = Infinity;
    for (const b of boxes) {
      const [a, c] = [b.x * cos - b.z * sin, b.x * sin + b.z * cos];
      a0 = Math.min(a0, a - b.hx);
      a1 = Math.max(a1, a + b.hx);
      c0 = Math.min(c0, c - b.hz);
      c1 = Math.max(c1, c + b.hz);
      y = Math.min(y, this.lowest(b.x, b.z, b.hx, b.hz, sin, cos));
    }
    const [a, c] = [(a0 + a1) / 2, (c0 + c1) / 2];
    const tall = h.tall / 10;
    if (h.weak && r.chance(0.07)) {
      // Fell before the match.
      for (const b of boxes) w.mounds.push({ x: b.x, z: b.z, hx: b.hx + 1.4, hz: b.hz + 1.4, sin, cos, h: r.range(1.4, 2.3), building: -1 });
      if (r.chance(0.5)) w.fires.push({ x: boxes[0]!.x, z: boxes[0]!.z, size: r.range(0.9, 1.7) });
      return;
    }
    const b: Building = {
      id: w.buildings.length, style: h.style, x: a * cos + c * sin, z: -a * sin + c * cos, hx: (a1 - a0) / 2, hz: (c1 - c0) / 2, yaw, sin, cos, y, h: tall, eaves: tall, wear: 0,
      hollow: false, first: w.solids.length, count: boxes.length, front: 0, look: index + 1, seed, mound: h.weak ? w.mounds.length : -1,
    };
    w.buildings.push(b);
    for (const s of boxes) {
      this.add(h.weak ? Kind.Collapse : Kind.Mass, s.x, s.z, s.hx, s.hz, s.high + 1, { yaw, y0: y - 1, building: b.id });
      if (h.weak) w.mounds.push({ x: s.x, z: s.z, hx: s.hx + 1.5, hz: s.hz + 1.5, sin, cos, h: clamp(tall * 0.13, 0.8, 2.4), building: b.id });
    }
  }

  private loose(kind: Kind, x: number, z: number, hx: number, hz: number, h: number, yaw: number): Solid {
    return this.add(kind, snap(x), snap(z), hx, hz, h, { yaw: Math.round(yaw * 1024) / 1024 });
  }

  private streets(): void {
    const r = this.rng;
    const { land, w } = this;
    land.data.streets.forEach((s, n) => {
      if (!s.rank) return;
      const { points: line, half } = land.lines[n]!;
      const beside = (i: number, off: number): { x: number; z: number; yaw: number } => {
        const [ax, az] = line[Math.max(0, i - 1)]!;
        const [bx, bz] = line[Math.min(line.length - 1, i + 1)]!;
        const len = Math.sqrt((bx - ax) ** 2 + (bz - az) ** 2) || 1;
        return { x: line[i]![0] + ((bz - az) / len) * off, z: line[i]![1] - ((bx - ax) / len) * off, yaw: heading(bx - ax, bz - az) };
      };
      let side = 1;
      for (let i = 3; i < line.length - 2; i += 9) {
        side = -side;
        const p = beside(i, side * (half + 0.9));
        if (!this.inside(p.x, p.z, 4) || land.onStreet(p.x, p.z) || land.afloat(p.x, p.z) || !this.free(p.x, p.z, 0.7)) continue;
        this.loose(Kind.Lamp, p.x, p.z, 0.14, 0.14, 8, p.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2));
        const q = beside(i + 2, -side * (half + 1.5));
        if (s.rank > 1 && r.chance(0.6) && this.inside(q.x, q.z, 4) && !land.onStreet(q.x, q.z) && !land.afloat(q.x, q.z)) this.tree(q.x, q.z, 1.2);
      }
      for (let t = r.range(3, 9); t < line.length - 3; t += r.range(4, 10)) {
        const i = Math.floor(t);
        const roll = r.next();
        const p = beside(i, (r.chance(0.5) ? 1 : -1) * (half - 1.3 - r.range(0, half > 5.6 ? 2.6 : 0.3)));
        const yaw = p.yaw + (r.chance(0.5) ? Math.PI : 0) + r.range(-0.35, 0.35) * (r.chance(0.3) ? 3 : 0.4);
        if (r.chance(0.3) || !this.inside(p.x, p.z, 6) || !this.free(p.x, p.z, 2.6)) continue;
        if (roll < 0.62) this.loose(Kind.Car, p.x, p.z, 0.92, 2.25, 1.45, yaw);
        else if (roll < 0.77) this.loose(Kind.Van, p.x, p.z, 1.02, 2.7, 2.2, yaw);
        else if (roll < 0.86) this.loose(Kind.Humvee, p.x, p.z, 1.08, 2.29, 1.85, yaw);
        else if (roll < 0.9 && half > 5.6) this.loose(Kind.Bus, p.x, p.z, 1.3, 5.6, 3, p.yaw);
        else if (roll < 0.92 && half > 5.6) this.loose(Kind.Tanker, p.x, p.z, 1.3, 5, 3.1, p.yaw);
        else this.loose(Kind.Barrier, p.x, p.z, 1.6, 0.4, 0.95, yaw + 1.3);
        if (r.chance(0.08)) w.fires.push({ x: p.x + r.range(-1, 1), z: p.z + r.range(-1, 1), size: r.range(0.7, 1.5) });
      }
    });
  }

  /** Posts that carry the wire over the streetcar tracks. */
  private wires(): void {
    const { land } = this;
    if (!land.tram) return;
    const { points: line } = land.tram.there;
    let last = -Infinity;
    for (let i = 2; i < line.length - 2; i++) {
      if (i - last < 9) continue;
      const [ax, az] = line[i - 1]!;
      const [bx, bz] = line[i + 1]!;
      const len = Math.sqrt((bx - ax) ** 2 + (bz - az) ** 2) || 1;
      for (const off of [2.7, -2.7, 3.3, -3.3]) {
        const x = line[i]![0] + ((bz - az) / len) * off;
        const z = line[i]![1] - ((bx - ax) / len) * off;
        if (!this.inside(x, z, 2) || land.onStreet(x, z) || land.afloat(x, z) || !this.free(x, z, 0.4)) continue;
        this.loose(Kind.Lamp, x, z, POST, POST, 6.6, heading(-(bz - az) * off, (bx - ax) * off));
        last = i;
        break;
      }
    }
  }

  /** Cars left in the car parks. */
  private parking(): void {
    const r = this.rng;
    for (const lane of this.land.data.parking) {
      const line = points(lane);
      for (let i = 1; i < line.length; i++) {
        const [ax, az] = line[i - 1]!;
        const [bx, bz] = line[i]!;
        const len = Math.sqrt((bx - ax) ** 2 + (bz - az) ** 2);
        if (len < 2) continue;
        for (const side of [-1, 1]) {
          if (!r.chance(0.42)) continue;
          const x = (ax + bx) / 2 + (((bz - az) * side) / len) * 5.6;
          const z = (az + bz) / 2 - (((bx - ax) * side) / len) * 5.6;
          if (!this.inside(x, z, 6) || this.land.onStreet(x, z) || this.land.afloat(x, z) || !this.free(x, z, 1.5)) continue;
          const yaw = heading(bz - az, ax - bx) + (r.chance(0.5) ? Math.PI : 0) + r.range(-0.06, 0.06);
          if (r.chance(0.84)) this.loose(Kind.Car, x, z, 0.92, 2.25, 1.45, yaw);
          else this.loose(Kind.Van, x, z, 1.02, 2.7, 2.2, yaw);
        }
      }
    }
  }

  private stores(): void {
    for (const [kind, x, z, yaw] of this.land.data.stores ?? []) {
      const p = [x! / 10, z! / 10] as const;
      if (!this.free(...p, 1.2)) continue;
      if (kind === Kind.Container) this.loose(Kind.Container, ...p, 1.22, 3.03, 2.6, yaw! / 1024);
      else this.loose(Kind.Tanker, ...p, 1.3, 5, 3.1, yaw! / 1024);
    }
  }

  private tree(x: number, z: number, room: number): void {
    const r = this.rng;
    if (!this.free(x, z, room)) return;
    for (const { clear: c } of this.land.data.marks ?? []) if (c && Math.hypot(x - c[0]! / 10, z - c[1]! / 10) < c[2]! / 10) return;
    const palm = this.land.data.palms && r.chance(0.55);
    const s = this.loose(Kind.Tree, x, z, 0.3, 0.3, palm ? r.range(7, 11) : r.range(6, 10), r.range(0, 6.2));
    s.variant = (s.variant & 4095) | ((palm ? CityTree.Palm : CityTree.Oak) << 12);
  }

  private greens(): void {
    const { land } = this;
    for (const [x, z] of points(land.data.trees)) if (this.inside(x, z, 4) && !land.onStreet(x, z) && !land.afloat(x, z)) this.tree(x, z, 1);
  }

  private sites(): void {
    const { w, rng } = this;
    const { data } = this.land;
    const far = (p: Spot, metres: number): boolean => w.commandSites.every((o) => Math.hypot(p.x - o.x, p.z - o.z) > metres);
    const order = rng.shuffle(data.pairs.map((q) => q.map(spot)));
    w.commandSites.push(...order[0]!);
    w.commandSites.push(...order.slice(1).find((q) => q.every((p) => far(p, 62)))!);
    w.commandSites.push(rng.shuffle(data.between.map(spot)).find((p) => far(p, 50))!);
    for (const [x, z, type] of data.supplies) w.supplies.push({ x: x! / 10, z: z! / 10, type: type as 0 | 1 });
    data.spawns.forEach((team, i) => w.spawns[i as 0 | 1].push(...team.map(spot)));
    this.clearSpots();
  }
}

/** Turns the data of a place into a map. */
export function placePlan(id: MapId, data: PlaceData): PlacePlan {
  let made: Land | null = null;
  const land = (): Land => (made ??= new Land(data));
  const water = data.water / 100;
  return {
    id,
    half: data.half,
    ...(data.turn && { turn: (data.turn * Math.PI) / 180 }),
    sky: { time: Time.Day, weather: Weather.Clear },
    weathers: climate({ snow: data.snow }),
    fight: data.fight ?? [80, 200],
    source: data.source,
    names: data.names.map((n): PlaceName => ({ text: n.text, points: points(n.at) })),
    key: data.key,
    name: data.name,
    place: data.place,
    story: data.story,
    views: data.views,
    land,
    height: (x, z) => land().heightAt(x, z),
    deep: (x, z, y) => y < water - 0.6 && land().afloat(x, z),
    rough: (x, z) => (land().onStreet(x, z) ? 0 : 1),
    wet: (x, y, z) => y < water + 0.4 && land().afloat(x, z),
    covered: () => false,
    tram: () => land().tram,
    build: (w) => new PlaceLayout(w, hashInt(w.seed, 813), land()).run(),
  };
}
