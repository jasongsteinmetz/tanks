// Houses with steep roofs, as solids that tanks and shells meet. The village and the old town share them.

import { Layout } from './layout.ts';
import { clamp } from './math.ts';
import { type Building, Kind, type Solid, Style } from './things.ts';

/** Positions and angles are rounded, so that every browser builds exactly the same village. */
export const snap = (v: number): number => Math.round(v * 64) / 64;
export const heading = (dx: number, dz: number): number => Math.round(Math.atan2(dx, dz) * 1024) / 1024;

/** Kinds of trees, lowest four bits of the look of a tree. */
export const Wood = { Linden: 0, Apple: 1, Spruce: 2, Poplar: 3, Burnt: 4 } as const;
/** Looks of things that come in several forms. */
export const Look = { GardenWall: 0, StoneWall: 1, Ruin: 2, Rails: 0, Pickets: 1, Graves: 2, Posts: 3, Fountain: 0, Memorial: 1, Well: 2 } as const;
/** The look is kept in the top bits of a solid's variant. */
export const lookOf = (s: Solid): number => s.variant >> 12;

/** Where a building stands. Its ridge runs along its own z, and its front is the gable (+z) or the long side (+x). */
export interface Lot {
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
  /** Number of a house that is drawn after the real one, or 0. The war has spared those. */
  look: number;
}

export function lot(style: Style, x: number, z: number, hx: number, hz: number, yaw: number, front: 0 | 1, eaves: number, opt: Partial<Lot> = {}): Lot {
  return { style, x: snap(x), z: snap(z), hx: snap(hx), hz: snap(hz), yaw, sin: Math.sin(yaw), cos: Math.cos(yaw), front, eaves, rise: hx * 1.15, hollow: false, keep: false, look: 0, ...opt };
}

export abstract class LotLayout extends Layout {
  /** Adds a loose thing with one of its looks. */
  protected put(kind: Kind, look: number, x: number, z: number, hx: number, hz: number, h: number, yaw = 0, y0?: number): Solid {
    const s = this.add(kind, snap(x), snap(z), hx, hz, h, { yaw: Math.round(yaw * 1024) / 1024, y0 });
    s.variant = (s.variant & 4095) | (look << 12);
    return s;
  }

  protected lot(l: Lot): void {
    const r = this.rng;
    const roll = r.next();
    if (l.look) {
      this.building(l, 0);
      return;
    }
    if (!l.keep && roll < 0.1) return this.rubble(l);
    const wear = l.keep || !l.hollow ? (roll < 0.6 ? 0 : 1) : roll < 0.29 ? 2 : roll < 0.58 ? 1 : 0;
    this.building(l, wear);
    if (wear === 2 && r.chance(0.34)) this.w.fires.push({ x: l.x + r.range(-1.5, 1.5), z: l.z + r.range(-1.5, 1.5), size: r.range(0.9, 1.6) });
  }

  protected building(l: Lot, wear: Building['wear']): Building {
    const { w } = this;
    const y = this.lowest(l.x, l.z, l.hx, l.hz, l.sin, l.cos);
    const b: Building = {
      id: w.buildings.length, style: l.style, x: l.x, z: l.z, hx: l.hx, hz: l.hz, yaw: l.yaw, sin: l.sin, cos: l.cos, y, h: l.eaves + l.rise, eaves: l.eaves, wear,
      hollow: l.hollow, first: w.solids.length, count: 0, front: l.front, look: l.look, seed: this.rng.int(1 << 30), mound: w.mounds.length,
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
    return b;
  }

  /** A house that fell before the match: a heap to climb, and a corner that still stands. */
  protected rubble(l: Lot): void {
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
}
