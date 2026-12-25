import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MapId, Mode, TankClass, Team, TICK_RATE } from '../src/shared/config.ts';
import { Goal, HOLD, waveOf } from '../src/shared/goals.ts';
import { Match } from '../src/shared/match.ts';
import { MAPS } from '../src/shared/maps.ts';

const start = (goal: Goal, map: MapId = MapId.Village, seed = 3) => {
  const m = new Match({ seed, map, mode: Mode.Solo, goal });
  return { m, seat: m.addSeat(1, 'A', Team.A, true) };
};
const run = (m: Match, seconds: number, each: () => void = () => {}): void => {
  for (let i = 0; i < seconds * TICK_RATE && !m.over; i++) {
    each();
    m.step();
    m.events.length = 0;
  }
};

test('waves grow, and every fifth brings a command tank', () => {
  for (let n = 1; n < 30; n++) {
    assert.ok(waveOf(n + 1).length >= waveOf(n).length - 1);
    assert.equal(waveOf(n).includes(TankClass.Command), n % 5 === 0);
  }
  assert.ok(waveOf(1).length <= 5 && waveOf(60).length <= 27);
});

test('the next wave comes after a rest when all machines are gone, and they do come', () => {
  for (const { id } of MAPS) {
    const { m, seat } = start(Goal.Waves, id);
    const me = seat.tank!;
    assert.equal(m.tanks.length, 1);
    run(m, 5);
    assert.equal(m.goals.stage.wave, 0);
    const near = (): number => Math.min(...m.tanks.filter((t) => t !== me).map((t) => Math.hypot(t.body.x - me.body.x, t.body.z - me.body.z)));
    run(m, 14, () => { me.hp = 900; });
    assert.equal(m.goals.stage.wave, 1);
    assert.equal(m.goals.stage.left, waveOf(1).length);
    assert.ok(m.tanks.length > 3, `map ${id}: ${m.tanks.length} tanks`);
    const first = near();
    run(m, 25, () => { me.hp = 900; });
    assert.ok(near() < Math.min(first, 170), `map ${id}: from ${first} to ${near()}`);
    const [one] = m.tanks.filter((o) => o !== me);
    for (const t of m.tanks.filter((o) => o !== me && o !== one)) m.hurt(t, 99999, me, Team.A, false);
    run(m, 1.1);
    assert.equal(m.goals.stage.last.length, 1);
    for (const t of m.tanks.filter((o) => o !== me)) m.hurt(t, 99999, me, Team.A, false);
    run(m, 3);
    assert.equal(m.goals.stage.left, 0);
    assert.equal(m.goals.stage.wave, 1);
    run(m, 9);
    assert.equal(m.goals.stage.wave, 2);
    m.hurt(me, 99999, null, Team.Machines, false);
    assert.equal(m.winner, Team.Machines);
  }
});

test('the hill counts for whoever is alone on it, and a lost tank comes back', () => {
  for (const { id } of MAPS) {
    const { m, seat } = start(Goal.Hill, id);
    const { hill } = m.goals.stage;
    assert.ok(hill && m.nav.path(seat.tank!.body.x, seat.tank!.body.z, hill.x, hill.z).length, `map ${id}`);
    assert.ok(!m.tanks.some((t) => t.site >= 0));
    m.hurt(seat.tank!, 99999, null, Team.Machines, false);
    assert.equal(m.over, false);
    run(m, 15);
    assert.ok(seat.tank);
    const stay = (): void => {
      if (!seat.tank) return;
      Object.assign(seat.tank.body, { x: hill.x, z: hill.z, v: 0 });
      seat.tank.hp = 900;
      for (const t of m.tanks) if (t !== seat.tank && Math.hypot(t.body.x - hill.x, t.body.z - hill.z) < 40) m.hurt(t, 99999, seat.tank, Team.A, false);
    };
    run(m, HOLD + 20, stay);
    assert.equal(m.winner, Team.A, `map ${id}: ${m.goals.stage.held}`);
  }
});

test('machines take a hill that nobody defends', () => {
  let won = 0;
  for (const { id } of MAPS) {
    const { m, seat } = start(Goal.Hill, id);
    run(m, 300, () => { if (seat.tank) seat.tank.hp = 900; });
    if (m.winner === Team.Machines) won++;
    else assert.ok(m.goals.stage.held[1] > 20, `map ${id}: ${m.goals.stage.held}`);
  }
  assert.ok(won >= 2, String(won));
});
