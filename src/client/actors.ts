// Tanks and wrecks on screen: movement of tracks and wheels, lights, exhaust and spray.

import * as THREE from 'three/webgpu';
import { Part, SPECS, TankClass, Team } from '../shared/config.ts';
import type { WreckInfo } from '../shared/events.ts';
import { clamp, hashInt, lerp, Rng, saturate, wrapAngle } from '../shared/math.ts';
import { hullToWorld } from '../shared/tank.ts';
import type { World } from '../shared/world.ts';
import { env } from './gfx/env.ts';
import type { Fire } from './gfx/effects.ts';
import type { BeamSource } from './gfx/lights.ts';
import type { TankModel } from './gfx/tankmodel.ts';
import type { View } from './view.ts';

export interface Posed {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  turret: number;
  gun: number;
  v: number;
  parts: number;
}

const p3 = { x: 0, y: 0, z: 0 };
const tmp = new THREE.Vector3();
const still = new THREE.Matrix4();

export class Actor {
  readonly model: TankModel;
  readonly cls: TankClass;
  readonly team: Team;
  /** Turn rate in radians per second, and effort of the engine from 0 to 1. */
  w = 0;
  load = 0;
  turretV = 0;
  lights = false;
  wet = 0;
  private readonly view: View;
  private readonly cones: THREE.Mesh[] = [];
  private readonly beam: BeamSource | null;
  private lastYaw = 0;
  private lastTurret = 0;
  private lastV = 0;
  private lastX = NaN;
  private lastZ = 0;
  private smokeOwed = 0;
  private sprayOwed = 0;
  private treadOwed = 0;
  private dark = 0;
  private glow = 0;

  constructor(view: View, cls: TankClass, team: Team, own: boolean) {
    this.view = view;
    this.cls = cls;
    this.team = team;
    this.model = view.tank(cls, team);
    const spec = SPECS[cls]!;
    // Machines carry a searchlight on the turret. Players have lamps on the hull.
    const machine = team === Team.Machines;
    if (machine) {
      const cone = view.beams.make(30, 4.2, 1);
      cone.position.set(spec.thx * 0.75, spec.turretTop - 0.2, spec.thz * 0.9);
      cone.rotation.x = 0.07;
      this.cones.push(cone);
      this.model.turret.add(cone);
    } else {
      for (const l of this.model.parts.lamps) {
        const cone = view.beams.make(20, 2.6, 0);
        cone.position.copy(l);
        cone.rotation.x = 0.05;
        this.cones.push(cone);
        this.model.root.add(cone);
      }
    }
    for (const c of this.cones) c.visible = false;
    this.beam = own ? null : { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, color: new THREE.Color(machine ? 0xffa860 : 0xffe4c0), power: 0, range: machine ? 95 : 70, angle: machine ? 0.15 : 0.42, soft: 0.6 };
    if (this.beam) view.lights.beams.add(this.beam);
  }

  /** Moves the model. `near` is the distance to the camera. */
  update(dt: number, b: Posed, world: World, near: number, cloak = 0): void {
    const { model } = this;
    const spec = SPECS[this.cls]!;
    if (dt > 0 && !Number.isNaN(this.lastX)) {
      const w = wrapAngle(b.yaw - this.lastYaw) / dt;
      this.w = lerp(this.w, clamp(w, -3, 3), 0.3);
      this.turretV = lerp(this.turretV, clamp(wrapAngle(b.turret - this.lastTurret) / dt, -2, 2), 0.3);
      const push = Math.max(0, (Math.abs(b.v) - Math.abs(this.lastV)) / dt);
      const goal = saturate(Math.abs(b.v) / spec.maxFwd * 0.55 + push * 0.12 + Math.abs(this.w) * 0.35);
      this.load = lerp(this.load, goal, Math.min(1, dt * 4));
    }
    const jumped = Math.hypot(b.x - this.lastX, b.z - this.lastZ) > 8;
    this.lastX = b.x;
    this.lastZ = b.z;
    this.lastYaw = b.yaw;
    this.lastTurret = b.turret;
    this.lastV = b.v;
    if (jumped) this.w = 0;

    model.pose(b, dt);
    const half = spec.hx * 0.85;
    model.spin((b.v - this.w * half) * dt, (b.v + this.w * half) * dt);
    model.setTracks(!(b.parts & Part.TrackL), !(b.parts & Part.TrackR));
    if (near < 60) {
      model.suspend((x, z) => {
        hullToWorld(b as never, x, 0, z, p3);
        return world.tread(b.x + p3.x, b.z + p3.z, b.y + 0.5) - (b.y + p3.y);
      }, dt);
    }
    this.glow = lerp(this.glow, b.parts & Part.Fire ? 0.3 : 0, Math.min(1, dt * 2));
    model.look(this.glow, this.dark, cloak);
    this.light(b, cloak);
    if (near < 130 && dt > 0) this.trail(dt, b, world, near, cloak);
  }

  /** How soot-covered the hull is, from the damage taken. */
  soot(hp: number): void {
    this.dark = hp < 0.6 ? (0.6 - hp) * 0.7 : 0;
  }

  private light(b: Posed, cloak: number): void {
    const on = this.lights && cloak < 0.4 && !env.day.value;
    for (const c of this.cones) c.visible = on;
    const s = this.beam;
    if (!s) return;
    s.power = 0;
    if (!on) return;
    const machine = this.team === Team.Machines;
    const spec = SPECS[this.cls]!;
    const a = machine ? b.turret : 0;
    const lift = machine ? -0.07 : -0.05;
    hullToWorld(b as never, Math.sin(a), lift, Math.cos(a), p3);
    s.dx = p3.x;
    s.dy = p3.y;
    s.dz = p3.z;
    const fwd = machine ? spec.thz + 0.3 : spec.hz + 0.35;
    hullToWorld(b as never, Math.sin(a) * fwd, machine ? spec.turretTop : spec.hullH * 0.8, Math.cos(a) * fwd, p3);
    s.x = b.x + p3.x;
    s.y = b.y + p3.y;
    s.z = b.z + p3.z;
    s.power = machine ? 1500 : 700;
  }

  private trail(dt: number, b: Posed, world: World, near: number, cloak: number): void {
    const { effects } = this.view;
    const speed = Math.abs(b.v);
    const fwdX = Math.sin(b.yaw);
    const fwdZ = Math.cos(b.yaw);
    if (cloak < 0.5) {
      this.smokeOwed += dt * (3 + this.load * 22) * (b.parts & Part.Engine ? 1.6 : 1);
      while (this.smokeOwed > 1) {
        this.smokeOwed--;
        const { exhausts } = this.model.parts;
        const e = exhausts[Math.floor(Math.random() * exhausts.length)]!;
        hullToWorld(b as never, e.x, e.y, e.z, p3);
        effects.exhaust(b.x + p3.x, b.y + p3.y, b.z + p3.z, fwdX * b.v * 0.5 - fwdX * 1.6, fwdZ * b.v * 0.5 - fwdZ * 1.6, b.parts & Part.Engine ? 1 : this.load);
      }
      if (b.parts & Part.Fire && Math.random() < dt * 30) effects.flames(b.x - fwdX * SPECS[this.cls]!.hz * 0.6, b.y + SPECS[this.cls]!.hullH, b.z - fwdZ * SPECS[this.cls]!.hz * 0.6, 0.55);
    }
    const work = speed + Math.abs(this.w) * 1.6;
    if (work < 0.6) return;
    const spec = SPECS[this.cls]!;
    this.sprayOwed += dt * Math.min(46, work * 4.2) * (near > 60 ? 0.4 : 1);
    const back = b.v >= 0 ? -1 : 1;
    while (this.sprayOwed > 1) {
      this.sprayOwed--;
      const side = Math.random() < 0.5 ? -1 : 1;
      if (b.parts & (side > 0 ? Part.TrackL : Part.TrackR)) continue;
      hullToWorld(b as never, side * (spec.hx - 0.3), 0.05, back * spec.hz * 0.95, p3);
      const x = b.x + p3.x;
      const z = b.z + p3.z;
      const y = world.ground(x, z, b.y + 0.5);
      this.wet = this.view.city?.ground.wetness(x, z) ?? 0;
      effects.spray(x, y, z, back * fwdX * -b.v * 0.4, back * fwdZ * -b.v * 0.4, this.wet, speed);
    }
    this.treadOwed += speed * dt;
    if (this.treadOwed > 0.9 && near < 90) {
      const len = this.treadOwed;
      this.treadOwed = 0;
      for (const side of [-1, 1]) {
        if (b.parts & (side > 0 ? Part.TrackL : Part.TrackR)) continue;
        hullToWorld(b as never, side * this.model.parts.trackX, 0, back * spec.hz * 0.7, p3);
        const x = b.x + p3.x;
        const z = b.z + p3.z;
        const soft = this.view.city?.ground.softness(x, z) ?? 0;
        if (soft < 0.15) continue;
        const y = world.ground(x, z, b.y + 0.5);
        const k = 0.4;
        const nx = (world.ground(x - k, z, b.y + 0.5) - world.ground(x + k, z, b.y + 0.5)) / (2 * k);
        const nz = (world.ground(x, z - k, b.y + 0.5) - world.ground(x, z + k, b.y + 0.5)) / (2 * k);
        const l = Math.hypot(nx, 1, nz);
        effects.marks.track(x, y, z, nx / l, 1 / l, nz / l, b.yaw, this.model.parts.look.trackW * 0.5, len * 0.56, 0.35 + soft * 0.6);
      }
    }
  }

  /** Hands the model over, for example to a wreck. */
  strip(): TankModel {
    if (this.beam) this.view.lights.beams.delete(this.beam);
    for (const c of this.cones) c.removeFromParent();
    return this.model;
  }

  remove(): void {
    this.view.park(this.strip());
  }
}

/** A destroyed tank. The turret flies the same way for every player. */
export class Wreck {
  readonly info: WreckInfo;
  private readonly model: TankModel;
  private readonly view: View;
  private readonly world: World;
  private readonly fire: Fire | null = null;
  /** Where it is drawn, which follows the place where it lies. */
  readonly drawn: Pick<Posed, 'x' | 'y' | 'z' | 'yaw' | 'pitch' | 'roll'>;
  /** How fast it is being pushed, in metres per second. */
  speed = 0;
  /** Resting place in the world of a turret that was thrown off. */
  private rest: THREE.Matrix4 | null = null;
  private readonly born: number;
  private readonly spin: number[];
  private readonly flight: number;
  private readonly throwX: number;
  private readonly throwZ: number;
  private readonly up: number;
  private sinking = -1;

  constructor(view: View, world: World, info: WreckInfo, model: TankModel | null, late: boolean) {
    this.view = view;
    this.world = world;
    this.info = info;
    this.drawn = { x: info.x, y: info.y, z: info.z, yaw: info.yaw, pitch: info.pitch, roll: info.roll };
    this.model = model ?? view.tank(info.cls, info.team);
    this.model.look(0, 1, 0);
    this.model.setTracks(true, info.id % 3 !== 0);
    this.model.pose({ ...info, gun: -0.12 }, 1);
    this.hang(0);
    this.born = env.time.value - (late ? 1000 : 0);
    const r = new Rng(hashInt(info.id, 77));
    const a = r.range(0, 6.28);
    const out = r.range(2.6, 4.2);
    this.throwX = Math.sin(a) * out;
    this.throwZ = Math.cos(a) * out;
    this.up = r.range(10, 14);
    this.spin = [r.range(-2.6, 2.6), r.range(-2, 2), Math.PI * (r.chance(0.5) ? 1 : -1)];
    const spec = SPECS[info.cls]!;
    // It comes down on its roof somewhere beside the hull.
    const about = (2 * this.up) / 9.8;
    hullToWorld(info as never, this.throwX * about, 0, spec.turretZ + this.throwZ * about, p3);
    const land = world.ground(info.x + p3.x, info.z + p3.z, info.y + 1) - (info.y + p3.y) + (spec.turretTop - spec.hullH) / 2;
    const drop = (spec.hullH + spec.turretTop) / 2 - land;
    this.flight = (this.up + Math.sqrt(this.up * this.up + 19.6 * drop)) / 9.8;
    const y = info.y + SPECS[info.cls]!.hullH;
    if (!late) this.fire = view.effects.fire(info.x, y, info.z, info.blown ? 1.7 : 1.2, env.time.value + 55);
    if (late) this.update(0);
  }

  /** Rests the wheels on the ground. */
  private hang(dt: number): void {
    const { drawn: d, world } = this;
    this.model.suspend((x, z) => {
      hullToWorld(d as never, x, 0, z, p3);
      return world.tread(d.x + p3.x, d.z + p3.z, d.y + 0.5) - (d.y + p3.y);
    }, dt);
  }

  /** Follows the hull when somebody pushes it. */
  private slide(dt: number): void {
    const { drawn: d, info } = this;
    const dx = info.x - d.x;
    const dz = info.z - d.z;
    const turn = wrapAngle(info.yaw - d.yaw);
    if (Math.abs(dx) + Math.abs(dz) + Math.abs(turn) < 0.002) {
      this.speed = 0;
      return;
    }
    if (this.info.blown && !this.rest && env.time.value - this.born > this.flight) {
      this.model.root.updateMatrixWorld(true);
      this.rest = this.model.turret.matrixWorld.clone();
    }
    const k = 1 - Math.exp(-dt * 30);
    d.x += dx * k;
    d.z += dz * k;
    d.yaw += turn * k;
    // Bumps in the ground take a little longer, as a hull does not jump.
    const soft = 1 - Math.exp(-dt * 12);
    d.y += (info.y - d.y) * soft;
    d.pitch += (info.pitch - d.pitch) * soft;
    d.roll += (info.roll - d.roll) * soft;
    this.speed = dt ? (Math.hypot(dx, dz) * k) / dt : 0;
    this.model.pose({ ...d, turret: info.turret, gun: -0.12 }, 1);
    this.hang(dt);
    if (this.fire) this.view.effects.carry(this.fire, d.x, d.y + SPECS[info.cls]!.hullH, d.z);
  }

  /** Clears the wreck away slowly. */
  sink(): void {
    if (this.sinking < 0) this.sinking = env.time.value;
    this.view.effects.douse(this.info.x, this.info.z, 3);
  }

  /** Returns false once it is gone. */
  update(dt: number): boolean {
    const age = env.time.value - this.born;
    this.slide(dt);
    this.model.look(Math.exp(-age / 22) * 0.9, saturate(0.55 + age * 0.3), 0);
    const { turret } = this.model;
    if (this.rest) {
      // It lies on the street and stays there when the hull is pushed away.
      this.model.root.updateMatrixWorld();
      still.copy(this.model.root.matrixWorld).invert().multiply(this.rest).decompose(turret.position, turret.quaternion, turret.scale);
    } else if (this.info.blown) {
      const spec = SPECS[this.info.cls]!;
      const mid = (spec.hullH + spec.turretTop) / 2;
      const t = Math.min(age, this.flight);
      const k = t / this.flight;
      turret.rotation.set(this.spin[0]! * k * 0.15, this.info.turret + this.spin[1]! * k, this.spin[2]! * k);
      // The turret turns about its own middle, not about the hull below it.
      tmp.set(0, mid, 0).applyEuler(turret.rotation);
      turret.position.set(this.throwX * t - tmp.x, mid + this.up * t - 4.9 * t * t - tmp.y, spec.turretZ + this.throwZ * t - tmp.z);
    }
    if (this.sinking >= 0) {
      const s = env.time.value - this.sinking;
      this.model.root.position.y = this.drawn.y - s * 0.6;
      if (s > 4) {
        this.view.park(this.model);
        return false;
      }
    }
    return true;
  }

  remove(): void {
    this.view.park(this.model);
  }
}
