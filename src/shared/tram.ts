// Streetcars that run on real tracks. A streetcar is a solid that moves: its place follows from
// the last change of its speed, so players only hear about those changes and still agree on
// where it is at every moment.

import { DT, TICK_RATE } from './config.ts';
import { clamp } from './math.ts';
import type { Solid } from './things.ts';

export type P = readonly [number, number];

/** Tracks of a line, out and back. They share the single-track parts. All in decimetres. */
export interface TramData {
  /** From the edge of the map to the terminus, and the way back. */
  there: readonly number[];
  back: readonly number[];
  /** Single-track parts: from and to on the way there, and then on the way back. */
  single: readonly (readonly number[])[];
  /** Stops on the way there and on the way back. */
  stops: readonly { name: string; there: number; back: number }[];
}

/** Half the width, length and the height of a streetcar: 8 feet 6 inches by 46 feet by 12 and a half feet. */
export const TRAM = { hx: 1.3, hz: 7, h: 3.8, truck: 3.6 } as const;
/** How far from the end of the track the middle of a streetcar stops. */
const TAIL = 8;
export const TRAMS = 2;

/** Speed from one moment on: it changes evenly until it reaches the goal. */
export interface Run {
  /** Tick at which this began. */
  t: number;
  /** Metres along the line at that moment. */
  u: number;
  v: number;
  goal: number;
  /** Change of speed in m/s², always positive. */
  a: number;
  /** Rings its bell. */
  bell?: 1;
}

/** Where a streetcar is on its way, and how fast it goes. */
export function follow(r: Run, tick: number): { u: number; v: number } {
  const t = Math.max(0, (tick - r.t) * DT);
  const need = r.a > 0 ? Math.abs(r.goal - r.v) / r.a : 0;
  const sign = Math.sign(r.goal - r.v);
  const k = Math.min(t, need);
  return { u: r.u + r.v * k + (sign * r.a * k * k) / 2 + r.goal * (t - k), v: t >= need ? r.goal : r.v + sign * r.a * t };
}

interface Rail {
  points: P[];
  /** Metres from the start to each point. */
  far: number[];
  length: number;
}

function rail(data: readonly number[]): Rail {
  const points = Array.from({ length: data.length / 2 }, (_, i): P => [data[i * 2]! / 10, data[i * 2 + 1]! / 10]);
  const far = [0];
  for (let i = 1; i < points.length; i++) far.push(far[i - 1]! + Math.sqrt((points[i]![0] - points[i - 1]![0]) ** 2 + (points[i]![1] - points[i - 1]![1]) ** 2));
  return { points, far, length: far.at(-1)! };
}

function on(r: Rail, s: number): P {
  let lo = 0;
  let hi = r.points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (r.far[mid]! <= s) lo = mid;
    else hi = mid;
  }
  // Past the ends the track goes straight on.
  const k = (s - r.far[lo]!) / (r.far[hi]! - r.far[lo]! || 1);
  const [a, b] = [r.points[lo]!, r.points[hi]!];
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

/** How far a point is from a line. */
export function gapTo({ points }: { readonly points: readonly P[] }, x: number, z: number): number {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1]!, points[i]!];
    const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
    const t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
    best = Math.min(best, (x - a[0] - dx * t) ** 2 + (z - a[1] - dz * t) ** 2);
  }
  return Math.sqrt(best);
}

export interface TramPose {
  x: number;
  z: number;
  /** Direction of the front, which stays the same end when the streetcar goes back. */
  yaw: number;
  /** Where its two trucks stand. */
  front: P;
  rear: P;
  /** True on the way back, when the rear end leads. */
  back: boolean;
  /** Out of sight beyond the end of the line. */
  away: boolean;
}

/** The way of all streetcars: in from the edge, to the terminus and out again. */
export class TramLine {
  readonly there: Rail;
  readonly back: Rail;
  /** Where the terminus is on the way, and how long the way is. */
  readonly turn: number;
  readonly length: number;
  /** Places to stop at along the way. */
  readonly stops: number[];
  /** Single-track parts along the way: where to wait before them, and where they are free again. */
  readonly single: { from: number; to: number; hold: number; clear: number }[][];
  /** Highest speed at every third metre. */
  private readonly limits: number[] = [];

  constructor(data: TramData) {
    this.there = rail(data.there);
    this.back = rail(data.back);
    this.turn = this.there.length - TAIL;
    this.length = this.turn + this.back.length - TAIL;
    const home = (s: number): number => this.turn + s / 10 - TAIL;
    this.stops = [...data.stops.map((s) => s.there / 10), this.turn, ...data.stops.map((s) => home(s.back))].sort((a, b) => a - b);
    // Side by side, two streetcars need this much room between the tracks.
    const apart = (u: number, step: number): number => {
      for (let k = 0; k < 60; k += 2) {
        const v = u + step * k;
        if (v < 0 || v > this.length || (v - this.turn) * (u - this.turn) < 0) break;
        const { x, z } = this.at(v);
        if (gapTo(v >= this.turn ? this.there : this.back, x, z) > 3.1) return v + step * (TRAM.hz + 1.5);
      }
      return u + step * 24;
    };
    const part = (from: number, to: number): { from: number; to: number; hold: number; clear: number } => ({ from, to, hold: apart(from, -1), clear: apart(to, 1) });
    this.single = data.single.map(([a, b, c, d]) => [part(a! / 10, b! / 10), part(home(c!), home(d!))]);
    for (let u = 0; u <= this.length + 3; u += 3) {
      const [a, b, c] = [this.at(u - 6), this.at(u), this.at(u + 6)];
      const bend = Math.abs(Math.sin(Math.atan2(b.x - a.x, b.z - a.z) - Math.atan2(c.x - b.x, c.z - b.z)));
      const r = 6 / Math.max(bend, 1e-3);
      this.limits.push(this.turned(u) ? 7.5 : clamp(Math.sqrt(0.9 * r), 2.2, 7.5));
    }
  }

  private turned(u: number): boolean {
    return Math.abs(u - this.turn) < 7;
  }

  limit(u: number): number {
    return this.limits[clamp(Math.round(u / 3), 0, this.limits.length - 1)]!;
  }

  at(u: number): TramPose {
    const back = u >= this.turn;
    const r = back ? this.back : this.there;
    const s = back ? u - this.turn + TAIL : u;
    const lead = on(r, s + TRAM.truck);
    const trail = on(r, s - TRAM.truck);
    const [front, rear] = back ? [trail, lead] : [lead, trail];
    return { x: (front[0] + rear[0]) / 2, z: (front[1] + rear[1]) / 2, yaw: Math.atan2(front[0] - rear[0], front[1] - rear[1]), front, rear, back, away: u < 0.5 || u > this.length - 0.5 };
  }

  /** How far a point is from the tracks. */
  gap(x: number, z: number): number {
    return Math.min(gapTo(this.there, x, z), gapTo(this.back, x, z));
  }
}

/** Puts the solid of a streetcar where it is on its way. */
export function placeTram(s: Solid, line: TramLine, u: number, height: (x: number, z: number) => number): void {
  const p = line.at(u);
  s.x = p.x;
  s.z = p.z;
  s.yaw = p.yaw;
  s.sin = Math.sin(p.yaw);
  s.cos = Math.cos(p.yaw);
  const y = p.away ? -60 : (height(...p.front) + height(...p.rear)) / 2;
  s.y0 = y - 0.2;
  s.y1 = y + TRAM.h;
}

/** Where the streetcars are when a match begins: one at the terminus, one on its way in. */
export const firstRuns = (line: TramLine): Run[] => Array.from({ length: TRAMS }, (_, i) => ({ t: 0, u: i ? 0 : line.turn, v: 0, goal: 0, a: 1 }));

/** Something that a streetcar must not run into: its middle and half its size. */
export interface Block {
  x: number;
  z: number;
  r: number;
}

const COMFORT = 1.1;
const HARD = 3.5;
/** Ticks between two looks at the track. */
const LOOK = 4;

/** Drives the streetcars of a match. */
export class Motormen {
  readonly runs: Run[];
  private readonly line: TramLine;
  /** Tick before which each one waits, and the stop that it left last. */
  private readonly wait: number[];
  private readonly left: number[];
  /** Which streetcar has each single-track part to itself, or -1. */
  private readonly owner: number[];

  constructor(line: TramLine) {
    this.line = line;
    this.runs = firstRuns(line);
    this.wait = [12 * TICK_RATE, 5 * TICK_RATE];
    this.left = [line.turn, 0];
    this.owner = line.single.map((list) => (list.some((p) => line.turn >= p.from - 1 && line.turn <= p.to + 1) ? 0 : -1));
  }

  /** Looks ahead for one streetcar. Returns its new course, or null when it goes on as before. */
  step(i: number, tick: number, blocks: readonly Block[]): Run | null {
    if ((tick + i * 2) % LOOK) return null;
    const { line } = this;
    const now = follow(this.runs[i]!, tick);
    const { v } = now;
    let { u } = now;
    if (v === 0 && tick < this.wait[i]!) return null;
    if (v < 0.01 && u > line.length - 1) {
      // Comes in again from the edge.
      u = 0;
      this.left[i] = 0;
      return this.set(i, { t: tick, u, v: 0, goal: 0, a: 1 }, 14);
    }
    line.single.forEach((list, k) => {
      if (this.owner[k] === i && !list.some((p) => u > p.hold - 12 && u < p.clear)) this.owner[k] = -1;
    });
    const stop = line.stops.find((s) => s > this.left[i]! + 0.5) ?? line.length;
    if (v < 0.01 && Math.abs(stop - u) < 0.7) {
      this.left[i] = stop;
      return stop === line.length ? null : this.set(i, { t: tick, u, v: 0, goal: 0, a: 1 }, stop === line.turn ? 15 : 8);
    }
    /** Slowest speed that keeps every limit ahead, and the braking that it takes. */
    let best = line.limit(u);
    let need = v > best + 0.3 ? COMFORT : 0;
    let to = best;
    let sudden = false;
    const mind = (d: number, speed: number, hard = false): void => {
      const room = Math.max(0.05, d);
      const a = (v * v - speed * speed) / (2 * room);
      if (a > need) [need, to, sudden] = [a, speed, hard];
      // Leave room to get faster first and to brake again.
      best = Math.min(best, Math.sqrt(speed * speed + 2 * COMFORT * 0.8 * Math.max(0, d - v * 0.4)));
    };
    mind(stop - u, 0);
    for (let k = 3; k < 36; k += 3) mind(k, line.limit(u + k));
    line.single.forEach((list, k) => {
      for (const p of list) {
        const d = p.hold - u;
        if (d < -4 || d > 34 || this.owner[k] === i) continue;
        if (this.owner[k] === -1) this.owner[k] = i;
        else mind(d, 0);
      }
    });
    const end = u < line.turn ? line.turn : line.length;
    scan: for (let d = 0; d < 34 && u + d < end + 6; d += 1.5) {
      const p = line.at(Math.min(u + d, end - 0.01));
      const [x, z] = p.back ? p.rear : p.front;
      for (const b of blocks) {
        if ((b.x - x) ** 2 + (b.z - z) ** 2 > (b.r + 1.5) ** 2) continue;
        mind(d - (TRAM.hz - TRAM.truck) - 2.5, 0, true);
        break scan;
      }
    }
    if (need > COMFORT * 0.85) {
      const a = Math.min(need, HARD);
      const run = this.runs[i]!;
      if (v > 0 && (run.goal !== to || Math.abs(run.a - a) > 0.25 || run.goal > run.v)) return this.set(i, { t: tick, u, v, goal: to, a, ...(sudden ? { bell: 1 as const } : {}) });
      return null;
    }
    // Creeps the last bit when it stopped short.
    const goal = best < 1 ? (stop - u > 0.7 && best > 0.75 ? 1 : 0) : Math.floor(best * 2) / 2;
    const settled = v === this.runs[i]!.goal;
    if (settled && goal > v + 0.4) return this.set(i, { t: tick, u, v, goal, a: 0.9, ...(v === 0 ? { bell: 1 as const } : {}) });
    return null;
  }

  /** Stops a streetcar for good where it was hit. */
  wreck(i: number, tick: number): Run {
    return this.set(i, { t: tick, u: follow(this.runs[i]!, tick).u, v: 0, goal: 0, a: 1 }, Infinity)!;
  }

  private set(i: number, run: Run, wait = 0): Run {
    this.runs[i] = { ...run, u: Math.round(run.u * 1000) / 1000, v: Math.round(run.v * 1000) / 1000, a: Math.max(0.05, Math.round(run.a * 1000) / 1000) };
    if (wait) this.wait[i] = run.t + wait * TICK_RATE;
    return this.runs[i]!;
  }
}
