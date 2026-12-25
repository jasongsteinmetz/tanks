// Gives new maps their landmarks. After a map is ready to play, this looks for famous buildings on it,
// has those modelled that the library does not hold yet, and has the map made again with them. All of
// it waits in a line, one thing after another, and survives a restart of the server.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Found, Modelled, Wanted } from '../landmarks/main.ts';
import { BUDGET, Library } from '../landmarks/library.ts';

export interface Site {
  /** Of the map. */
  id: string;
  at: [number, number];
  half: number;
  turn?: number;
  place: string;
  spot?: { name: string; place: string; story: string; lat: number; lon: number };
  /** Dollars that its landmarks have cost so far. */
  spent?: number;
}

export interface Progress {
  state: 'waiting' | 'search' | 'model' | 'done';
  /** Best known first. */
  best: string[];
  /** Being modelled now. */
  now?: string | undefined;
  ready: string[];
  /** The money ran out, so the rest comes later. */
  paused?: true;
}

export interface LandmarkOptions {
  dir: string;
  /** Dollars that models may cost in 30 days. */
  monthly: number;
  /** Runs the program in src/landmarks. */
  run: (job: object, minutes: number) => Promise<Found | Modelled>;
  /** Waits until no map is being made, and keeps others from starting until it is done. */
  alone: <T>(work: () => Promise<T>) => Promise<T>;
  /** Makes the map once more, now with the landmarks in the library. */
  again: (site: Site) => Promise<boolean>;
  log?: ((text: string) => void) | undefined;
  /** Milliseconds to wait after the money ran out. */
  rest?: number;
}

const MOST_WAITING = 20;
const MOST_KNOWN = 200;
/** Dollars that one model may need. None is started with less than that left. */
const ONE = 2.5;
/** With less than this left for a map, no other model is started for it. One costs about 20 to 85 cents. */
const LEAST = 1;

export class Landmarks {
  readonly library: Library;
  private readonly opt: LandmarkOptions;
  private readonly file: string;
  private line: Site[] = [];
  private readonly seen = new Map<string, Progress>();
  private busy = false;
  private readonly gone = new Set<string>();

  constructor(opt: LandmarkOptions) {
    this.opt = opt;
    this.library = new Library(join(opt.dir, 'landmarks'));
    mkdirSync(this.library.dir, { recursive: true });
    this.file = join(this.library.dir, 'waiting.json');
    try {
      if (existsSync(this.file)) this.line = JSON.parse(readFileSync(this.file, 'utf8')) as Site[];
    } catch {
      // A damaged list only means that some maps keep their plain buildings.
    }
    if (this.line.length) setTimeout(() => void this.next(), 5000).unref();
  }

  add(site: Site): void {
    if (this.line.length >= MOST_WAITING) return;
    this.line.push(site);
    this.keep();
    void this.next();
  }

  /** The map was deleted, so it needs no landmarks. Those that are finished stay in the library. */
  forget(id: string): void {
    this.gone.add(id);
    // The first in line is being worked on, and ends by itself.
    this.line = this.line.filter((s, i) => s.id !== id || (i === 0 && this.busy));
    this.keep();
  }

  progress(id: string): Progress | undefined {
    return this.seen.get(id) ?? (this.line.some((s) => s.id === id) ? { state: 'waiting', best: [], ready: [] } : undefined);
  }

  private keep(): void {
    try {
      writeFileSync(`${this.file}.part`, JSON.stringify(this.line));
      renameSync(`${this.file}.part`, this.file);
    } catch (e) {
      this.opt.log?.(`landmarks: the waiting list could not be written: ${(e as Error).message}`);
    }
  }

  private async next(): Promise<void> {
    const site = this.line[0];
    if (this.busy || !site) return;
    this.busy = true;
    const p: Progress = { state: 'search', best: [], ready: [] };
    this.seen.set(site.id, p);
    if (this.seen.size > MOST_KNOWN) this.seen.delete(this.seen.keys().next().value!);
    let money = true;
    try {
      money = await this.work(site, p);
    } catch (e) {
      this.opt.log?.(`landmarks: ${site.place}: ${(e as Error).message}`);
    }
    p.state = 'done';
    p.now = undefined;
    if (money) {
      this.line = this.line.slice(1);
      this.keep();
      this.busy = false;
      void this.next();
      return;
    }
    p.paused = true;
    // The line stays as it is, and is tried again later.
    setTimeout(() => {
      this.busy = false;
      void this.next();
    }, this.opt.rest ?? 6 * 3_600_000).unref();
  }

  /** False when there is no money left. */
  private async work(site: Site, p: Progress): Promise<boolean> {
    const { at, half, turn, place } = site;
    const found = await this.opt.alone(() => this.opt.run({ find: at, half, turn, place }, 2)) as Found;
    site.spent = (site.spent ?? 0) + found.usd;
    if (found.broke) return false;
    p.best = found.best;
    p.ready = found.best.filter((n) => !found.missing.some((m) => m.c.name === n));
    this.opt.log?.(`landmarks: ${place}: ${found.best.join(', ') || 'none'}; ${found.missing.length} to model`);
    for (const wanted of found.missing) {
      if (this.gone.has(site.id)) return true;
      if (await this.library.spent() + ONE > this.opt.monthly) {
        this.opt.log?.(`landmarks: the $${this.opt.monthly} for 30 days are nearly used up`);
        return false;
      }
      const left = BUDGET - site.spent;
      if (left < LEAST) {
        this.opt.log?.(`landmarks: ${place}: the $${BUDGET} for one map are used up`);
        p.best = p.best.filter((n) => p.ready.includes(n));
        return true;
      }
      p.state = 'model';
      p.now = wanted.c.name;
      const r = await this.model(wanted, left);
      // Written down at once, so that a restart does not start with fresh money.
      site.spent += r.usd;
      this.keep();
      this.opt.log?.(`landmarks: ${wanted.c.name} ${r.ok ? 'modelled' : 'failed'} in ${r.seconds} s for $${r.usd.toFixed(2)}, ${r.notes}`);
      if (r.ok && !this.gone.has(site.id) && await this.opt.again(site)) p.ready.push(wanted.c.name);
      if (r.broke) return false;
    }
    return true;
  }

  private async model(wanted: Wanted, most: number): Promise<Modelled> {
    return await this.opt.run({ model: wanted, most }, 20) as Modelled;
  }
}
