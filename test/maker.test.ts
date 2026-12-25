import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Result } from '../src/maker/main.ts';
import { read } from '../src/maker/ask.ts';
import { crossing, onEarth, TOWNS, townAt } from '../src/maker/spot.ts';
import { judge, trial } from '../src/maker/trial.ts';
import { Maker } from '../src/server/maker.ts';
import { serve } from '../src/server/main.ts';
import { MapId } from '../src/shared/config.ts';
import { joinRings } from '../src/mapdata/make.ts';
import { MAPS } from '../src/shared/maps.ts';
import { fillRing } from '../src/shared/place.ts';

const place = { verdict: 'place', name: 'Moab', place: 'Moab, Utah', story: 'Hunt.', lat: 38.57, lon: -109.55, reply: '', ideas: [] };

test('an answer is checked before it is used', () => {
  assert.equal(read(JSON.stringify(place)).verdict, 'place');
  assert.equal(read(JSON.stringify({ ...place, lat: 48.85, lon: 2.35 })).verdict, 'place', 'Paris counts too');
  assert.equal(read(JSON.stringify({ ...place, lat: 0, lon: 0 })).verdict, 'unknown');
  assert.equal(read(JSON.stringify({ ...place, lat: -89, lon: 10 })).verdict, 'unknown');
  assert.equal(read(JSON.stringify({ ...place, lat: 'x' })).verdict, 'unknown');
  assert.equal(read(JSON.stringify({ ...place, place: '<img src=x>' })).place.includes('<'), false);
  const broad = read(JSON.stringify({ ...place, verdict: 'too_broad', reply: 'Too big', ideas: ['a', 'b', 'c', 'd', 'e'] }));
  assert.equal(broad.ideas.length, 4);
});

test('a picked point is named after the streets in its middle, and after the city around it', () => {
  const road = (name: string | undefined, z: number, kind = 'residential') => ({ name, kind, points: [[-50, z], [50, z]] as [number, number][] });
  assert.deepEqual(crossing({ roads: [road('Far Road', 300), road('Main Street', -4), road('Alley', 1, 'service'), road(undefined, 0), road('Oak Avenue', 30)] }), { name: 'Main Street', place: 'Main Street and Oak Avenue' });
  assert.ok(crossing({ roads: [road('A Very Long Name For A Little Street', 0)] }).name.length <= 24);
  assert.equal(crossing({ roads: [] }).name, 'Your map');
  assert.ok(onEarth(27.95, -82.46) && onEarth(-33.9, 151.2) && !onEarth(89, 0));
  for (const [lat, lon, name] of [[48.8584, 2.2945, 'Paris'], [-33.8568, 151.2153, 'Sydney'], [41.3915, 2.165, 'Barcelona'], [0, -30, '']] as const) assert.equal(townAt(lat, lon), name);
  assert.ok(TOWNS.length > 8000 && TOWNS.every((t) => onEarth(t[2], t[3]) || Math.abs(t[3]) > 179));
});

test('drivers approve of a known map and complain about a dead one', () => {
  assert.deepEqual(judge(trial(MAPS[MapId.Tampa]!, 5)), []);
  assert.ok(judge({ hits: 3, kills: 0, first: Infinity, least: 20, still: 0.9 }).length >= 4);
});

test('the map maker asks for a code, works one by one, stops at the limit and keeps a record', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maker-'));
  let [running, most] = [0, 0];
  let picked: unknown;
  let looked = 0;
  let turned: unknown;
  const work = async ({ text, at, turn }: { text: string; at?: [number, number]; turn?: number }): Promise<Result> => {
    [picked, turned] = [at, turn];
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 30));
    running--;
    if (text === 'crash') throw new Error('boom');
    return { t: 'done', ok: text === 'Moab', verdict: text === 'Moab' ? 'place' : 'too_broad', reply: 'r', ideas: ['i'], usd: 0.01, steps: [], seconds: 1, memoryMb: 1 };
  };
  const maker = new Maker({ dir, code: 'open-sesame', daily: 4, work, streets: async () => { if (++looked > 1) throw new Error('offline'); return -28; } });
  const s = await serve({ port: 0, host: '127.0.0.1', maker });
  const call = async (msg: object): Promise<{ status: number; data: Record<string, never> }> => {
    const r = await fetch(`http://127.0.0.1:${s.port}/api/maker`, { method: 'POST', body: JSON.stringify(msg) });
    return { status: r.status, data: await r.json() as Record<string, never> };
  };
  const code = 'open-sesame';
  assert.equal((await call({ code: 'wrong', t: 'make', text: 'Moab' })).status, 403);
  assert.equal((await call({ code, t: 'make', text: 'x' })).status, 400);
  for (const at of [[89, 2.35], ['x', 1], [28], 'here']) assert.equal((await call({ code, t: 'make', at })).status, 400, JSON.stringify(at));
  for (const half of [806, 100, 450.5, 'x']) assert.equal((await call({ code, t: 'make', text: 'Moab', half })).status, 400, 'only widths that are offered here');
  assert.equal(((await call({ code, t: 'cities' })).data.cities as unknown[]).length, 100);
  const { halves, usual } = (await call({ code, t: 'cities' })).data;
  assert.deepEqual([halves, usual], [[403, 570, 700], 570], 'up to 1,400 m, and 1,140 m unless somebody asks');
  assert.ok(((await call({ code, t: 'world' })).data.towns as unknown[]).length > 8000);
  for (const [at, turn] of [[[36.16, -86.78], -28], [[36.16, -86.78], -28], [[1, 1], null]] as const) assert.deepEqual((await call({ code, t: 'streets', at })).data, { turn }, 'found once, kept, and no harm without a connection');
  assert.equal((await call({ code, t: 'streets' })).status, 400);
  assert.equal((await call({ code, t: 'make', at: [36.16, -86.78], turn: 'x' })).status, 400);
  const ids: string[] = [];
  for (const text of ['Moab', 'Texas', 'crash']) ids.push((await call({ code, t: 'make', text })).data.id);
  assert.equal((await call({ code, t: 'make', text: 'Moab' })).status, 429, 'three wait already');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(most, 1);
  const look = (await call({ code, t: 'look', id: ids[1] })).data as unknown as { state: string; result: Result };
  assert.equal(look.state, 'done');
  assert.deepEqual(look.result.ideas, ['i']);
  const sum = (await call({ code, t: 'record' })).data as unknown as Record<string, number>;
  assert.deepEqual([sum.requests, sum.tried, sum.made, sum.turnedDown], [3, 2, 1, 1]);
  assert.equal((await call({ code, t: 'make', at: [27.959812, -82.4371], turn: 30.04 })).status, 200);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal((await call({ code, t: 'make', text: 'Moab' })).status, 429, 'enough for today');
  assert.deepEqual([picked, turned], [[27.95981, -82.4371], 30]);
  assert.equal((await readFile(join(dir, 'record.jsonl'), 'utf8')).trim().split('\n').length, 4);
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/made/..%2frecord.json`)).status, 404);
  for (let i = 0; i < 10; i++) await call({ code: `guess${i}`, t: 'record' });
  assert.equal((await call({ code, t: 'record' })).status, 429, 'guessing is slowed down');
  await s.close();
  await rm(dir, { recursive: true, force: true });
});

test('a typed place is looked up first, and its map keeps the name unless the square is moved away', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maker-'));
  const got: Record<string, unknown>[] = [];
  const work = async (job: { text: string; find?: true }): Promise<Result> => {
    got.push(job);
    const rest: Omit<Result, 'ok' | 'verdict'> = { t: 'done', usd: 0.01, steps: [], seconds: 1, memoryMb: 1 };
    return job.find ? { ...rest, ok: true, verdict: 'found', name: 'Kelley', place: 'Kelley Barracks, Stuttgart', story: 'S', lat: 48.7, lon: 9.2 } : { ...rest, ok: true, verdict: 'place', name: 'x', place: job.text };
  };
  const maker = new Maker({ dir, code: 'open-sesame', daily: 2, work });
  const s = await serve({ port: 0, host: '127.0.0.1', maker });
  const call = async (msg: object): Promise<Record<string, never>> => (await fetch(`http://127.0.0.1:${s.port}/api/maker`, { method: 'POST', body: JSON.stringify({ code: 'open-sesame', ...msg }) })).json() as Promise<Record<string, never>>;
  const done = async (msg: object): Promise<{ id: string; result: Result }> => {
    const { id } = await call(msg);
    await new Promise((r) => setTimeout(r, 30));
    return await call({ t: 'look', id }) as unknown as { id: string; result: Result };
  };
  const found = await done({ t: 'find', text: 'kelley barracks' });
  assert.deepEqual([found.result.verdict, found.result.lat, found.result.lon], ['found', 48.7, 9.2]);
  await done({ t: 'make', at: [48.702, 9.2], of: found.id });
  assert.deepEqual(got.at(-1)!.spot, { name: 'Kelley', place: 'Kelley Barracks, Stuttgart', story: 'S', lat: 48.702, lon: 9.2 });
  await done({ t: 'make', at: [48.71, 9.2], of: found.id });
  assert.equal(got.at(-1)!.spot, undefined, 'too far away');
  assert.ok((await call({ t: 'make', at: [48.71, 9.2] })).error, 'enough maps for today');
  assert.equal((await done({ t: 'find', text: 'moab' })).result.verdict, 'found', 'looking up still works');
  const sum = await call({ t: 'record' }) as unknown as Record<string, number>;
  assert.deepEqual([sum.requests, sum.made, sum.turnedDown], [2, 2, 0]);
  assert.ok(Math.abs(sum.usd! - 0.04) < 1e-9, 'the cost of looking up counts');
  await s.close();
  await rm(dir, { recursive: true, force: true });
});

test('only the owner deletes maps, and the file is put aside', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maker-'));
  let half: unknown;
  const work = async (job: { key: string; half: number }): Promise<Result> => {
    half = job.half;
    await writeFile(join(dir, 'made', `${job.key}.json`), '{}');
    return { t: 'done', ok: true, verdict: 'place', name: 'x', place: 'X', usd: 0, steps: [], seconds: 1, memoryMb: 1 };
  };
  const [code, owner] = ['open-sesame', 'the-owner-has-a-longer-one'];
  const s = await serve({ port: 0, host: '127.0.0.1', maker: new Maker({ dir, code, owner, work }) });
  const at = `http://127.0.0.1:${s.port}`;
  const call = async (msg: object): Promise<{ status: number; data: Record<string, never> }> => {
    const r = await fetch(`${at}/api/maker`, { method: 'POST', body: JSON.stringify(msg) });
    return { status: r.status, data: await r.json() as Record<string, never> };
  };
  const { id } = (await call({ code, t: 'make', at: [36.1, -86.7], half: 455 })).data;
  const other = (await call({ code: owner, t: 'make', at: [36.1, -86.7] })).data.id;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(half, 570);
  assert.equal((await fetch(`${at}/made/${id}.json`)).status, 200);
  assert.equal((await call({ code, t: 'delete', id })).status, 403, 'friends cannot');
  assert.equal((await call({ code: 'guess', t: 'delete', id })).status, 403);
  assert.equal((await call({ code, t: 'record' })).data.owner, undefined);
  assert.equal((await call({ code: owner, t: 'record' })).data.owner, true);
  for (const bad of ['../record', 'nothere', '']) assert.equal((await call({ code: owner, t: 'delete', id: bad })).status, 404);
  assert.equal((await call({ code: owner, t: 'delete', id })).status, 200);
  assert.equal((await fetch(`${at}/made/${id}.json`)).status, 404);
  assert.equal((await fetch(`${at}/made/${other}.json`)).status, 200, 'others stay');
  assert.equal(await readFile(join(dir, 'deleted', `${id}.json`), 'utf8'), '{}');
  const { last } = (await call({ code: owner, t: 'record' })).data as unknown as { last: { id: string; gone?: true }[] };
  assert.deepEqual(last.map((e) => [e.id, e.gone]), [[other, undefined], [id, true]]);
  await s.close();
  await rm(dir, { recursive: true, force: true });
});

test('water around islands leaves the islands dry', () => {
  const square = (x: number, z: number, h: number): [number, number][] => [[x - h, z - h], [x + h, z - h], [x + h, z + h], [x - h, z + h]];
  // One island inside, one that touches the edge, and one behind the first.
  const ring = joinRings([square(0, 0, 100), square(20, 0, 20), square(-80, -80, 20), square(70, 0, 10)]);
  const wet = new Set<string>();
  fillRing(ring, 100, 2, (i, j) => wet.add(`${i * 2 - 100},${j * 2 - 100}`));
  for (const [x, z, want] of [[20, 0, false], [70, 0, false], [-80, -80, false], [0, 50, true], [50, 0, true], [-50, 0, true], [90, 0, true], [20, 30, true]] as const) assert.equal(wet.has(`${x},${z}`), want, `${x}, ${z}`);
});

test('the page has a short address, and old links lead to it', async () => {
  const s = await serve({ port: 0, host: '127.0.0.1', root: 'public' });
  const at = `http://127.0.0.1:${s.port}`;
  const page = await fetch(`${at}/maker`);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /id="wide"/);
  const old = await fetch(`${at}/maker.html`, { redirect: 'manual' });
  assert.equal(old.status, 302);
  assert.equal(old.headers.get('location'), '/maker');
  await s.close();
});
