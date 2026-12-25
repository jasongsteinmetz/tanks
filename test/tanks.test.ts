import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newArms, resupply } from '../src/shared/arms.ts';
import { DRIVABLE, DT, MapId, Mode, SHELLS, SPECS, TankClass, tankOf, Team } from '../src/shared/config.ts';
import { Match, recoilOf } from '../src/shared/match.ts';

test('five tanks can be driven, and anything else becomes the first', () => {
  assert.equal(DRIVABLE.length, 5);
  for (const c of DRIVABLE) assert.equal(tankOf(c), c);
  for (const v of [TankClass.Command, TankClass.Hound, 99, -1, '6', null, undefined]) assert.equal(tankOf(v), TankClass.Player);
  assert.ok(DRIVABLE.every((c) => c < 16), 'the class has four bits on the wire');
});

test('every tank can beat every other from the side, and takes at least three hits', () => {
  for (const a of DRIVABLE) for (const b of DRIVABLE) {
    const [from, to] = [SPECS[a]!, SPECS[b]!];
    assert.ok(SHELLS[0]!.pen * from.penMul > to.armour.side * 1.07, `${from.name} against the side of ${to.name}`);
    assert.ok(SHELLS[0]!.damage * from.damageMul * 2 < to.hp, `${from.name} needs three hits on ${to.name}`);
  }
});

test('shells on board follow the tank, and supplies fill them up', () => {
  for (const c of DRIVABLE) {
    const a = newArms(c);
    assert.equal(a.ap, SPECS[c]!.ap);
    a.ap = a.he = 0;
    for (let i = 0; i < 9; i++) resupply(c, a);
    assert.deepEqual([a.ap, a.he], [SPECS[c]!.ap, SPECS[c]!.he]);
    assert.ok(recoilOf(c) > 0.4 && recoilOf(c) < 1.6, `recoil of ${SPECS[c]!.name}`);
  }
});

test('a chosen tank comes back after it was destroyed, and replaces the tank of a computer driver', () => {
  const m = new Match({ seed: 4, map: MapId.Desert, mode: Mode.Versus });
  const seat = m.addSeat(1, 'A', Team.A, true, TankClass.T72);
  const bot = m.addSeat(2, 'B', Team.B, false);
  assert.equal(seat.tank!.body.cls, TankClass.T72);
  m.takeSeat(bot, 'C', TankClass.Sherman);
  assert.equal(bot.tank!.body.cls, TankClass.Sherman);
  assert.equal(bot.tank!.brain, null);
  assert.equal(m.tanks.filter((t) => t.seat === bot).length, 1);
  seat.tank!.hp = 0;
  (m as unknown as { destroy: (t: unknown, rack: boolean) => void }).destroy(seat.tank, false);
  assert.equal(seat.tank, null);
  for (let t = 0; t < 30 && !seat.tank; t += DT) m.step();
  assert.equal((seat.tank as { body: { cls: number } } | null)?.body.cls, TankClass.T72);
});
