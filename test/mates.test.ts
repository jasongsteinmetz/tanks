import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Btn, Level, Mode, Team } from '../src/shared/config.ts';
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

test('team mates do not stand in the way of the player', () => {
  for (const seed of [1, 2, 3, 5, 7, 8]) {
    const far = [0, 3].map((mates) => {
      const m = new Match({ seed, mode: Mode.Solo, level: Level.Easy });
      const lead = m.addSeat(1, 'Lead', Team.A, true);
      addMates(m, mates);
      // Only the people on the road matter here.
      for (const t of m.tanks) if (!t.seat) t.dormant = true;
      const me = lead.tank!;
      // The first mate starts right in front.
      if (mates) Object.assign(m.seats[1]!.tank!.body, { x: me.body.x + Math.sin(me.body.yaw) * 9, z: me.body.z + Math.cos(me.body.yaw) * 9, yaw: me.body.yaw });
      const { x, z, yaw } = me.body;
      let seq = 0;
      run(m, 9, () => m.pushInput(lead, { seq: ++seq, seen: m.tick, buttons: Btn.Forward, aimYaw: yaw, aimPitch: 0 }));
      return Math.hypot(me.body.x - x, me.body.z - z);
    });
    assert.ok(far[1]! > far[0]! * 0.7, `city ${seed}: ${far[1]!.toFixed(0)} m with team mates, ${far[0]!.toFixed(0)} m alone`);
  }
});
