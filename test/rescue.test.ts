import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Losses, nextTry, note, story, WAITS } from '../src/client/rescue.ts';

test('a phone that drops the picture gets the lightest one at once, and no endless loop', () => {
  const second = nextTry(0, { gl: false, quality: 1 }, true, false)!;
  assert.deepEqual(second, { gl: true, quality: -1 });
  assert.deepEqual(nextTry(1, second, true, false), second);
  assert.equal(nextTry(4, second, true, false), null);
});

test('it keeps trying for longer than Chrome blocks a page', () => {
  assert.ok(WAITS.reduce((a, b) => a + b) > 125);
});

test('the report tells what happened before, and only the latest of it', () => {
  for (let i = 0; i < 20; i++) note(`thing ${i}`);
  const h = story(performance.now());
  assert.ok(h.includes('thing 19') && h.includes('thing 6') && !h.includes('thing 5,'));
});

test('a computer tries the same again first, and a page in the background keeps its settings', () => {
  assert.deepEqual(nextTry(0, { gl: false, quality: 3 }, false, false), { gl: false, quality: 3 });
  assert.deepEqual(nextTry(1, { gl: false, quality: 3 }, false, false), { gl: true, quality: 3 });
  assert.deepEqual(nextTry(2, { gl: true, quality: 3 }, false, false), { gl: true, quality: 0 });
  assert.deepEqual(nextTry(3, { gl: false, quality: 2 }, true, true), { gl: false, quality: 2 });
});

test('losses that are long over do not count', () => {
  const l = new Losses();
  assert.equal(l.add(0), 0);
  assert.equal(l.add(60_000), 1);
  assert.equal(l.add(340_000), 1);
  assert.equal(l.add(2_000_000), 0);
});
