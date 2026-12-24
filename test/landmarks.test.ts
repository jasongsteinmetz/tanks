import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { sheet } from '../src/landmarks/draw.ts';
import { type Candidate, siteOf } from '../src/landmarks/find.ts';
import { type Entry, Library, within } from '../src/landmarks/library.ts';
import type { Found, Modelled } from '../src/landmarks/main.ts';
import { parse } from '../src/landmarks/model.ts';
import { PICTURES } from '../src/landmarks/paints.ts';
import { solids } from '../src/landmarks/solids.ts';
import type { Area } from '../src/mapdata/area.ts';
import { makePlace } from '../src/mapdata/make.ts';
import { Landmarks, type Site } from '../src/server/landmarks.ts';
import { build, mistakes, type Model } from '../src/shared/shapes.ts';

const known = new Set(Object.keys(PICTURES));
/** A gate: two towers with a beam between them, high enough for tanks. */
const gate: Model = {
  paints: { stone: 'wall-limestone', dark: { color: '#333333' } },
  groups: { main: [{ use: 'tower', at: [10, 0, 0], mirror: 'x' }, { box: [14, 3, 5], at: [0, 6, 0], paint: 'stone' }], tower: [{ box: [6, 12, 6], paint: 'stone' }, { prism: [[-3, -3], [3, -3], [3, 3], [-3, 3]], h: 4, top: 0, at: [0, 12, 0], paint: 'dark' }] },
};
const entry = (more: Partial<Entry> = {}): Entry => ({ id: 'Q1', name: 'Old Gate', lat: 40, lon: -100, yaw: 0, osm: 'w7', links: 50, model: gate, firm: solids(gate), made: '2026-01-01T00:00:00Z', usd: 0.5, seconds: 100, looks: 1, ...more });

test('a model is checked before it is drawn', () => {
  assert.deepEqual(mistakes(gate, known), []);
  const wrong = (groups: unknown, paints: unknown = gate.paints): string[] => mistakes({ paints, groups }, known);
  assert.ok(wrong({}).length, 'without main');
  assert.ok(wrong({ main: [{ box: [1, 1, 1], paint: 'gold' }] }).length, 'unknown paint');
  assert.ok(wrong({ main: [{ box: [1, 1], paint: 'dark' }] }).length, 'a box needs three sizes');
  assert.ok(wrong({ main: [{ use: 'main' }] }).length, 'a group in itself');
  assert.ok(wrong({ main: [{ box: [1, 1, 1], paint: 'x' }] }, { x: 'wall-nonsense' }).length, 'unknown picture');
  assert.ok(wrong({ main: [{ box: [1, 1, 1], paint: 'dark', row: { n: 100000, step: [1, 0, 0] } }] }).length, 'far too much');
  assert.ok(build(gate).triangles < 100);
  assert.equal(sheet(gate).subarray(1, 4).toString(), 'PNG');
  assert.deepEqual(parse('Here it is:\n```json\n{"done": true}\n```'), { done: true });
});

test('tanks pass below what hangs high enough, and not through what stands on the ground', () => {
  const { boxes, height } = solids(gate);
  const hit = (x: number, z: number): boolean => boxes.some(([a, b, hx, hz]) => Math.abs(x - a) < hx && Math.abs(z - b) < hz);
  assert.ok(hit(10, 0) && hit(-10, 0) && !hit(0, 0));
  assert.equal(height, 16);
});

test('the library finds what lies in a turned square, and keeps what was decided', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tanks-landmarks-'));
  try {
    const lib = new Library(dir);
    assert.deepEqual(await lib.inside(40, -100, 500), []);
    await lib.save(entry());
    assert.equal((await lib.inside(40, -100, 500))[0]!.name, 'Old Gate');
    // 640 m to the north and east at once is outside of the square, unless a corner points there.
    const [lat, lon] = [40 - 420 / 111_320, -100 - 420 / 85_277];
    assert.equal(within({ lat: 40, lon: -100 }, lat, lon, 500, 0), true);
    assert.equal(within({ lat: 40, lon: -100 }, lat, lon, 500, 45), false);
    await lib.judge({ Q2: { name: 'Shop', score: 2, why: 'plain' } });
    await lib.judge({ Q3: { name: 'Hut', score: 1, why: 'plain' } });
    assert.deepEqual(Object.keys(await lib.verdicts()), ['Q2', 'Q3']);
    await lib.pay({ what: 'model', ok: true, usd: 0.25, seconds: 3 });
    await lib.pay({ what: 'choice', ok: true, usd: 0.5, seconds: 3 });
    assert.equal(await lib.spent(), 0.75);
  } finally {
    await rm(dir, { recursive: true });
  }
});

/** Streets in a grid with one house in each block, and the gate's building in the middle. */
function town(): Area {
  const roads: Area['roads'] = [];
  for (let i = -5; i <= 5; i++) {
    const line = Array.from({ length: 51 }, (_, k) => -1000 + k * 40);
    roads.push({ kind: 'residential', name: `Street ${i}`, points: line.map((v) => [i * 120, v]) }, { kind: 'residential', name: `Avenue ${i}`, points: line.map((v) => [v, i * 120 + 60]) });
  }
  const house = (x: number, z: number, r: number, osm?: string): Area['buildings'][number] => ({ outline: [[x - r, z - r], [x + r, z - r], [x + r, z + r], [x - r, z + r]], tags: { building: 'yes' }, ...(osm && { osm }) });
  const buildings = [house(60, 0, 14, 'w7'), house(66, 20, 3)];
  for (let i = -5; i < 5; i++) for (let k = -4; k <= 4; k++) if (i !== 0 || k !== 0) buildings.push(house(i * 120 + 60, k * 120, 20));
  const n = 71;
  return { lat: 40, lon: -100, half: 700, release: 'test', sources: ['OpenStreetMap'], roads, buildings, rails: [], water: [], ground: [], trees: [], terrain: { n, step: 20, heights: new Float32Array(n * n) } };
}

test('a landmark takes the place of its building on a map', async () => {
  const at = { lat: 40, lon: -100 + 60 / (111_320 * Math.cos((40 * Math.PI) / 180)) };
  const ask = { key: 'x', name: 'X', place: 'X', story: '', lat: 40, lon: -100, half: 500 };
  const plain = (await makePlace(town(), ask)).data;
  const { data } = await makePlace(town(), { ...ask, landmarks: [entry(at)] });
  assert.equal(plain.marks?.length ?? 0, 0);
  assert.equal(data.marks!.length, 1);
  const mark = data.marks![0]!;
  assert.ok(Math.abs(mark.at[0]! - 600) < 12 && Math.abs(mark.at[1]!) < 12, `${mark.at}`);
  assert.deepEqual(mark.model, gate);
  // Its own building is gone, and the others stay.
  assert.equal(data.houses.filter((h) => h.own).length, 1);
  assert.ok(data.houses.length <= plain.houses.length);
  assert.equal(data.names![0]!.text, 'Old Gate');
});

const site = (id: string): Site => ({ id, at: [1, 2], half: 500, place: id });
const wanted = (id: string): Found['missing'][number] => ({ c: { id, name: id, about: '', kinds: '', lat: 1, lon: 2, links: 3 } as Candidate, site: { lat: 1, lon: 2, yaw: 0, done: false } });
const until = async (ok: () => boolean): Promise<void> => {
  for (let i = 0; i < 300 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(ok());
};

test('landmarks are modelled one after another, and the map is made again after each', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tanks-landmarks-'));
  try {
    const events: string[] = [];
    let poor = false;
    const opt = {
      dir, monthly: 50, rest: 60,
      alone: <T>(work: () => Promise<T>): Promise<T> => work(),
      again: async (s: Site): Promise<boolean> => { events.push(`again ${s.id}`); return true; },
      run: async (job: object): Promise<Found | Modelled> => {
        const { model } = job as { model?: Found['missing'][number] };
        if (!model) return { t: 'found', best: ['Q1', 'Q2', 'Q3'], missing: [wanted('Q2'), wanted('Q3')], usd: 0 };
        events.push(`model ${model.c.id}`);
        if (poor) return { t: 'modelled', ok: false, broke: true, usd: 0, seconds: 0, notes: 'no money' };
        return { t: 'modelled', ok: model.c.id !== 'Q3', broke: false, usd: 1, seconds: 1, notes: '' };
      },
    };
    const l = new Landmarks(opt);
    l.add(site('a'));
    assert.equal(l.progress('a')!.state !== 'done', true);
    await until(() => l.progress('a')!.state === 'done');
    assert.deepEqual(events, ['model Q2', 'again a', 'model Q3'], 'a failed one changes nothing');
    assert.deepEqual(l.progress('a')!.ready, ['Q1', 'Q2']);
    // Without money the map waits in line, also through a restart, and is tried again later.
    poor = true;
    events.length = 0;
    l.add(site('b'));
    await until(() => l.progress('b')?.paused === true);
    assert.deepEqual(events, ['model Q2']);
    assert.match(await readFile(join(dir, 'landmarks', 'waiting.json'), 'utf8'), /"b"/);
    assert.equal(new Landmarks(opt).progress('b')!.state, 'waiting');
    poor = false;
    await until(() => events.length >= 4);
    // The limit of a month stops before a model is started.
    events.length = 0;
    await l.library.pay({ what: 'model', ok: true, usd: 49, seconds: 1 });
    l.add(site('c'));
    await until(() => l.progress('c')?.paused === true);
    assert.deepEqual(events, []);
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('a landmark is matched with its own building', () => {
  const a = town();
  const c = { id: 'Q1', name: 'Old Gate', about: '', kinds: 'gate', lat: 40, lon: -100 + 62 / (111_320 * Math.cos((40 * Math.PI) / 180)), links: 9 } as Candidate;
  assert.equal(siteOf(c, a).osm, 'w7');
});
