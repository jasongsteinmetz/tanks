// A bare field with one house, for measuring tanks and rays without anything in the way.

import { MapId } from '../src/shared/config.ts';
import { Layout, type Plan } from '../src/shared/layout.ts';
import { climate, Time, Weather } from '../src/shared/sky.ts';
import { Kind } from '../src/shared/things.ts';

const spot = { x: -70, z: -100, yaw: 0 };

class Field extends Layout {
  run(): void {
    this.add(Kind.Mass, HOUSE.x, HOUSE.z, HOUSE.hx, HOUSE.hz, 9);
    this.w.spawns[0].push(spot);
    this.w.spawns[1].push({ x: 70, z: 100, yaw: Math.PI });
  }
}

export const HOUSE = { x: 40, z: 20, hx: 8, hz: 6 };

export const FIELD: Plan = {
  id: MapId.Village, key: 'field', name: 'Field', place: 'a field', story: '', fight: [80, 200], half: 292,
  views: { menu: spot, street: spot, open: spot, hill: spot },
  sky: { time: Time.Day, weather: Weather.Clear }, weathers: climate({ snow: false }),
  height: () => 0, deep: () => false, rough: () => 0, wet: () => false, covered: () => false,
  build: (w) => new Field(w, w.seed).run(),
};
