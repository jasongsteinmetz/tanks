import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REPAIR_SECONDS, REPAIR_WAIT } from '../src/shared/arms.ts';
import { Btn, Level, LEVELS, Mode, Part, SPECS, Team, TICK_RATE } from '../src/shared/config.ts';
import { Match } from '../src/shared/match.ts';

test('hull repairs run out and give less each time, broken tracks can always be mended', () => {
  const m = new Match({ seed: 3, mode: Mode.Solo, level: Level.Hard });
  const seat = m.addSeat(1, 'P', Team.A, true);
  const tank = seat.tank!;
  m.tanks = [tank];
  const level = LEVELS[Level.Hard]!;
  let seq = 0;
  // Holds the repair key for long enough, and says how much of the hull came back.
  const repair = (hp: number, parts = 0): number => {
    tank.hp = hp;
    tank.body.parts = parts;
    for (let i = 0; i < (REPAIR_SECONDS + REPAIR_WAIT + 1) * TICK_RATE; i++) {
      m.tanks = [tank];
      m.pushInput(seat, { seq: ++seq, seen: m.tick, buttons: i < (REPAIR_SECONDS + 0.5) * TICK_RATE ? Btn.Repair : 0, aimYaw: 0, aimPitch: 0 });
      m.step();
      m.events.length = 0;
    }
    return (tank.hp - hp) / SPECS[tank.body.cls]!.hp;
  };
  let want: number = level.mend;
  for (let i = 0; i < level.repairs; i++) {
    const got = repair(100);
    assert.ok(Math.abs(got - want) < 0.01, `repair ${i + 1} gave ${got}, not ${want}`);
    want *= 0.7;
  }
  assert.equal(tank.arms.mends, 0);
  assert.equal(repair(100), 0);
  assert.equal(repair(100, Part.TrackL), 0);
  assert.equal(tank.body.parts, 0);
});

