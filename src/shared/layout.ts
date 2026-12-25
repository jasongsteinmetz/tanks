// What a map has to bring with it, and the tools that all maps are built with.

import type { MapId } from './config.ts';
import { Rng } from './math.ts';
import type { Sky, Weather } from './sky.ts';
import { Kind, type Solid, type Spot } from './things.ts';
import type { TramLine } from './tram.ts';
import type { World } from './world.ts';

/** Good places to look from, for the menu and for prepared scenes. */
export interface Views {
  /** The tank parked behind the menus. */
  menu: Spot;
  /** In the middle of the map. */
  street: Spot;
  /** With a long clear line ahead. */
  open: Spot;
  /** High up, looking over the map. */
  hill: Spot;
}

/** A name on the large map. Streets carry it along their course. */
export interface PlaceName {
  text: string;
  points: readonly (readonly [number, number])[];
}

/** One playable map. The world asks it about the ground and lets it build everything else. */
export interface Plan {
  id: MapId;
  /** Short name in addresses and tools. */
  key: string;
  /** Name on buttons, and what the place itself is called. */
  name: string;
  place: string;
  /** Line on the start screen. */
  story: string;
  views: Views;
  /** Where the plan of a real place comes from. */
  source?: { text: string; url: string };
  /** Names for the large map: of streets, with their course, and of places. */
  names?: readonly PlaceName[];
  /** The usual time of day and weather, and the kinds of weather to choose from. */
  sky: Sky;
  weathers: readonly Weather[];
  /** Sand lies on everything, and the ground is never wet for long. */
  dry?: boolean;
  /** Distances at which tanks like to fight here, in metres. */
  fight: readonly [near: number, far: number];
  /** Half the side of the square that can be played on, in metres. */
  half: number;
  /** Which way the top of the map looks, clockwise from north. Missing where that is north. */
  turn?: number;
  /** Ground without decks or fallen buildings. */
  height(x: number, z: number): number;
  /** True when a tank at this height would drown. */
  deep(x: number, z: number, y: number): boolean;
  /** What a route pays on top for bad ground. */
  rough(x: number, z: number): number;
  /** True when a shell that comes down here falls into water. */
  wet(x: number, y: number, z: number): boolean;
  /** True under something other than a building that keeps the rain off. */
  covered(x: number, y: number, z: number): boolean;
  /** The line on which streetcars run, if there is one. */
  tram?(): TramLine | null;
  /** Puts everything into an empty world. */
  build(w: World): void;
}

export class Layout {
  protected readonly w: World;
  protected readonly rng: Rng;

  constructor(w: World, seed: number) {
    this.w = w;
    this.rng = new Rng(seed);
  }

  protected add(kind: Kind, x: number, z: number, hx: number, hz: number, h: number, opt: { yaw?: number; y0?: number; building?: number } = {}): Solid {
    const yaw = opt.yaw ?? 0;
    const y0 = opt.y0 ?? this.w.plan.height(x, z) - 0.3;
    const s: Solid = {
      id: this.w.solids.length, kind, x, z, hx, hz, yaw, sin: Math.sin(yaw), cos: Math.cos(yaw),
      y0, y1: (opt.y0 ?? y0 + 0.3) + h, building: opt.building ?? -1, variant: this.rng.int(65536),
    };
    this.w.solids.push(s);
    return s;
  }

  /** Lowest ground under a turned rectangle. */
  protected lowest(x: number, z: number, hx: number, hz: number, sin = 0, cos = 1): number {
    const { plan } = this.w;
    const at = (a: number, b: number): number => plan.height(x + a * hx * cos + b * hz * sin, z - a * hx * sin + b * hz * cos);
    return Math.min(at(-1, -1), at(1, -1), at(-1, 1), at(1, 1), plan.height(x, z));
  }

  /** True when no solid placed so far stands within r of a point. */
  protected free(x: number, z: number, r: number): boolean {
    for (const s of this.w.solids) {
      const dx = x - s.x;
      const dz = z - s.z;
      const lx = Math.abs(dx * s.cos - dz * s.sin) - s.hx;
      const lz = Math.abs(dx * s.sin + dz * s.cos) - s.hz;
      if (lx < r && lz < r) return false;
    }
    return true;
  }

  /** Buries loose things that would stand in the way of a tank as it appears. */
  protected clearSpots(): void {
    const { w } = this;
    const spots = [...w.spawns[0], ...w.spawns[1], ...w.commandSites];
    const cleared = (s: Solid): boolean => s.building < 0 && s.kind >= Kind.Car && s.kind !== Kind.Parapet && s.kind !== Kind.Pillar && s.kind !== Kind.Edge && spots.some((p) => Math.hypot(p.x - s.x, p.z - s.z) < 8);
    for (const s of w.solids) {
      if (!cleared(s)) continue;
      s.y0 = -60;
      s.y1 = -59;
    }
  }
}
