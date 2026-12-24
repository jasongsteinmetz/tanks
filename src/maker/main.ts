// Makes one map and ends. The game server starts this as a program of its own, so that a match never
// waits for it and its memory is given back. It reads {"text", "key"} from its input and writes one
// line of JSON for each step, then the result.
//
//   echo '{"text":"Wrigley Field"}' | node src/maker/main.ts            asks Claude which place is meant
//   echo '{"text":"Wrigley Field","find":true}' | node …               only says where it is
//   echo '{"at":[38.57,-109.55]}' | node …                              a point picked on the map, needs no key
//   echo '{"at":[38.57,-109.55],"half":806}' | node …                   the same twice as wide as usual
//   echo '{"at":[36.16,-86.78],"turn":-28}' | node …                   turned by hand. Otherwise it follows the streets
//   echo '{"streets":[36.16,-86.78]}' | node …                         only says how the streets run there
//   echo '{"spot":{"name":"Moab","lat":38.57,"lon":-109.55}}' | node …   needs no key

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { text as all } from 'node:stream/consumers';
import { type Answer, type Asked, ask } from './ask.ts';
import { Library } from '../landmarks/library.ts';
import { streetTurn } from '../mapdata/store.ts';
import { buildMap, Sparse } from './build.ts';
import { HALF } from './size.ts';

/** Seconds for everything. */
const TIME = 60;

export interface Result {
  t: 'done';
  ok: boolean;
  /** `found` means that a place was only looked up. */
  verdict: Answer['verdict'] | 'found' | 'no_map' | 'error';
  name?: string;
  place?: string;
  lat?: number;
  lon?: number;
  story?: string;
  reply?: string;
  ideas?: string[];
  usd: number;
  tokens?: Asked['tokens'];
  /** Seconds since the start at which each step began, and in all. */
  steps: [string, number][];
  seconds: number;
  notes?: string;
  memoryMb: number;
}

const start = performance.now();
const since = (): number => Math.round((performance.now() - start) / 10) / 100;
const steps: [string, number][] = [];
const say = (step: string): void => {
  steps.push([step, since()]);
  console.log(JSON.stringify({ t: 'step', step }));
};

async function run(): Promise<Partial<Result>> {
  const { text, key, at, half, turn, find, ...rest } = JSON.parse(input) as { text?: string; find?: boolean; key: string; at?: [number, number]; half?: number; turn?: number; spot?: Partial<Answer> };
  // The map names itself, once its data is there.
  const spot = rest.spot ?? (at && { name: '', place: '', lat: at[0], lon: at[1] });
  const dir = process.env.STATE_DIRECTORY ?? '.';
  let found: Asked = { answer: { verdict: 'place', name: 'Test', place: spot?.name ?? 'the test', story: '', lat: 0, lon: 0, reply: '', ideas: [], ...spot }, usd: 0, tokens: { input: 0, output: 0 } };
  if (!spot) {
    say('ask');
    const secret = (await readFile(process.env.ANTHROPIC_KEY_FILE ?? join(process.env.CREDENTIALS_DIRECTORY ?? '', 'anthropic-api-key'), 'utf8')).trim();
    found = await ask(text ?? '', secret);
  }
  const { answer: a, usd, tokens } = found;
  const { verdict, name, place, lat, lon, reply, ideas } = a;
  if (verdict !== 'place') return { verdict, reply, ideas, usd, tokens };
  if (find) return { ok: true, verdict: 'found', name, place, story: a.story, lat, lon, usd, tokens };
  const known = { name, story: a.story, place: place || 'the spot you picked', lat, lon, usd, tokens };
  try {
    const m = await buildMap({ key: key ?? 'made', name, place, story: a.story, lat, lon, ...(half && { half }), ...(turn !== undefined && { turn }) }, join(dir, 'mapdata'), start + (TIME - 5) * 1000, say, new Library(join(dir, 'landmarks')));
    await mkdir(join(dir, 'made'), { recursive: true });
    // Somebody may be loading the map while it is made again.
    const file = join(dir, 'made', `${key ?? 'made'}.json`);
    await writeFile(`${file}.part`, JSON.stringify(m.data));
    await rename(`${file}.part`, file);
    const t = m.trials[0]!;
    return { ...known, name: m.data.name, place: m.data.place, ok: true, verdict, notes: [`${m.from} data`, m.turn && `turned ${m.turn}°`, m.moved && `moved ${m.moved} m`, `bots: ${t.hits} hits, ${t.kills} destroyed, ${Math.round(t.still * 100)} % still`, ...m.problems].filter(Boolean).join('; ') };
  } catch (e) {
    if (!(e instanceof Sparse)) throw Object.assign(e as Error, { known });
    return { ...known, verdict: 'no_map', reply: at ? 'There are not enough connected streets here for a good battle. Pick a spot close by with more of them.' : `A good battle does not fit into ${place}. Try a spot with more streets close by.`, ideas: [], notes: e.message };
  }
}

const finish = (r: Partial<Result>): void => {
  console.log(JSON.stringify({ t: 'done', ok: false, usd: 0, steps, seconds: since(), memoryMb: Math.round(process.resourceUsage().maxRSS / 1024), ...r }));
};
const input = await all(process.stdin);
const { streets, half } = JSON.parse(input) as { streets?: [number, number]; half?: number };
if (streets) {
  console.log(JSON.stringify({ t: 'turn', turn: await streetTurn({ lat: streets[0], lon: streets[1], half: half ?? HALF }, join(process.env.STATE_DIRECTORY ?? '.', 'mapdata')) }));
  process.exit(0);
}
await run().then(finish, (e: Error & { known?: Partial<Result> }) => finish({ ...e.known, verdict: 'error', reply: 'Something went wrong while making this map. Please try again.', notes: `${e.name}: ${e.message}`.slice(0, 400) }));
process.exit(0);
