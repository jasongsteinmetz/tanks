// Prepared moments for looking at the game and for automated checks. Only the
// single-player worker and tests use this, never the match server.

import { Cause } from './events.ts';
import { Shell, SPECS, TankClass, Team } from './config.ts';
import type { Match, Seat, Tank } from './match.ts';
import { Kind, type Solid } from './world.ts';

export const SCENES = ['street', 'firefight', 'sight', 'machines', 'building', 'tanker', 'rack', 'hill', 'interior', 'wall', 'hurt', 'win', 'lose'] as const;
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
  switch (name) {
    case 'street':
      put(m, me, -70, 30, 0);
      break;
    case 'firefight':
      put(m, me, -70, -30, Math.PI);
      me.hp = 5000;
      enemy(TankClass.Drifter, 62, -4, 0);
      enemy(TankClass.Drifter, 95, 5, 0.3);
      enemy(TankClass.Hound, 48, 6, 0);
      break;
    case 'sight':
      put(m, me, -70, -30, Math.PI);
      enemy(TankClass.Sleeper, 130, 2, 1.2, false);
      break;
    case 'machines': {
      put(m, me, -70, -30, Math.PI);
      me.protect = 60;
      [TankClass.Hound, TankClass.Drifter, TankClass.Command, TankClass.Sleeper, TankClass.Stalker].forEach((cls, i) => enemy(cls, 24, (i - 2) * 7.5, 0.5, false));
      break;
    }
    case 'building': {
      const b = world.buildings.filter((o) => !o.hollow && world.solids[o.first]!.kind === Kind.Collapse && world.buildingState[o.id] === 0).sort((p, q) => Math.hypot(p.x + 40, p.z + 20) - Math.hypot(q.x + 40, q.z + 20))[0]!;
      const road = world.roads.filter((r) => r.vertical).sort((p, q) => Math.abs(p.at - b.x) - Math.abs(q.at - b.x))[0]!;
      const z = b.z - 34;
      put(m, me, road.at, z, Math.atan2(b.x - road.at, b.z - z));
      for (let i = 0; i < 3; i++) m.after(1.5 + i * 1.6, () => m.hurtSolid(world.solids[b.first]!, 320, Math.sign(b.x - road.at), 0, Cause.Shell, me));
      break;
    }
    case 'tanker': {
      const s = world.solids.find((o) => (o.kind === Kind.Tanker || o.kind === Kind.Pump) && !world.state[o.id])!;
      put(m, me, s.x, s.z - 34, 0);
      m.after(1.5, () => m.hurtSolid(s, 999, 0, 1, Cause.Shell, me));
      break;
    }
    case 'rack': {
      put(m, me, -70, -30, Math.PI);
      const t = enemy(TankClass.Drifter, 34, 0, 1.5, false);
      m.after(1.5, () => m.hurt(t, 9999, me, me.team, true));
      break;
    }
    case 'hill':
      put(m, me, -245, -205, 0.8);
      break;
    case 'interior': {
      const b = world.buildings.find((o) => o.hollow && world.buildingState[o.id] === 0)!;
      put(m, me, b.x, b.z, 0);
      break;
    }
    case 'wall': {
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
