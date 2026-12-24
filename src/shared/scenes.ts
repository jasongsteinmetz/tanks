// Prepared moments for looking at the game and for automated checks. Only the
// single-player worker and tests use this, never the match server.

import { Cause } from './events.ts';
import { Shell, SPECS, TankClass, Team } from './config.ts';
import type { Match, Seat, Tank } from './match.ts';
import { Kind, type Solid, type Spot, Style, within } from './world.ts';

export const SCENES = ['street', 'firefight', 'sight', 'machines', 'building', 'steeple', 'tanker', 'rack', 'hill', 'interior', 'wall', 'hurt', 'win', 'lose'] as const;
export type Scene = (typeof SCENES)[number];

function put(m: Match, t: Tank, x: number, z: number, yaw: number): void {
  const b = t.body;
  Object.assign(b, { x, z, y: m.world.ground(x, z, 2), yaw, v: 0, w: 0, slip: 0, turret: 0, gun: 0 });
}

export function applyScene(m: Match, seat: Seat, name: Scene): void {
  const me = seat.tank;
  if (!me) return;
  const { world } = m;
  const enemy = (cls: TankClass, ahead: number, side: number, yaw: number, awake = true): Tank => {
    const c = Math.cos(me.body.yaw);
    const s = Math.sin(me.body.yaw);
    const t = m.addMachine(cls, me.body.x + s * ahead + c * side, me.body.z + c * ahead - s * side, yaw);
    if (awake) m.wake(t);
    return t;
  };
  me.hp = SPECS[TankClass.Player]!.hp;
  const { views } = world.plan;
  const go = (s: Spot): void => put(m, me, s.x, s.z, s.yaw);
  /** Faces something from a place some metres away. */
  const face = (x: number, z: number, tx: number, tz: number): void => put(m, me, x, z, Math.atan2(tx - x, tz - z));
  /** Drives to a free place some metres away from which a thing can be seen well. */
  const seek = (x: number, z: number, away: number): void => {
    let best = { x, z: z - away, free: -1 };
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const px = x + Math.sin(a) * away;
      const pz = z + Math.cos(a) * away;
      if (world.buildings.some((o) => within(o, px, pz, 4)) || world.solids.some((s) => Math.hypot(s.x - px, s.z - pz) < 4)) continue;
      const hit = world.raycast(px, world.ground(px, pz, 2) + 2, pz, (x - px) / away, 0, (z - pz) / away, away, true);
      const free = hit ? hit.t : away;
      if (free > best.free + 0.5) best = { x: px, z: pz, free };
    }
    face(best.x, best.z, x, z);
  };
  switch (name) {
    case 'street':
      go(views.street);
      break;
    case 'firefight':
      go(views.open);
      me.hp = 5000;
      enemy(TankClass.Drifter, 62, -4, 0);
      enemy(TankClass.Drifter, 95, 5, 0.3);
      enemy(TankClass.Hound, 48, 6, 0);
      break;
    case 'sight':
      go(views.open);
      enemy(TankClass.Sleeper, 130, 2, 1.2, false);
      break;
    case 'machines': {
      go(views.open);
      me.protect = 60;
      [TankClass.Hound, TankClass.Drifter, TankClass.Command, TankClass.Sleeper, TankClass.Stalker].forEach((cls, i) => enemy(cls, 24, (i - 2) * 7.5, 0.5, false));
      break;
    }
    case 'steeple':
    case 'building': {
      const tower = name === 'steeple' ? world.buildings.find((o) => o.style === Style.Steeple) : undefined;
      if (!world.roads.length || tower) {
        // The next house that falls as a whole, or the church tower, seen from a free place.
        const b = tower ?? world.buildings.filter((o) => !o.hollow && o.style === Style.Townhouse && world.buildingState[o.id] === 0).sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z))[0]!;
        seek(b.x, b.z, tower ? 46 : 30);
        for (let i = 0; i < 3; i++) m.after(1.5 + i * 1.6, () => m.hurtSolid(world.solids[b.first]!, tower ? 900 : 320, 0, 1, Cause.Shell, me));
        break;
      }
      const b = world.buildings.filter((o) => !o.hollow && world.solids[o.first]!.kind === Kind.Collapse && world.buildingState[o.id] === 0).sort((p, q) => Math.hypot(p.x + 40, p.z + 20) - Math.hypot(q.x + 40, q.z + 20))[0]!;
      const road = world.roads.filter((r) => r.vertical).sort((p, q) => Math.abs(p.at - b.x) - Math.abs(q.at - b.x))[0]!;
      const z = b.z - 34;
      put(m, me, road.at, z, Math.atan2(b.x - road.at, b.z - z));
      for (let i = 0; i < 3; i++) m.after(1.5 + i * 1.6, () => m.hurtSolid(world.solids[b.first]!, 320, Math.sign(b.x - road.at), 0, Cause.Shell, me));
      break;
    }
    case 'tanker': {
      const s = world.solids.find((o) => (o.kind === Kind.Tanker || o.kind === Kind.Pump) && !world.state[o.id])!;
      if (world.roads.length) put(m, me, s.x, s.z - 34, 0);
      else seek(s.x, s.z, 34);
      m.after(1.5, () => m.hurtSolid(s, 999, 0, 1, Cause.Shell, me));
      break;
    }
    case 'rack': {
      go(views.open);
      const t = enemy(TankClass.Drifter, 34, 0, 1.5, false);
      m.after(1.5, () => m.hurt(t, 9999, me, me.team, true));
      break;
    }
    case 'hill':
      go(views.hill);
      break;
    case 'interior': {
      const b = world.buildings.find((o) => o.hollow && world.buildingState[o.id] === 0)!;
      put(m, me, b.x, b.z, 0);
      break;
    }
    case 'wall': {
      if (!world.roads.length) {
        // Any garden wall near the middle.
        const s = world.solids.filter((o) => o.kind === Kind.Brick && o.building < 0 && o.hx > 1.5 && !world.state[o.id]).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z))[0]!;
        seek(s.x, s.z, 14);
        me.protect = 60;
        break;
      }
      const open = (o: Solid): boolean => [6, 9, 12, 15, 18].every((d) => !world.solids.some((p) => !world.state[p.id] && Math.abs(p.x - o.x) < p.hx + p.hz + 2 && Math.abs(p.z - o.z + d) < p.hx + p.hz + 1));
      const s = world.solids.filter((o) => o.kind === Kind.Brick && !world.state[o.id] && Math.abs(o.sin) < 0.1 && o.hx > 1.5).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z)).find(open)!;
      put(m, me, s.x, s.z - 14, 0);
      me.protect = 60;
      break;
    }
    case 'hurt':
      me.hp = 210;
      me.body.parts = 1 | 4;
      break;
    case 'win':
      for (const t of [...m.tanks]) if (t.site >= 0) m.hurt(t, 99999, me, me.team, false);
      break;
    case 'lose':
      me.protect = 0;
      m.hurt(me, 99999, null, Team.Machines, false);
      break;
  }
  me.arms.type = Shell.Ap;
}
