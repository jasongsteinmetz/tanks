import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forget, gather, hasCode, idIn, merge, mine, remember } from '../src/client/mymaps.ts';

test('a map is found in its number or in a whole link', () => {
  for (const t of ['kwwn5up94k', ' KWWN5up94k ', 'https://go.playyourmap.com/?made=kwwn5up94k', 'go.playyourmap.com/?map=1&made=kwwn5up94k&time=day']) assert.equal(idIn(t), 'kwwn5up94k');
  for (const t of ['', 'abc', 'Schlossplatz, Stuttgart', 'https://go.playyourmap.com/', '../../etc/passwd', '?made=a"b']) assert.equal(idIn(t), null);
});

test('the list has the last opened map first and survives nonsense', () => {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } });
  remember({ id: 'aaaa', place: 'A' });
  remember({ id: 'bbbb', place: 'B' });
  remember({ id: 'aaaa', place: 'A' });
  assert.deepEqual(mine().map((m) => m.id), ['aaaa', 'bbbb']);
  forget('aaaa');
  assert.deepEqual(mine(), [{ id: 'bbbb', place: 'B' }]);
  for (const bad of ['{', '5', '[null,{"id":"<x>","place":"X"}]']) {
    store.set('tanks.maps', bad);
    assert.deepEqual(mine(), []);
  }
});

test('maps of the map maker come below the opened ones, and deleted ones go', () => {
  localStorage.setItem('tanks.maps', JSON.stringify([{ id: 'opened', place: 'O' }, { id: 'erased', place: 'E' }]));
  merge([{ id: 'newest', place: 'N', ok: true }, { id: 'erased', place: 'E', ok: true, gone: true }, { id: 'opened', place: 'O', ok: true }, { id: 'failed', place: '', ok: false }, { id: 'newest', place: 'N', ok: true }]);
  assert.deepEqual(mine().map((m) => m.id), ['opened', 'newest']);
});

test('a wrong code is not kept', async () => {
  const real = globalThis.fetch;
  let answer = new Response(JSON.stringify({ error: 'This code is not right.' }), { status: 403 });
  globalThis.fetch = () => Promise.resolve(answer);
  assert.equal(await gather('nonsense'), 'This code is not right.');
  assert.equal(hasCode(), false);
  answer = new Response(JSON.stringify({ last: [{ id: 'fresh', place: 'F', ok: true }] }));
  assert.equal(await gather('right one'), '');
  assert.equal(hasCode(), true);
  assert.ok(mine().some((m) => m.id === 'fresh'));
  globalThis.fetch = real;
});
