// Finished landmarks, one file for each, tied to the real building. Every map that covers the spot
// uses them again, so nothing is paid for twice.

import { appendFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Model } from '../shared/shapes.ts';
import type { Firm } from './solids.ts';

export interface Entry {
  /** Number in Wikidata. */
  id: string;
  name: string;
  /** Where the middle of the model stands. */
  lat: number;
  lon: number;
  /** Angle of its axes on a map with north at the top, in 1/1024. */
  yaw: number;
  /** Building in OpenStreetMap that it replaces, if the map data has one. */
  osm?: string;
  /** In how many languages Wikipedia writes about it. The best known come first. */
  links: number;
  /** A column, an obelisk or another monument, and not a building. */
  monument?: true;
  model: Model;
  firm: Firm;
  made: string;
  usd: number;
  seconds: number;
  /** How often Claude looked at pictures of it and improved it. */
  looks: number;
}

/** What was decided about a place, so that it is not asked again. */
export interface Verdict {
  name: string;
  /** From 0 to 10. */
  score: number;
  why: string;
  /** Tries that led to nothing. */
  failed?: number;
}

export interface Cost {
  at: string;
  what: 'choice' | 'model';
  id?: string;
  name?: string;
  ok: boolean;
  usd: number;
  seconds: number;
  notes?: string;
}

/** Landmarks on one map. The best monument is always one of them. */
export const MOST = 7;
/** Dollars that new landmarks may cost for one map. */
export const BUDGET = 5;
/** Below this score a place is not worth a model. */
export const WORTH = 6;
const METRES = 111_320;

const write = async (path: string, text: string): Promise<void> => {
  await writeFile(`${path}.part`, text);
  await rename(`${path}.part`, path);
};

export class Library {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  async entries(): Promise<Entry[]> {
    const names = await readdir(this.dir).catch(() => []);
    const all = await Promise.all(names.filter((n) => /^Q\d+\.json$/.test(n)).map((n) => readFile(join(this.dir, n), 'utf8').then((t) => JSON.parse(t) as Entry).catch(() => null)));
    return all.filter((e) => e !== null);
  }

  /** The best known ones in a square, whose top may look another way than north. */
  async inside(lat: number, lon: number, half: number, turn = 0): Promise<Entry[]> {
    const verdicts = await this.verdicts();
    // Somewhat less strict than the choice of new ones, so that nothing that was paid for is left out.
    return pick((await this.entries()).filter((e) => {
      const ground = e.firm.foot.map(([x, z, hx, hz]): Spot[] => [[x - hx, z - hz], [x + hx, z - hz], [x + hx, z + hz], [x - hx, z + hz]]);
      return within(e, lat, lon, half, turn) && share(e, ground, lat, lon, half, turn) >= 0.5;
    }).map((e) => ({ ...e, score: verdicts[e.id]?.score ?? WORTH, far: away(e, lat, lon) })));
  }

  async save(e: Entry): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await write(join(this.dir, `${e.id}.json`), JSON.stringify(e));
  }

  async verdicts(): Promise<Record<string, Verdict>> {
    return readFile(join(this.dir, 'verdicts.json'), 'utf8').then(JSON.parse, () => ({}));
  }

  async judge(fresh: Record<string, Verdict>): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await write(join(this.dir, 'verdicts.json'), JSON.stringify({ ...(await this.verdicts()), ...fresh }));
  }

  async pay(c: Omit<Cost, 'at'>): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await appendFile(join(this.dir, 'costs.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), ...c })}\n`);
  }

  /** Dollars spent in the last days. */
  async spent(days = 30): Promise<number> {
    const text = await readFile(join(this.dir, 'costs.jsonl'), 'utf8').catch(() => '');
    const since = Date.now() - days * 86_400_000;
    return text.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Cost).reduce((s, c) => s + (Date.parse(c.at) > since ? c.usd : 0), 0);
  }
}

type Spot = [number, number];
interface Place { lat: number; lon: number }

/** Metres to the east and south of the middle of a map. */
const offset = (p: Place, lat: number, lon: number): Spot => [(p.lon - lon) * METRES * Math.cos((lat * Math.PI) / 180), (lat - p.lat) * METRES];
const away = (p: Place, lat: number, lon: number): number => Math.hypot(...offset(p, lat, lon));
const spin = ([x, z]: Spot, angle: number): Spot => [x * Math.cos(angle) + z * Math.sin(angle), z * Math.cos(angle) - x * Math.sin(angle)];

/** Whether a point lies in a square, with some room to its edge. */
export function within(p: Place, lat: number, lon: number, half: number, turn = 0): boolean {
  const [x, z] = spin(offset(p, lat, lon), (turn * Math.PI) / 180);
  return Math.max(Math.abs(x), Math.abs(z)) < half - 15;
}

/** Which part of the ground below a landmark lies in the square, from 0 to 1. Its outlines are in its own axes. */
export function share(p: Place & { yaw: number }, outlines: readonly (readonly Spot[])[], lat: number, lon: number, half: number, turn = 0): number {
  const [mx, mz] = offset(p, lat, lon);
  let [all, there] = [0, 0];
  for (const o of outlines) {
    const [xs, zs] = [o.map((q) => q[0]), o.map((q) => q[1])];
    const [x0, z0, w, d] = [Math.min(...xs), Math.min(...zs), Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)];
    const n = 20;
    for (let i = 0; i < n * n; i++) {
      const [x, z] = [x0 + ((i % n) + 0.5) * (w / n), z0 + (Math.floor(i / n) + 0.5) * (d / n)];
      let on = false;
      for (let a = 0, b = o.length - 1; a < o.length; b = a++) {
        const [[ax, az], [bx, bz]] = [o[a]!, o[b]!];
        if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) on = !on;
      }
      if (!on) continue;
      const [u, v] = spin([x, z], p.yaw / 1024);
      const [s, t] = spin([mx + u, mz + v], (turn * Math.PI) / 180);
      all += w * d;
      if (Math.max(Math.abs(s), Math.abs(t)) < half) there += w * d;
    }
  }
  return all ? there / all : 1;
}

/**
 * The best ones for a map. A monument stands on open ground and is missed at once, while a building without a
 * model is still there as a plain one. So the best monument has a place of its own. Of equal monuments, the one
 * closest to the middle wins.
 */
export function pick<T extends { score: number; links: number; monument?: true; far: number }>(list: readonly T[]): T[] {
  const best = [...list].sort((a, b) => b.score - a.score || b.links - a.links);
  const first = best.filter((e) => e.monument).sort((a, b) => b.score - a.score || a.far - b.far)[0];
  const top = best.filter((e) => e !== first).slice(0, MOST - (first ? 1 : 0));
  return best.filter((e) => e === first || top.includes(e));
}
