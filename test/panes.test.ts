import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three/webgpu';
import { facadeLayout, FaceBins } from '../src/client/gfx/facade.ts';
import { Panes } from '../src/client/gfx/panes.ts';

// A block of flats of 24 x 12 m, eight windows by eight floors on its long side.
const house = (): Panes => {
  const panes = new Panes(facadeLayout);
  const f = new FaceBins(false, panes);
  f.at(0, 0).box(-12, 12, -1, 24.8, -6, 6, [1, 1, 9, -1, 1, 1], 0.5, { ox0: -12, ox1: 12, oy: 0, oz0: -6, oz1: 6, sx: 1, sz: 1, sv: 1 });
  panes.finish();
  f.build(new THREE.MeshBasicMaterial());
  return panes;
};

test('a bullet breaks the window it hits, once', () => {
  const p = house();
  // Third window from the left on the fourth floor. Floors are 3.1 m, bays 3 m.
  const [x, y] = [-12 + 2.5 * 3, 3.5 * 3.1 + 0.08];
  const [w, ...rest] = p.smash(x + 0.4, y - 0.5, 6, 0.12, 0.4);
  assert.equal(rest.length, 0);
  assert.ok(Math.hypot(w!.x - x, w!.y - y, w!.z - 6) < 0.01, JSON.stringify(w));
  assert.deepEqual([w!.nx, w!.nz], [0, 1]);
  assert.equal(p.smash(x, y, 6, 0.12, 0.4).length, 0);
  // The same place on the other side is another window.
  assert.equal(p.smash(x, y, -6, 0.12, 0.4).length, 1);
  p.mend();
  assert.equal(p.smash(x, y, 6, 0.12, 0.4).length, 1);
});

test('the wall between windows keeps them whole', () => {
  assert.equal(house().smash(-12 + 3 * 3, 3.5 * 3.1, 6, 0.12, 0.4).length, 0);
});

test('an explosion breaks windows around it, but not behind the building', () => {
  const list = house().smash(0, 12, 6.5, 4.5);
  assert.ok(list.length >= 6 && list.length <= 14, String(list.length));
  assert.ok(list.every((w) => w.nz === 1));
});
