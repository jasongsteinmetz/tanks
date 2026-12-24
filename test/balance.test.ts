import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Level, Mode, TankClass, Team } from '../src/shared/config.ts';
import { Match } from '../src/shared/match.ts';

/** Lets a computer drive alone until the match ends, or for ten minutes. */
function alone(seed: number, level: Level): { seconds: number; down: number } {
  const m = new Match({ seed, mode: Mode.Solo, level });
  m.addSeat(1, 'Bot', Team.A, false);
  while (!m.over && m.time < 600) {
    m.step();
    m.events.length = 0;
  }
  return { seconds: m.time, down: m.destroyed };
}

const seeds = Array.from({ length: 16 }, (_, i) => i + 1);
const middle = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1]!;

test('the levels of single player really differ, and nobody dies at once on the easy ones', () => {
  const [easy, normal, hard] = [Level.Easy, Level.Normal, Level.Hard].map((l) => seeds.map((s) => alone(s, l)));
  const life = (r: { seconds: number }[]): number => middle(r.map((o) => o.seconds));
  // Easy and normal are close for a driver this simple, so only their distance to hard is sure.
  assert.ok(Math.min(life(easy!), life(normal!)) > life(hard!) * 1.2, `lasted ${life(easy!)}, ${life(normal!)} and ${life(hard!)} s`);
  const down = (r: { down: number }[]): number => r.reduce((n, o) => n + o.down, 0);
  assert.ok(down(easy!) > down(hard!) * 1.3, `command tanks: ${down(easy!)} on easy, ${down(hard!)} on hard`);
  assert.ok(life(normal!) > 180, `normal lasts ${life(normal!)} s`);
  assert.ok(easy!.reduce((n, o) => n + o.down, 0) >= 10, 'a plain driver destroys more than one command tank on easy');
});

test('two tanks that see each other but cannot hit do not wait for ever', () => {
  // In this city both once stood still for the rest of the match.
  const m = new Match({ seed: 8, mode: Mode.Solo, level: Level.Easy });
  const seat = m.addSeat(1, 'Bot', Team.A, false);
  let still = 0;
  let longest = 0;
  while (!m.over && m.time < 300 && seat.tank) {
    m.step();
    m.events.length = 0;
    still = seat.tank && Math.abs(seat.tank.body.v) < 0.2 && seat.tank.sinceFire > 5 ? still + 1 : 0;
    longest = Math.max(longest, still);
  }
  assert.ok(longest / 40 < 60, `stood still for ${longest / 40} s`);
});

test('alone, machines do less harm and command tanks take more', () => {
  for (const level of [Level.Easy, Level.Normal, Level.Hard]) {
    const m = new Match({ seed: 3, mode: Mode.Solo, level });
    const seat = m.addSeat(1, 'Bot', Team.A, true);
    const boss = m.tanks.find((t) => t.body.cls === TankClass.Command)!;
    const share = (m as unknown as { harm(t: unknown, team: Team): number }).harm;
    assert.ok(share.call(m, seat.tank, Team.Machines) < 0.5);
    assert.ok(share.call(m, boss, Team.A) > 1);
  }
});
