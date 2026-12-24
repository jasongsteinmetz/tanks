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

export const MOST = 5;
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
    return (await this.entries()).filter((e) => within(e, lat, lon, half, turn)).sort((a, b) => b.links - a.links).slice(0, MOST);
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

/** Whether a point lies in a square, with some room to its edge. */
export function within(p: { lat: number; lon: number }, lat: number, lon: number, half: number, turn = 0): boolean {
  const [x, z] = [(p.lon - lon) * METRES * Math.cos((lat * Math.PI) / 180), (lat - p.lat) * METRES];
  const [sin, cos] = [Math.sin((turn * Math.PI) / 180), Math.cos((turn * Math.PI) / 180)];
  return Math.max(Math.abs(x * cos + z * sin), Math.abs(z * cos - x * sin)) < half - 15;
}
