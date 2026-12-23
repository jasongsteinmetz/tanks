import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Face, Outcome, rayTank, resolveHit } from '../src/shared/ballistics.ts';
import { Part, SHELLS, Shell, SPECS, TankClass } from '../src/shared/config.ts';
import { Rng } from '../src/shared/math.ts';
import { Nav } from '../src/shared/nav.ts';
import { newBody } from '../src/shared/tank.ts';
import { World } from '../src/shared/world.ts';

const ap = { type: Shell.Ap, pen: SHELLS[0]!.pen, damage: SHELLS[0]!.damage };
const he = { type: Shell.He, pen: SHELLS[1]!.pen, damage: SHELLS[1]!.damage };

/** Share of 400 identical shots that end in each outcome. */
function shares(cls: TankClass, shell: typeof ap | typeof he, from: [number, number, number], dir: [number, number, number]): Record<string, number> {
  const rng = new Rng(9);
  const b = newBody(cls, 0, 0, 0, 0);
  const hit = rayTank(b, ...from, ...dir, 100);
  assert.ok(hit, 'the shot must hit');
  const out: Record<string, number> = { Pen: 0, Ricochet: 0, NoPen: 0, Rack: 0, Splash: 0 };
  const names = Object.entries(Outcome);
  for (let i = 0; i < 400; i++) {
    const r = resolveHit(rng, b, hit, shell);
    out[names.find(([, v]) => v === r.outcome)![0]]! += 1 / 400;
  }
  return out;
}

test('hits report the plate they landed on', () => {
  const b = newBody(TankClass.Player, 0, 0, 0, 0);
  assert.equal(rayTank(b, 0, 1, 20, 0, 0, -1, 50)!.face, Face.Front);
  assert.equal(rayTank(b, 0, 1, -20, 0, 0, 1, 50)!.face, Face.Rear);
  assert.equal(rayTank(b, 20, 1, 0, -1, 0, 0, 50)!.face, Face.Side);
  const turret = rayTank(b, 0, 2, 20, 0, 0, -1, 50)!;
  assert.ok(turret.turret && turret.face === Face.Front && Math.abs(turret.nz - 1) < 1e-6);
  assert.equal(rayTank(b, 0, 3, 20, 0, 0, -1, 50), null);
  assert.equal(rayTank(b, 0, 1, 20, 0, 0, -1, 10), null);
});

test('the plates turn with the hull and the turret', () => {
  const b = newBody(TankClass.Player, 5, 0, 5, Math.PI / 2);
  assert.equal(rayTank(b, 25, 1, 5, -1, 0, 0, 50)!.face, Face.Front, 'the nose faces +x');
  b.turret = Math.PI;
  const hit = rayTank(b, 25, 2, 5, -1, 0, 0, 50)!;
  assert.ok(hit.turret && hit.face === Face.Rear && hit.nx > 0.99, 'the turret shows its back');
});

test('frontal armour resists, flanks give way and the rear is weak', () => {
  const front = shares(TankClass.Command, ap, [0.4, 1.3, 20], [0, 0, -1]);
  const side = shares(TankClass.Command, ap, [20, 1.5, 2.5], [-1, 0, 0]);
  const rear = shares(TankClass.Command, ap, [0, 1, -20], [0, 0, 1]);
  assert.ok(front.NoPen! > 0.95, JSON.stringify(front));
  assert.ok(side.Pen! > 0.95, JSON.stringify(side));
  assert.ok(rear.Pen! > 0.95, JSON.stringify(rear));
});

test('steep angles ricochet and stored ammunition blows up', () => {
  const s = Math.sin(1.3);
  const c = Math.cos(1.3);
  const glance = shares(TankClass.Player, ap, [1.8 + 10 * c, 1.2, 1 + 10 * s], [-c, 0, -s]);
  assert.ok(glance.Ricochet! > 0.999, JSON.stringify(glance));
  const rack = shares(TankClass.Drifter, ap, [20, 0.8, -0.5], [-1, 0, 0]);
  assert.ok(rack.Rack! > 0.35 && rack.Rack! < 0.65, JSON.stringify(rack));
});

test('high explosive rarely beats armour but breaks tracks', () => {
  const rng = new Rng(4);
  const b = newBody(TankClass.Player, 0, 0, 0, 0);
  const hit = rayTank(b, 20, 0.6, 2, -1, 0, 0, 50)!;
  let tracks = 0;
  for (let i = 0; i < 200; i++) {
    const r = resolveHit(rng, b, hit, he);
    assert.equal(r.outcome, Outcome.NoPen);
    assert.ok(r.damage > 20 && r.damage < 120, `${r.damage}`);
    if (r.parts & Part.TrackL) tracks++;
  }
  assert.ok(tracks > 140, `${tracks}`);
});

test('shots a player lands on a drifter need two or three hits', () => {
  assert.ok(SPECS[TankClass.Drifter]!.hp / SHELLS[0]!.damage > 1.5);
  assert.ok(SPECS[TankClass.Drifter]!.hp / SHELLS[0]!.damage < 2.5);
});

test('every important place can be reached, across the river too', () => {
  for (const seed of [1, 2, 3, 77]) {
    const w = new World(seed);
    const nav = new Nav(w);
    const places = [...w.spawns[1], ...w.commandSites, ...w.supplies];
    const from = w.spawns[0][0]!;
    const start = performance.now();
    for (const p of places) {
      const route = nav.path(from.x, from.z, p.x, p.z);
      assert.ok(route.length > 1, `seed ${seed}: no route to ${p.x},${p.z}`);
      const end = route.at(-1)!;
      assert.ok(Math.hypot(end.x - p.x, end.z - p.z) < 9, `seed ${seed}: route ends ${Math.hypot(end.x - p.x, end.z - p.z)} m away`);
    }
    const each = (performance.now() - start) / places.length;
    assert.ok(each < 25, `${each.toFixed(1)} ms per route`);
  }
});
