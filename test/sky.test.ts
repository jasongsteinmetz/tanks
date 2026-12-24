import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DT, MapId, Mode, Team } from '../src/shared/config.ts';
import { MAPS } from '../src/shared/maps.ts';
import { Match } from '../src/shared/match.ts';
import { sameSky, skyOf, Time, VISION, Weather, WEATHERS } from '../src/shared/sky.ts';
import { lightOf } from '../src/client/gfx/light.ts';

test('snow falls only on the German towns, never in Tampa, and dust only blows in the desert', () => {
  for (const p of MAPS) {
    const desert = p.id === MapId.Desert;
    assert.equal(p.weathers.includes(Weather.Snow), !desert && p.id !== MapId.Tampa, p.name);
    assert.equal(p.weathers.includes(Weather.Dust), desert, p.name);
    for (const w of [Weather.Clear, Weather.Cloudy, Weather.Rain, Weather.Storm, Weather.Fog]) assert.ok(p.weathers.includes(w), `${p.name}: ${WEATHERS[w]}`);
    assert.ok(p.weathers.includes(p.sky.weather));
  }
});

test('a sky that a map cannot have becomes its usual one', () => {
  const desert = MAPS[MapId.Desert]!;
  assert.deepEqual(skyOf(desert, { time: Time.Night, weather: Weather.Snow }), { time: Time.Night, weather: Weather.Clear });
  assert.deepEqual(skyOf(desert, { time: Time.Dusk, weather: Weather.Dust }), { time: Time.Dusk, weather: Weather.Dust });
  for (const odd of [undefined, null, 'night', 7, {}, { time: 9, weather: -1 }, { time: '1', weather: [2] }, { time: NaN, weather: 1.5 }]) assert.ok(sameSky(skyOf(desert, odd), desert.sky));
});

test('every time of day and weather has a usable light', () => {
  for (const p of MAPS) for (const time of Object.values(Time)) for (const weather of p.weathers) {
    const l = lightOf({ time, weather }, !!p.dry);
    for (const v of [l.haze, l.power, l.fill, l.exposure, ...l.air, ...l.ambient]) assert.ok(v > 0 && v < 10);
  }
});

test('the sky changes nothing about the map itself', () => {
  const plain = new Match({ seed: 5, mode: Mode.Versus });
  const snow = new Match({ seed: 5, mode: Mode.Versus, sky: { time: Time.Day, weather: Weather.Snow } });
  assert.deepEqual(snow.world.solids, plain.world.solids);
  assert.deepEqual(snow.world.sky, { time: Time.Day, weather: Weather.Snow });
});

/** Whether a computer tank sees one that has just fired, `far` metres down the open road. */
function noticed(weather: Weather, far: number): boolean {
  const m = new Match({ seed: 3, map: MapId.Desert, mode: Mode.Versus, sky: { time: Time.Day, weather } });
  const seat = m.addSeat(1, 'Ann', Team.A, true);
  const bot = m.addSeat(-1, 'Bot', Team.B, false);
  for (let i = 0; i < 1 / DT; i++) m.step();
  const { street } = m.world.plan.views;
  const place = (t: NonNullable<typeof seat.tank>, along: number, yaw: number): void => {
    Object.assign(t.body, { x: street.x + Math.sin(street.yaw) * along, z: street.z + Math.cos(street.yaw) * along, yaw, turret: 0, v: 0 });
  };
  const [a, b] = [seat.tank!, bot.tank!];
  for (let i = 0; i < 2 / DT; i++) {
    a.protect = b.protect = 0;
    a.sinceFire = 0;
    place(a, far, street.yaw);
    place(b, 0, street.yaw);
    m.step();
    if (b.brain?.visible && b.brain.target === a.id) return true;
  }
  return false;
}

test('fog and dust hide a tank from the computer that clear air would show', () => {
  assert.ok(VISION[Weather.Fog]! < 95 && VISION[Weather.Dust]! < 95);
  assert.equal(noticed(Weather.Clear, 95), true);
  assert.equal(noticed(Weather.Fog, 95), false);
  assert.equal(noticed(Weather.Dust, 95), false);
  assert.equal(noticed(Weather.Fog, 40), true);
});
