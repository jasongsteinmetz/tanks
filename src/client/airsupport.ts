// What a call for air support looks and sounds like: red smoke on the target, the plane that
// dives in over the caller, its guns, and the climb away. The old towns get a plane of the war years. The match decides what is hit.

import * as THREE from 'three/webgpu';
import { AIR_LEAD, AIR_LONG, AIR_SECONDS } from '../shared/airstrike.ts';
import { MapId, Team } from '../shared/config.ts';
import { smoothstep } from '../shared/math.ts';
import type { World } from '../shared/world.ts';
import type { Sound } from './audio.ts';
import { material } from './fleeing.ts';
import { env } from './gfx/env.ts';
import { Look } from './gfx/particles.ts';
import { airscrew, GUNS, HUB, thunderbolt } from './gfx/thunderbolt.ts';
import { warthog } from './gfx/warthog.ts';
import type { View } from './view.ts';

/** Metres per second. */
const SPEED = 150;
/** Distance to the target when the cannon starts. */
const OPEN = 480;
const PASS = OPEN / SPEED;
/** Seconds after the first shell at which the plane is out of sight. */
const GONE = 11;

let jet: THREE.BufferGeometry | null = null;
let fighter: { body: THREE.BufferGeometry; screw: THREE.BufferGeometry; disc: THREE.BufferGeometry; blur: THREE.MeshBasicNodeMaterial } | null = null;

export interface Run {
  team: Team;
  seat: number;
  x: number;
  y: number;
  z: number;
  dx: number;
  dz: number;
}

export class AirSupport implements Run {
  readonly team: Team;
  readonly seat: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly dx: number;
  readonly dz: number;
  /** Seconds since the first shell, negative before it. */
  t = -AIR_LEAD;
  private readonly view: View;
  private readonly sound: Sound;
  private readonly mesh: THREE.Mesh;
  /** The propeller of the P-47, which flies over the old towns. */
  private readonly screw: THREE.Mesh | null = null;
  /** Height at which it crosses the target. */
  private readonly low: number;
  private readonly turn: number;
  /** Match time of the first shell. The match clock keeps the plane and its shells together. */
  private readonly start: number;
  private smoke = 0;
  private shots = 0;
  private flares = 0;
  private spoke = false;
  private readonly at = new THREE.Vector3();
  private readonly was = new THREE.Vector3();
  private readonly muzzle = new THREE.Vector3();

  constructor(view: View, sound: Sound, world: World, e: { seat: number; team: Team; x: number; z: number; dx: number; dz: number }, now: number) {
    this.start = now + AIR_LEAD;
    this.view = view;
    this.sound = sound;
    this.team = e.team;
    this.seat = e.seat;
    this.x = e.x;
    this.z = e.z;
    this.dx = e.dx;
    this.dz = e.dz;
    this.y = world.ground(e.x, e.z, 3);
    // Stay above everything that stands along the way.
    let top = this.y + 34;
    for (const b of world.buildings) {
      const ax = b.x - e.x;
      const az = b.z - e.z;
      const along = ax * e.dx + az * e.dz;
      if (Math.abs(ax * e.dz - az * e.dx) < 26 && along > -300 && along < 330) top = Math.max(top, b.y + b.h + 16);
    }
    this.low = top;
    this.turn = (Math.round(e.x + e.z) & 1) === 0 ? 1 : -1;
    if (world.map === MapId.Village || world.map === MapId.Rothenburg) {
      const f = (fighter ??= { body: thunderbolt(), screw: airscrew(), disc: new THREE.CircleGeometry(2, 40), blur: new THREE.MeshBasicNodeMaterial({ color: 0x15171a, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false }) });
      this.mesh = new THREE.Mesh(f.body, material());
      this.screw = new THREE.Mesh(f.screw, material());
      this.screw.add(new THREE.Mesh(f.disc, f.blur));
      this.screw.position.set(...HUB);
      this.screw.traverse((o) => void (o.frustumCulled = false));
      this.mesh.add(this.screw);
    } else this.mesh = new THREE.Mesh((jet ??= warthog()), material());
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    view.stage.scene.add(this.mesh);
  }

  /** Where the plane is at a moment. */
  private place(t: number, out: THREE.Vector3): THREE.Vector3 {
    const along = t * SPEED - OPEN;
    const away = Math.max(0, t - PASS - 0.6);
    const side = this.turn * away * away * 9;
    // A shallow dive that levels out over the target, and then a climb.
    const k = t - PASS;
    const up = this.low + (k < 0 ? k * k * 9 : k * k * 7);
    return out.set(this.x + this.dx * along + this.dz * side, up, this.z + this.dz * along - this.dx * side);
  }

  /** Returns false when it is over. */
  update(dt: number, now: number): boolean {
    this.t = now - this.start;
    const { t, view, sound, mesh } = this;
    const { effects } = view;
    if (t > GONE) {
      this.end();
      return false;
    }
    // Red smoke shows the target to everybody.
    if (t < 0.4) {
      this.smoke += dt * 16;
      for (; this.smoke > 1; this.smoke--) {
        effects.particles.add({
          x: this.x + (Math.random() - 0.5) * 0.5, y: this.y + 0.25, z: this.z + (Math.random() - 0.5) * 0.5, vx: env.wind.value.x * 0.5 + (Math.random() - 0.5), vy: 2.6 + Math.random() * 1.6, vz: env.wind.value.y * 0.5 + (Math.random() - 0.5),
          drag: 0.4, fall: -0.4, life: 3.4 + Math.random() * 2, size: 0.5, grow: 4 + Math.random() * 1.8, look: Look.Smoke, color: [0.85, 0.05, 0.03], alpha: 0.85, glow: env.day.value ? 0 : 1.8,
        });
      }
    }
    const p = this.place(t, this.at);
    const q = this.place(t + 0.1, this.was);
    mesh.visible = true;
    mesh.position.copy(p);
    const yaw = Math.atan2(q.x - p.x, q.z - p.z);
    const flat = Math.hypot(q.x - p.x, q.z - p.z);
    const away = Math.max(0, t - PASS - 0.4);
    mesh.rotation.set(-Math.atan2(q.y - p.y, flat), yaw, this.turn * -0.95 * smoothstep(0, 0.9, away), 'YXZ');

    if (this.screw) this.screw.rotation.z = -now * 47;

    if (t >= 0 && !this.spoke) {
      // The shells are faster than their sound, so the burst is heard after they land.
      this.spoke = true;
      const eye = view.stage.camera.position;
      sound.cannon(Math.atan2(p.x - eye.x, p.z - eye.z), Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z), this.screw !== null);
    }
    if (t >= -0.25 && t < AIR_SECONDS - 0.2) {
      // One gun in the nose of the A-10, four in each wing of the P-47.
      this.shots += dt * (this.screw ? 60 : 26);
      mesh.updateMatrixWorld();
      for (; this.shots > 1; this.shots--) {
        const gun = GUNS[Math.floor(Math.random() * GUNS.length)]!;
        const { x, y, z } = this.screw ? this.muzzle.set(Math.random() < 0.5 ? gun[0] : -gun[0], gun[1], gun[2]).applyMatrix4(mesh.matrixWorld) : this.muzzle.set(p.x + ((q.x - p.x) / flat) * 8.6, p.y - 1.2, p.z + ((q.z - p.z) / flat) * 8.6);
        const big = this.screw ? 0.45 : 1;
        const along = ((t + 0.25) / AIR_SECONDS - 0.5) * 2 * AIR_LONG;
        const ex = this.x + this.dx * along + (Math.random() - 0.5) * 6;
        const ez = this.z + this.dz * along + (Math.random() - 0.5) * 6;
        const d = Math.hypot(ex - x, this.y - y, ez - z);
        const v = 900;
        effects.particles.add({ x, y, z, vx: ((ex - x) / d) * v, vy: ((this.y - y) / d) * v, vz: ((ez - z) / d) * v, life: d / v, size: 0.09, grow: 0.07, look: Look.Spark, color: [5, 2.4, 0.8] });
        effects.particles.add({ x, y, z, vx: this.dx * SPEED, vz: this.dz * SPEED, life: 0.05, size: 1.4 * big, grow: 2.6 * big, look: Look.Flash, color: [6, 4, 2] });
        effects.particles.add({ x, y, z, vx: this.dx * SPEED * 0.4, vy: -1, vz: this.dz * SPEED * 0.4, drag: 1.4, life: 1.2 + Math.random(), size: 0.6 * big, grow: 3.2 * big, look: Look.Smoke, color: [0.62, 0.6, 0.57], alpha: 0.3 });
      }
    }
    // Decoy flares on the way out, which only the jet has.
    if (!this.screw && t > PASS + 0.3 && t < PASS + 2.2) {
      this.flares += dt * 5;
      for (; this.flares > 1; this.flares--) for (const s of [-1, 1]) effects.particles.add({
        x: p.x, y: p.y - 0.5, z: p.z, vx: this.dx * SPEED * 0.45 + this.dz * s * 16, vy: -3, vz: this.dz * SPEED * 0.45 - this.dx * s * 16, drag: 0.7, fall: 5, life: 2.6, size: 0.5, grow: 0.2, look: Look.Flash, color: [7, 5, 3],
      });
    }
    sound.plane(p.x, p.y, p.z, this.dx * SPEED, this.dz * SPEED, this.screw !== null);
    return true;
  }

  end(): void {
    this.mesh.removeFromParent();
    this.sound.planeGone();
  }
}
