import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Losses, nextTry } from '../src/client/rescue.ts';

test('a phone that drops the picture gets a more careful way to draw each time', () => {
  const gpu = { gl: false, quality: 1 as const };
  const second = nextTry(0, gpu, true, false)!;
  assert.deepEqual(second, { gl: true, quality: 1 }, 'the older way to draw first');
  assert.deepEqual(nextTry(1, second, true, false), { gl: true, quality: -1 }, 'then the lightest graphics');
  assert.equal(nextTry(4, { gl: true, quality: -1 }, true, false), null, 'and no endless loop');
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
