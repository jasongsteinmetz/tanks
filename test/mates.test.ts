import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Level, Mode, Team } from '../src/shared/config.ts';
import { Match } from '../src/shared/match.ts';
import { addMates } from '../src/shared/session.ts';

const run = (m: Match, seconds: number, each?: () => void): void => {
  const until = m.time + seconds;
  while (!m.over && m.time < until) {
    m.step();
    m.events.length = 0;
    each?.();
  }
};

test('team mates stay near the player', () => {
  for (const seed of [1, 2, 3]) {
    const m = new Match({ seed, mode: Mode.Solo, level: Level.Easy });
    // The player's tank drives by itself here, towards one command tank after the other.
    const lead = m.addSeat(1, 'Lead', Team.A, false);
    addMates(m, 3);
    assert.equal(m.seats.length, 4);
    let near = 0;
    let all = 0;
    run(m, 150, () => {
      if (m.tick % 40 || m.time < 20 || !lead.tank) return;
      for (const s of m.seats) if (s !== lead && s.tank) {
        all++;
        if (Math.hypot(s.tank.body.x - lead.tank.body.x, s.tank.body.z - lead.tank.body.z) < 90) near++;
      }
    });
    assert.ok(near / all > 0.7, `near the player ${Math.round((near / all) * 100)} % of the time in city ${seed}`);
  }
});

test('a lost team mate comes back, and only the loss of the player ends the match', () => {
  const m = new Match({ seed: 4, mode: Mode.Solo, level: Level.Easy });
  const lead = m.addSeat(1, 'Lead', Team.A, true);
  addMates(m, 2);
  const mate = m.seats[1]!;
  mate.tank!.protect = 0;
  m.hurt(mate.tank!, 99999, null as never, Team.Machines, true);
  run(m, 1);
  assert.equal(Boolean(m.over), false);
  assert.equal(mate.tank, null);
  run(m, 11);
  assert.ok(mate.tank, 'the team mate is back');
  lead.tank!.protect = 0;
  m.hurt(lead.tank!, 99999, null as never, Team.Machines, true);
  run(m, 1);
  assert.deepEqual([Boolean(m.over), lead.tank], [true, null]);
});
