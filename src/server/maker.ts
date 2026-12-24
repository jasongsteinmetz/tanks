// Takes requests for new maps, has them made one after another by a program of its own, and keeps a
// record of every one: what it cost, how long it took and whether it worked.

import { spawn } from 'node:child_process';
import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import cities from '../mapdata/cities.json' with { type: 'json' };
import { HALF, HALVES } from '../maker/size.ts';
import { inUS } from '../maker/spot.ts';
import type { Result } from '../maker/main.ts';

interface Job {
  id: string;
  text: string;
  /** Latitude and longitude, if somebody picked a point instead of typing a place. */
  at?: [number, number];
  /** Half the side of the map in metres. */
  half: number;
  state: 'waiting' | 'working' | 'done';
  step: string;
  result?: Result;
  asked: number;
}

interface Entry extends Omit<Result, 't'> {
  at: string;
  id: string;
  text: string;
}

export interface MakerOptions {
  /** Folder for maps, map data and the record. */
  dir: string;
  code: string;
  /** Requests in 24 hours, so that a mistake cannot become expensive. */
  daily?: number;
  /** False where nobody can read requests in words, so that a spot has to be picked. */
  words?: boolean;
  /** Half the side of the widest map that may be asked for. */
  widest?: number;
  log?: (text: string) => void;
  /** Runs one job. Tests put their own here. */
  work?: (job: { text: string; key: string; at?: [number, number]; half: number }, step: (name: string) => void) => Promise<Result>;
}

const DAY = 86_400_000;
const MOST_WAITING = 3;
/** Milliseconds after which a job is stopped, in case it hangs. */
const PATIENCE = 90_000;
const MEMORY_MB = 320;
/** Metres from the middle of a saved city to the edge of its data. */
const SAVED_HALF = 4000;
const hash = (v: string): Buffer => createHash('sha256').update(v).digest();

export class Maker {
  private readonly opt: MakerOptions;
  private readonly jobs = new Map<string, Job>();
  private readonly record: Entry[];
  private readonly file: string;
  private readonly halves: number[];
  private busy = false;
  private wrong: number[] = [];

  constructor(opt: MakerOptions) {
    this.opt = opt;
    this.halves = HALVES.filter((h) => h <= (opt.widest ?? HALF));
    this.file = join(opt.dir, 'record.jsonl');
    mkdirSync(join(opt.dir, 'made'), { recursive: true });
    this.record = existsSync(this.file) ? readFileSync(this.file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as Entry) : [];
  }

  static fromEnv(log: (text: string) => void): Maker | undefined {
    const dir = process.env.STATE_DIRECTORY;
    const file = process.env.MAKER_CODE_FILE ?? join(process.env.CREDENTIALS_DIRECTORY ?? '', 'maker-code');
    if (!dir || !existsSync(file)) return undefined;
    const code = readFileSync(file, 'utf8').trim();
    return code.length < 8 ? undefined : new Maker({ dir, code, daily: Number(process.env.MAKER_DAILY ?? 60), widest: Number(process.env.MAKER_WIDEST ?? HALF), log });
  }

  /** Answers what belongs to the map maker. False for everything else. */
  serve(req: IncomingMessage, res: ServerResponse, path: string): boolean {
    const made = /^\/made\/([a-z0-9]{4,20})\.json$/.exec(path);
    if (made && req.method === 'GET') {
      const file = join(this.opt.dir, 'made', `${made[1]}.json`);
      if (!existsSync(file)) res.writeHead(404).end();
      else {
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': statSync(file).size, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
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
    req.on('end', () => {
      const [status, answer] = this.answer(body);
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(answer));
    });
    return true;
  }

  private answer(body: string): [number, object] {
    let msg: { code?: unknown; t?: unknown; text?: unknown; at?: unknown; half?: unknown; id?: unknown };
    try {
      msg = JSON.parse(body) ?? {};
    } catch {
      return [400, { error: 'That was not understood.' }];
    }
    const now = Date.now();
    this.wrong = this.wrong.filter((t) => now - t < 60_000);
    // Nobody can guess the code by trying many.
    if (this.wrong.length >= 10) return [429, { error: 'Too many wrong codes. Wait a minute.' }];
    if (typeof msg.code !== 'string' || !timingSafeEqual(hash(msg.code.trim()), hash(this.opt.code))) {
      this.wrong.push(now);
      return [403, { error: 'This code is not right.' }];
    }
    if (msg.t === 'cities') return [200, { half: SAVED_HALF, halves: this.halves, usual: HALF, cities: cities.map((c) => [`${c.name}, ${c.state}`, c.lat, c.lon]) }];
    if (msg.t === 'record') return [200, this.summary()];
    if (msg.t === 'look') {
      const job = this.jobs.get(String(msg.id));
      if (!job) return [404, { error: 'This request is gone. Please ask again.' }];
      const before = [...this.jobs.values()].filter((j) => j.state !== 'done' && j.asked < job.asked).length;
      return [200, { id: job.id, state: job.state, step: job.step, before, result: job.result && this.open(job.result) }];
    }
    if (msg.t !== 'make') return [400, { error: 'That was not understood.' }];
    let at: [number, number] | undefined;
    if (msg.at !== undefined) {
      const p = Array.isArray(msg.at) ? msg.at.map(Number) : [];
      if (p.length !== 2 || !p.every(Number.isFinite)) return [400, { error: 'That was not understood.' }];
      if (!inUS(p[0]!, p[1]!)) return [400, { error: 'Maps can only be made of places in the United States for now.' }];
      at = [Number(p[0]!.toFixed(5)), Number(p[1]!.toFixed(5))];
    }
    const half = msg.half === undefined ? HALF : Number(msg.half);
    if (!this.halves.includes(half)) return [400, { error: 'That was not understood.' }];
    const text = at ? `Point ${at.join(', ')}` : String(msg.text ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 2 || text.length > 200) return [400, { error: 'Type a place, with at most 200 letters.' }];
    if (!at && this.opt.words === false) return [400, { error: 'Typing a place works only online. Pick a spot on the map instead.' }];
    const open = [...this.jobs.values()].filter((j) => j.state !== 'done').length;
    if (open >= MOST_WAITING) return [429, { error: 'Other maps are being made. Try again in a minute.' }];
    const today = this.record.filter((e) => now - Date.parse(e.at) < DAY).length + open;
    if (today >= (this.opt.daily ?? 60)) return [429, { error: 'That is enough maps for today. Come back tomorrow.' }];
    const id = Array.from({ length: 10 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[randomInt(32)]).join('');
    const job: Job = { id, text, at, half, state: 'waiting', step: '', asked: now + this.jobs.size / 1000 };
    this.jobs.set(id, job);
    for (const [k, j] of this.jobs) if (this.jobs.size > 200 && j.state === 'done') this.jobs.delete(k);
    void this.next();
    return [200, { id }];
  }

  /** What the page may show. */
  private open({ ok, verdict, name, place, reply, ideas, seconds, usd }: Result): object {
    return { ok, verdict, name, place, reply, ideas, seconds, usd };
  }

  private summary(): object {
    const tried = this.record.filter((e) => e.ok || e.verdict === 'no_map' || e.verdict === 'error');
    const good = tried.filter((e) => e.ok);
    const times = good.map((e) => e.seconds).sort((a, b) => a - b);
    return {
      requests: this.record.length, tried: tried.length, made: good.length, turnedDown: this.record.length - tried.length,
      usd: this.record.reduce((s, e) => s + e.usd, 0), middle: times[times.length >> 1] ?? 0, slowest: times.at(-1) ?? 0,
      inTime: good.filter((e) => e.seconds <= 60).length,
      last: this.record.slice(-50).reverse().map(({ at, id, text, ok, verdict, place, seconds, usd, notes }) => ({ at, id, text, ok, verdict, place, seconds, usd, notes })),
    };
  }

  private async next(): Promise<void> {
    if (this.busy) return;
    const job = [...this.jobs.values()].find((j) => j.state === 'waiting');
    if (!job) return;
    this.busy = true;
    job.state = 'working';
    const start = performance.now();
    try {
      job.result = await (this.opt.work ?? this.work)({ text: job.text, key: job.id, half: job.half, ...(job.at && { at: job.at }) }, (step) => (job.step = step));
    } catch (e) {
      job.result = { t: 'done', ok: false, verdict: 'error', reply: 'Something went wrong while making this map. Please try again.', usd: 0, steps: [], seconds: Math.round((performance.now() - start) / 10) / 100, notes: (e as Error).message.slice(0, 400), memoryMb: 0 };
    }
    job.state = 'done';
    this.busy = false;
    const { t: _, reply: _r, ideas: _i, ...kept } = job.result;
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

  private work = (job: { text: string; key: string; at?: [number, number]; half: number }, step: (name: string) => void): Promise<Result> => new Promise((done, fail) => {
    const packed = fileURLToPath(new URL('./maker.mjs', import.meta.url));
    const program = existsSync(packed) ? packed : fileURLToPath(new URL('../maker/main.ts', import.meta.url));
    const args = [`--max-old-space-size=${MEMORY_MB}`, program];
    // Matches come first when both want the processor.
    const child = process.platform === 'linux' ? spawn('nice', ['-n', '15', process.execPath, ...args], { stdio: ['pipe', 'pipe', 'pipe'] }) : spawn(process.execPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const clock = setTimeout(() => child.kill('SIGKILL'), PATIENCE);
    let result: Result | undefined;
    let trouble = '';
    child.stderr.on('data', (d: Buffer) => (trouble = (trouble + d).slice(-300)));
    child.stdin.on('error', () => {});
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const m = JSON.parse(line) as Result | { t: 'step'; step: string };
        if (m.t === 'step') step(m.step);
        else result = m;
      } catch {
        // Other programs' chatter is no result.
      }
    });
    child.on('error', fail);
    child.on('close', (code, signal) => {
      clearTimeout(clock);
      if (result) done(result);
      else fail(new Error(`The map maker stopped (${signal ?? code}) ${trouble}`));
    });
    child.stdin.end(JSON.stringify(job));
  });
}
