// Takes requests for new maps, has them made one after another by a program of its own, and keeps a
// record of every one: what it cost, how long it took and whether it worked.

import { spawn } from 'node:child_process';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import cities from '../mapdata/cities.json' with { type: 'json' };
import { HALF, HALVES, LEAST, WIDE } from '../maker/size.ts';
import { onEarth, TOWNS } from '../maker/spot.ts';
import type { Result } from '../maker/main.ts';
import { Landmarks } from './landmarks.ts';

interface Job {
  id: string;
  text: string;
  /** Only looks up where the place is, so that the player can look at it first. */
  find?: true;
  /** Name and story of a place that was looked up before. */
  spot?: Spot;
  /** Latitude and longitude, if somebody picked a point instead of typing a place. */
  at?: [number, number];
  /** Half the side of the map in metres. */
  half: number;
  /** Degrees clockwise from north. Without it, the map lines up with the streets. */
  turn?: number;
  state: 'waiting' | 'working' | 'done';
  step: string;
  result?: Result;
  asked: number;
}

interface Spot {
  name: string;
  place: string;
  story: string;
  lat: number;
  lon: number;
}

interface Entry extends Omit<Result, 't'> {
  at: string;
  id: string;
  text: string;
}

type Work = Pick<Job, 'text' | 'find' | 'spot' | 'at' | 'half' | 'turn'> & { key: string };

export interface MakerOptions {
  /** Folder for maps, map data and the record. */
  dir: string;
  code: string;
  /** Opens the page too, and lets its owner delete maps. Without it, nobody can. */
  owner?: string | undefined;
  /** Requests in 24 hours, so that a mistake cannot become expensive. */
  daily?: number;
  /** False where nobody can read requests in words, so that a spot has to be picked. */
  words?: boolean;
  /** Half the side of the widest map that may be asked for. */
  widest?: number;
  log?: (text: string) => void;
  /** Dollars that models of landmarks may cost in 30 days. Without it, there are none. */
  landmarks?: number;
  /** Runs one job. Tests put their own here. */
  work?: (job: Work, step: (name: string) => void) => Promise<Result>;
  /** Finds out how the streets run around a point. */
  streets?: (at: [number, number], half: number) => Promise<number>;
}

const DAY = 86_400_000;
const MOST_WAITING = 3;
/** Milliseconds after which a job is stopped, in case it hangs. */
const PATIENCE = 90_000;
const MEMORY_MB = 320;
/** Metres from the middle of a saved city to the edge of its data. */
const SAVED_HALF = 4000;
/** A square may be moved this far from a place, in metres, and still have its name. */
const STILL = 450;
const hash = (v: string): Buffer => createHash('sha256').update(v).digest();

export class Maker {
  private readonly opt: MakerOptions;
  private readonly jobs = new Map<string, Job>();
  private readonly record: Entry[];
  private readonly file: string;
  private readonly halves: number[];
  private busy = false;
  /** Turns found lately, by point and width. */
  private readonly turns = new Map<string, number>();
  private aiming = false;
  /** Maps that were deleted since the start. */
  private readonly gone = new Set<string>();
  private wrong: number[] = [];
  private readonly landmarks: Landmarks | undefined;

  constructor(opt: MakerOptions) {
    this.opt = opt;
    this.halves = HALVES.filter((h) => h <= (opt.widest ?? WIDE));
    this.file = join(opt.dir, 'record.jsonl');
    mkdirSync(join(opt.dir, 'made'), { recursive: true });
    this.record = existsSync(this.file) ? readFileSync(this.file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Entry) : [];
    if (opt.landmarks) {
      this.landmarks = new Landmarks({
        dir: opt.dir, monthly: opt.landmarks, log: opt.log, alone: this.alone, run: (job, minutes) => this.run(job, minutes * 60_000, undefined, 'landmarks'),
        again: ({ id, at, half, turn, spot }) => this.alone(async () => {
          if (this.gone.has(id)) return false;
          const r = await (opt.work ?? this.work)({ text: '', key: id, at, half, ...(turn !== undefined && { turn }), ...(spot && { spot }) }, () => {});
          // It may have been deleted meanwhile.
          if (this.gone.has(id)) this.bin(id);
          if (!r.ok) opt.log?.(`landmarks: the map ${id} did not work with them, so it stays as it was: ${r.notes}`);
          return r.ok;
        }),
      });
    }
  }

  static fromEnv(log: (text: string) => void): Maker | undefined {
    const dir = process.env.STATE_DIRECTORY;
    const file = process.env.MAKER_CODE_FILE ?? join(process.env.CREDENTIALS_DIRECTORY ?? '', 'maker-code');
    if (!dir || !existsSync(file)) return undefined;
    const code = readFileSync(file, 'utf8').trim();
    const own = process.env.MAKER_OWNER_FILE ?? join(process.env.CREDENTIALS_DIRECTORY ?? '', 'maker-owner');
    const owner = existsSync(own) ? readFileSync(own, 'utf8').trim() : '';
    return code.length < 8 ? undefined : new Maker({ dir, code, ...(owner.length >= 16 && owner !== code && { owner }), daily: Number(process.env.MAKER_DAILY ?? 60), widest: Number(process.env.MAKER_WIDEST ?? WIDE), landmarks: Number(process.env.MAKER_LANDMARKS ?? 50), log });
  }

  /** Answers what belongs to the map maker. False for everything else. */
  serve(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    const made = /^\/made\/([a-z0-9]{4,20})\.json$/.exec(path);
    if (made && req.method === 'GET') {
      const file = join(this.opt.dir, 'made', `${made[1]}.json`);
      const stat = statSync(file, { throwIfNoEntry: false });
      // Landmarks change a map later on, so browsers have to ask whether theirs is the latest.
      const tag = stat && `"${stat.size.toString(36)}-${Math.round(stat.mtimeMs).toString(36)}"`;
      if (!stat || !tag) res.writeHead(404).end();
      else if (req.headers['if-none-match']?.includes(tag)) res.writeHead(304, { etag: tag, 'cache-control': 'no-cache' }).end();
      else {
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': stat.size, etag: tag, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
        createReadStream(file).on('error', () => res.destroy()).pipe(res);
      }
      return true;
    }
    if (path !== '/api/maker') return false;
    if (req.method !== 'POST') {
      res.writeHead(405).end();
      return true;
    }
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (part: string) => {
      body += part;
      if (body.length > 2000) req.destroy();
    });
    req.on('end', async () => {
      const [status, answer] = await this.answer(body);
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(answer));
    });
    return true;
  }

  private answer(body: string): [number, object] | Promise<[number, object]> {
    let msg: { code?: unknown; t?: unknown; text?: unknown; at?: unknown; half?: unknown; turn?: unknown; id?: unknown; of?: unknown };
    try {
      msg = JSON.parse(body) ?? {};
    } catch {
      return [400, { error: 'That was not understood.' }];
    }
    const now = Date.now();
    this.wrong = this.wrong.filter((t) => now - t < 60_000);
    // Nobody can guess the code by trying many.
    if (this.wrong.length >= 10) return [429, { error: 'Too many wrong codes. Wait a minute.' }];
    const fits = (code: string | undefined): boolean => !!code && typeof msg.code === 'string' && timingSafeEqual(hash(msg.code.trim()), hash(code));
    const owner = fits(this.opt.owner);
    if (!owner && !fits(this.opt.code)) {
      this.wrong.push(now);
      return [403, { error: 'This code is not right.' }];
    }
    if (msg.t === 'cities') return [200, { half: SAVED_HALF, halves: this.halves, least: LEAST, usual: HALF, cities: cities.map((c) => [`${c.name}, ${c.state}`, c.lat, c.lon]) }];
    if (msg.t === 'world') return [200, { towns: TOWNS }];
    if (msg.t === 'record') return this.summary().then((s): [number, object] => [200, { ...s, ...(owner && { owner }) }]);
    if (msg.t === 'delete') return owner ? this.remove(String(msg.id)) : [403, { error: 'Only the owner can delete maps.' }];
    // Landmarks go on being made long after the map is ready.
    if (msg.t === 'marks') return [200, this.landmarks?.progress(String(msg.id)) ?? { state: 'done', best: [], ready: [] }];
    if (msg.t === 'look') {
      const job = this.jobs.get(String(msg.id));
      if (!job) return [404, { error: 'This request is gone. Please ask again.' }];
      const before = [...this.jobs.values()].filter((j) => j.state !== 'done' && j.asked < job.asked).length;
      return [200, { id: job.id, state: job.state, step: job.step, before, result: job.result && this.open(job.result) }];
    }
    if (msg.t !== 'make' && msg.t !== 'find' && msg.t !== 'streets') return [400, { error: 'That was not understood.' }];
    let at: [number, number] | undefined;
    if (msg.at !== undefined && msg.t !== 'find') {
      const p = Array.isArray(msg.at) ? msg.at.map(Number) : [];
      if (p.length !== 2 || !p.every(Number.isFinite)) return [400, { error: 'That was not understood.' }];
      if (!onEarth(p[0]!, p[1]!)) return [400, { error: 'Maps cannot be made this close to the poles or the date line.' }];
      at = [Number(p[0]!.toFixed(5)), Number(p[1]!.toFixed(5))];
    }
    const half = msg.half === undefined ? HALF : Number(msg.half);
    if (!Number.isInteger(half) || half < LEAST || half > this.halves.at(-1)!) return [400, { error: 'That was not understood.' }];
    if (msg.t === 'streets') return at ? this.along(at, half) : [400, { error: 'That was not understood.' }];
    const turn = msg.turn === undefined ? undefined : Number(msg.turn);
    if (turn !== undefined && !(Math.abs(turn) <= 180)) return [400, { error: 'That was not understood.' }];
    const spot = at && this.spotOf(String(msg.of), at);
    const text = spot ? spot.place : at ? `Point ${at.join(', ')}` : String(msg.text ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 2 || text.length > 200) return [400, { error: 'Type a place, with at most 200 letters.' }];
    if (!at && this.opt.words === false) return [400, { error: 'Typing a place works only online. Pick a spot on the map instead.' }];
    const open = [...this.jobs.values()].filter((j) => j.state !== 'done').length;
    if (open >= MOST_WAITING) return [429, { error: 'Other maps are being made. Try again in a minute.' }];
    const find = msg.t === 'find';
    const today = this.record.filter((e) => now - Date.parse(e.at) < DAY && (e.verdict === 'found') === find).length + open;
    // Looking up is cheap, and players may need a few tries.
    if (today >= (this.opt.daily ?? 60) * (find ? 2 : 1)) return [429, { error: 'That is enough maps for today. Come back tomorrow.' }];
    const id = Array.from({ length: 10 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[randomInt(32)]).join('');
    const job: Job = { id, text, half, ...(find && { find }), ...(spot && { spot }), ...(at && { at }), ...(turn !== undefined && { turn: Math.round(turn * 10) / 10 }), state: 'waiting', step: '', asked: now + this.jobs.size / 1000 };
    this.jobs.set(id, job);
    for (const [k, j] of this.jobs) if (this.jobs.size > 200 && j.state === 'done') this.jobs.delete(k);
    void this.next();
    return [200, { id }];
  }

  private fileOf = (id: string, folder = 'made'): string => join(this.opt.dir, folder, `${id}.json`);

  /** Puts the file aside, so that a mistake can be undone on the server. */
  private bin(id: string): void {
    if (!existsSync(this.fileOf(id))) return;
    mkdirSync(join(this.opt.dir, 'deleted'), { recursive: true });
    renameSync(this.fileOf(id), this.fileOf(id, 'deleted'));
  }

  private remove(id: string): [number, object] {
    if (!/^[a-z0-9]{4,20}$/.test(id) || !existsSync(this.fileOf(id))) return [404, { error: 'This map is gone already.' }];
    try {
      this.bin(id);
    } catch (e) {
      this.opt.log?.(`map maker: ${id} could not be deleted: ${(e as Error).message}`);
      return [500, { error: 'The map could not be deleted.' }];
    }
    this.gone.add(id);
    this.landmarks?.forget(id);
    this.opt.log?.(`map maker: ${id} was deleted`);
    return [200, { ok: true }];
  }

  /** The place that a player looked up, unless the square was moved away from it. */
  private spotOf(id: string, [lat, lon]: [number, number]): Spot | undefined {
    const r = this.jobs.get(id)?.result;
    if (r?.verdict !== 'found' || Math.hypot(lat - r.lat!, (lon - r.lon!) * Math.cos((lat * Math.PI) / 180)) * 111_320 > STILL) return undefined;
    return { name: r.name!, place: r.place!, story: r.story ?? '', lat, lon };
  }

  /** How the streets run. Null while a map is being made, since the server has no memory left for both. */
  private async along(at: [number, number], half: number): Promise<[number, object]> {
    const key = `${at.map((v) => v.toFixed(4)).join()},${half}`;
    let turn = this.turns.get(key);
    if (turn === undefined) {
      if (this.busy || this.aiming) return [200, { turn: null }];
      this.aiming = true;
      try {
        turn = await (this.opt.streets ?? this.streets)(at, half);
        this.turns.set(key, turn);
        if (this.turns.size > 200) this.turns.delete(this.turns.keys().next().value!);
      } catch (e) {
        this.opt.log?.(`map maker: no streets for ${key}: ${(e as Error).message}`);
        return [200, { turn: null }];
      } finally {
        this.aiming = false;
        void this.next();
      }
    }
    return [200, { turn }];
  }

  /** What the page may show. */
  private open({ ok, verdict, name, place, lat, lon, reply, ideas, seconds, usd }: Result): object {
    return { ok, verdict, name, place, lat, lon, reply, ideas, seconds, usd };
  }

  private async summary(): Promise<object> {
    const models = await this.landmarks?.library.entries() ?? [];
    const asked = this.record.filter((e) => e.verdict !== 'found');
    const tried = asked.filter((e) => e.ok || e.verdict === 'no_map' || e.verdict === 'error');
    const good = tried.filter((e) => e.ok);
    const times = good.map((e) => e.seconds).sort((a, b) => a - b);
    return {
      requests: asked.length, tried: tried.length, made: good.length, turnedDown: asked.length - tried.length,
      usd: this.record.reduce((s, e) => s + e.usd, 0), middle: times[times.length >> 1] ?? 0, slowest: times.at(-1) ?? 0,
      inTime: good.filter((e) => e.seconds <= 60).length,
      ...(this.landmarks && { landmarks: { usd: await this.landmarks.library.spent(3650), names: models.sort((a, b) => b.links - a.links).map((e) => `${e.name} ($${e.usd.toFixed(2)})`) } }),
      last: asked.slice(-50).reverse().map(({ at, id, text, ok, verdict, place, seconds, usd, notes }) => ({ at, id, text, ok, verdict, place, seconds, usd, notes, ...(ok && !existsSync(this.fileOf(id)) && { gone: true }) })),
    };
  }

  /** Runs something that needs much memory between two maps. Players' requests go first. */
  private alone = async <T>(work: () => Promise<T>): Promise<T> => {
    while (this.busy || this.aiming || [...this.jobs.values()].some((j) => j.state === 'waiting')) await new Promise((r) => setTimeout(r, 500).unref());
    this.busy = true;
    try {
      return await work();
    } finally {
      this.busy = false;
      void this.next();
    }
  };

  private async next(): Promise<void> {
    if (this.busy || this.aiming) return;
    const job = [...this.jobs.values()].find((j) => j.state === 'waiting');
    if (!job) return;
    this.busy = true;
    job.state = 'working';
    const start = performance.now();
    try {
      job.result = await (this.opt.work ?? this.work)({ text: job.text, key: job.id, half: job.half, ...(job.find && { find: job.find }), ...(job.spot && { spot: job.spot }), ...(job.at && { at: job.at }), ...(job.turn !== undefined && { turn: job.turn }) }, (step) => (job.step = step));
    } catch (e) {
      job.result = { t: 'done', ok: false, verdict: 'error', reply: job.find ? 'The search did not work. Please try again, or pick the spot on the map.' : 'Something went wrong while making this map. Please try again.', usd: 0, steps: [], seconds: Math.round((performance.now() - start) / 10) / 100, notes: (e as Error).message.slice(0, 400), memoryMb: 0 };
    }
    const { ok, lat, lon, verdict, name = '', place = '', story = '' } = job.result;
    if (ok && verdict === 'place' && lat !== undefined && lon !== undefined) {
      // A map made from words keeps its name when it is made again.
      const spot = job.spot ?? (job.at ? undefined : { name, place, story, lat, lon });
      this.landmarks?.add({ id: job.id, at: [lat, lon], half: job.half, ...(job.turn !== undefined && { turn: job.turn }), place, ...(spot && { spot }) });
    }
    job.state = 'done';
    this.busy = false;
    const { t: _, reply: _r, ideas: _i, story: _s, ...kept } = job.result;
    const entry: Entry = { at: new Date().toISOString(), id: job.id, text: job.text, ...kept };
    this.record.push(entry);
    try {
      appendFileSync(this.file, `${JSON.stringify(entry)}\n`);
    } catch (e) {
      this.opt.log?.(`The record could not be written: ${(e as Error).message}`);
    }
    this.opt.log?.(`map maker: ${kept.verdict} in ${kept.seconds} s for $${kept.usd.toFixed(4)}${kept.notes ? `, ${kept.notes}` : ''}`);
    void this.next();
  }

  private work = (job: Work, step: (name: string) => void): Promise<Result> => this.run<Result>(job, PATIENCE, step);

  private streets = async (at: [number, number], half: number): Promise<number> => (await this.run<{ turn: number }>({ streets: at, half }, 25_000)).turn;

  /** Starts the program that knows map data, and waits for the last line it writes. */
  private run = <T>(job: object, patience: number, step?: (name: string) => void, name: 'maker' | 'landmarks' = 'maker'): Promise<T> => new Promise((done, fail) => {
    const packed = fileURLToPath(new URL(`./${name}.mjs`, import.meta.url));
    const program = existsSync(packed) ? packed : fileURLToPath(new URL(`../${name}/main.ts`, import.meta.url));
    const args = [`--max-old-space-size=${MEMORY_MB}`, program];
    // Matches come first when both want the processor.
    const child = process.platform === 'linux' ? spawn('nice', ['-n', '15', process.execPath, ...args], { stdio: ['pipe', 'pipe', 'pipe'] }) : spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const clock = setTimeout(() => child.kill('SIGKILL'), patience);
    let result: T | undefined;
    let trouble = '';
    child.stderr.on('data', (d: Buffer) => (trouble = (trouble + d).slice(-300)));
    child.stdin.on('error', () => {});
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const m = JSON.parse(line) as { t: string; step: string };
        if (m.t === 'step') step?.(m.step);
        else result = m as T;
      } catch {
        // Other programs' chatter is no result.
      }
    });
    child.on('error', fail);
    child.on('close', (code, signal) => {
      clearTimeout(clock);
      if (result) done(result);
      else fail(new Error(`The program for ${name === 'maker' ? 'maps' : name} stopped (${signal ?? code}) ${trouble}`));
    });
    child.stdin.end(JSON.stringify(job));
  });
}
