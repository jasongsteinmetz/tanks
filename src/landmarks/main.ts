// Works on landmarks as a program of its own, one step at a time, and ends. The game server starts it.
// It reads one line of JSON and writes one line for each step, then the result.
//
//   echo '{"find":[48.8584,2.2945],"half":570,"place":"Paris"}' | node src/landmarks/main.ts   the best ones, and which of them have no model yet
//   echo '{"model":{…}}' | node src/landmarks/main.ts                                           builds one of them

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { text as all } from 'node:stream/consumers';
import Anthropic from '@anthropic-ai/sdk';
import { loadArea } from '../mapdata/store.ts';
import { type Candidate, famous, type Site, siteOf } from './find.ts';
import { BUDGET, Library, pick, share, within, WORTH } from './library.ts';
import { broke, choose, make, passing } from './model.ts';

export interface Wanted {
  c: Candidate;
  site: Site;
}

export interface Found {
  t: 'found';
  /** Names of the best, best known first. */
  best: string[];
  missing: Wanted[];
  /** The money is used up, so nothing could be chosen. */
  broke?: true;
  usd: number;
}

export interface Modelled {
  t: 'modelled';
  ok: boolean;
  /** Nothing else should be tried for now, because the money is used up. */
  broke: boolean;
  usd: number;
  seconds: number;
  notes: string;
}

const start = performance.now();
const since = (): number => Math.round((performance.now() - start) / 100) / 10;
const say = (step: string): void => console.log(JSON.stringify({ t: 'step', step }));
const state = process.env.STATE_DIRECTORY ?? '.';
const library = new Library(join(state, 'landmarks'));
const client = async (): Promise<Anthropic> => {
  const file = process.env.ANTHROPIC_KEY_FILE ?? join(process.env.CREDENTIALS_DIRECTORY ?? '', 'anthropic-api-key');
  return new Anthropic({ apiKey: (await readFile(file, 'utf8')).trim(), timeout: 600_000, maxRetries: 2 });
};

async function find([lat, lon]: [number, number], half: number, turn: number, place: string): Promise<Found> {
  say('search');
  const list = await famous(lat, lon, half, turn);
  const have = new Map((await library.entries()).map((e) => [e.id, e]));
  let verdicts = await library.verdicts();
  const unknown = list.filter((c) => !have.has(c.id) && !verdicts[c.id]);
  const fresh = [...unknown.filter((c) => c.monument).slice(0, 15), ...unknown.filter((c) => !c.monument).slice(0, 40)];
  let usd = 0;
  if (fresh.length) {
    say('choose');
    const r = await choose(fresh, place, await client()).catch((e: unknown) => {
      if (broke(e)) return null;
      throw e;
    });
    if (!r) return { t: 'found', best: [], missing: [], broke: true, usd };
    usd = r.usd;
    await library.judge(r.verdicts);
    await library.pay({ what: 'choice', name: place, ok: true, usd, seconds: since() });
    verdicts = { ...verdicts, ...r.verdicts };
  }
  const score = (c: Candidate): number => verdicts[c.id]?.score ?? 0;
  const good = list.filter((c) => (verdicts[c.id]?.failed ?? 0) < 2 && score(c) >= WORTH).sort((a, b) => score(b) - score(a) || b.links - a.links);
  if (!good.length) return { t: 'found', best: [], missing: [], usd };
  say('data');
  const { area } = await loadArea({ lat, lon, half: Math.ceil(half * Math.SQRT2) + 150 }, { dir: join(state, 'mapdata') });
  const there: Wanted[] = [];
  for (const c of good) {
    const old = have.get(c.id);
    const site = old ? { ...siteOf(c, area), lat: old.lat, lon: old.lon, yaw: old.yaw } : siteOf(c, area);
    // What stands outside of the map, or is cut off by its edge, would take the place of something that players can see.
    if (!within(site, lat, lon, half, turn) || share(site, site.outline ? [site.outline] : [], lat, lon, half, turn) < (old ? 0.5 : 0.7)) continue;
    // Two names for one building give one model.
    if (!(site.osm && there.some((b) => b.site.osm === site.osm))) there.push({ c, site });
  }
  const best = pick(there.map((b) => ({ ...b, score: score(b.c), links: b.c.links, far: Math.hypot(b.site.lat - lat, (b.site.lon - lon) * Math.cos((lat * Math.PI) / 180)), ...(b.c.monument && { monument: true as const }) })));
  // The monument is modelled first, so that the money cannot run out before it.
  const missing = best.filter((b) => !b.site.done && !have.has(b.c.id)).sort((a, b) => Number(!!b.monument) - Number(!!a.monument) || b.score - a.score || b.links - a.links);
  return { t: 'found', best: best.map((b) => b.c.name), missing: missing.map(({ c, site }) => ({ c, site })), usd };
}

async function model({ c, site }: Wanted, most: number): Promise<Modelled> {
  const entry = { id: c.id, name: c.name, lat: site.lat, lon: site.lon, yaw: site.yaw, ...(site.osm && { osm: site.osm }), links: c.links, ...(c.monument && { monument: true as const }) };
  try {
    const r = await make(c, site, await client(), say, (o, usd) => library.save({ ...entry, ...o, usd, made: new Date().toISOString(), seconds: since() }), most);
    await library.save({ ...entry, model: r.model, firm: r.firm, looks: r.looks, usd: r.usd, made: new Date().toISOString(), seconds: since() });
    const notes = r.notes.join(', ');
    await library.pay({ what: 'model', id: c.id, name: c.name, ok: true, usd: r.usd, seconds: since(), notes });
    return { t: 'modelled', ok: true, broke: false, usd: r.usd, seconds: since(), notes };
  } catch (e) {
    const { usd = 0, notes: l = [], good } = e as { usd?: number; notes?: string[]; good?: unknown };
    const notes = [...l, (e as Error).message.slice(0, 300)].join(', ');
    await library.pay({ what: 'model', id: c.id, name: c.name, ok: !!good, usd, seconds: since(), notes });
    const old = (await library.verdicts())[c.id];
    if (!good && !broke(e) && !passing(e) && old) await library.judge({ [c.id]: { ...old, failed: (old.failed ?? 0) + 1 } });
    return { t: 'modelled', ok: !!good, broke: broke(e), usd, seconds: since(), notes };
  }
}

const job = JSON.parse(await all(process.stdin)) as { find?: [number, number]; half?: number; turn?: number; place?: string; model?: Wanted; most?: number };
const result = job.model ? await model(job.model, job.most ?? BUDGET) : await find(job.find!, job.half ?? 570, job.turn ?? 0, job.place ?? 'this spot');
console.log(JSON.stringify(result));
process.exit(0);
