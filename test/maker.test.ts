import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Result } from '../src/maker/main.ts';
import { read } from '../src/maker/ask.ts';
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
  assert.equal(read(JSON.stringify({ ...place, lat: 48.85, lon: 2.35 })).verdict, 'unknown', 'Paris is not in the United States');
  assert.equal(read(JSON.stringify({ ...place, lat: 'x' })).verdict, 'unknown');
  assert.equal(read(JSON.stringify({ ...place, place: '<img src=x>' })).place.includes('<'), false);
  const broad = read(JSON.stringify({ ...place, verdict: 'too_broad', reply: 'Too big', ideas: ['a', 'b', 'c', 'd', 'e'] }));
  assert.equal(broad.ideas.length, 4);
});

test('drivers approve of a known map and complain about a dead one', () => {
  assert.deepEqual(judge(trial(MAPS[MapId.Tampa]!, 5)), []);
  assert.ok(judge({ hits: 3, kills: 0, first: Infinity, least: 20, still: 0.9 }).length >= 4);
});

test('the map maker asks for a code, works one by one, stops at the limit and keeps a record', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'maker-'));
  let [running, most] = [0, 0];
  const work = async ({ text }: { text: string }): Promise<Result> => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 30));
    running--;
    if (text === 'crash') throw new Error('boom');
    return { t: 'done', ok: text === 'Moab', verdict: text === 'Moab' ? 'place' : 'too_broad', reply: 'r', ideas: ['i'], usd: 0.01, steps: [], seconds: 1, memoryMb: 1 };
  };
  const maker = new Maker({ dir, code: 'open-sesame', daily: 4, work });
  const s = await serve({ port: 0, host: '127.0.0.1', maker });
  const call = async (msg: object): Promise<{ status: number; data: Record<string, never> }> => {
    const r = await fetch(`http://127.0.0.1:${s.port}/api/maker`, { method: 'POST', body: JSON.stringify(msg) });
    return { status: r.status, data: await r.json() as Record<string, never> };
  };
  const code = 'open-sesame';
  assert.equal((await call({ code: 'wrong', t: 'make', text: 'Moab' })).status, 403);
  assert.equal((await call({ code, t: 'make', text: 'x' })).status, 400);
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
  assert.equal((await call({ code, t: 'make', text: 'Moab' })).status, 200);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal((await call({ code, t: 'make', text: 'Moab' })).status, 429, 'enough for today');
  assert.equal((await readFile(join(dir, 'record.jsonl'), 'utf8')).trim().split('\n').length, 4);
  assert.equal((await fetch(`http://127.0.0.1:${s.port}/made/..%2frecord.json`)).status, 404);
  for (let i = 0; i < 10; i++) await call({ code: `guess${i}`, t: 'record' });
  assert.equal((await call({ code, t: 'record' })).status, 429, 'guessing is slowed down');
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
