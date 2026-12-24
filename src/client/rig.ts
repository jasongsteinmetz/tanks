// The camera behind the tank and in the gunner's sight.

import * as THREE from 'three/webgpu';
import { type Body, type GunRay, gunRay } from '../shared/tank.ts';
import { clamp, lerp, saturate, wrapAngle } from '../shared/math.ts';
import { Kind, type Solid, type World } from '../shared/world.ts';

export const ZOOMS = [3, 5, 8, 12] as const;
const FOV = 62;
const RANGE = 420;

/** Thin things do not push the camera around. */
const thin = (s: Solid): boolean => s.kind === Kind.Lamp || s.kind === Kind.Signal || s.kind === Kind.Tree || s.kind === Kind.Fence || s.kind === Kind.Sign || s.kind === Kind.Pump || s.kind === Kind.Shelter;

const dirOf = (yaw: number, pitch: number, out: THREE.Vector3): THREE.Vector3 => out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));

export class Rig {
  yaw = 0;
  pitch = -0.04;
  /** Position in ZOOMS. */
  zoom = 1;
  inSight = false;
  /** The wheel opened the sight, so it stays open without the right button. */
  scrolled = false;
  /** 0 outside, 1 in the sight, with a short blend for the dark frame. */
  blend = 0;
  shakeScale = 1;
  /** Where the player looks in the world, and how far away that is. */
  readonly look = new THREE.Vector3();
  range = 0;
  /** Direction for the match, which includes the drop of the shell. */
  aimYaw = 0;
  aimPitch = 0;
  private dist = 9;
  private trauma = 0;
  private kick = 0;
  private time = 0;
  private readonly eye = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly a = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly ray: GunRay = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };

  face(yaw: number): void {
    this.yaw = yaw;
    this.pitch = -0.04;
    this.dist = 9;
  }

  turn(dx: number, dy: number, sensitivity: number, invert: boolean): void {
    const k = (0.0021 * sensitivity) / (this.inSight ? ZOOMS[this.zoom]! * 0.85 : 1);
    this.yaw = wrapAngle(this.yaw - dx * k);
    this.pitch = clamp(this.pitch - dy * k * (invert ? -1 : 1), this.inSight ? -0.3 : -0.62, 0.5);
  }

  /** 0.2 is a nudge, 1 the strongest shake. */
  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  recoil(): void {
    this.kick = 1;
    this.shake(this.inSight ? 0.42 : 0.5);
  }

  /** Looks through the sight or back outside without losing the spot being aimed at. */
  setSight(on: boolean, b: Body): void {
    if (on === this.inSight) return;
    this.inSight = on;
    const from = on ? this.sightEye(b, this.a) : this.pivot(b, this.a);
    const d = this.look.clone().sub(from);
    const len = d.length();
    if (len < 3) return;
    this.yaw = Math.atan2(d.x, d.z);
    this.pitch = clamp(Math.asin(d.y / len), -0.5, 0.5);
    // Outside, the camera floats above the line of sight.
    if (!on) this.pitch -= Math.atan2(1.2, len) * 0.6;
  }

  private pivot(b: Body, out: THREE.Vector3): THREE.Vector3 {
    return out.set(b.x, b.y + 3.5, b.z);
  }

  private sightEye(b: Body, out: THREE.Vector3): THREE.Vector3 {
    // The sight sits on the turret roof beside the gun.
    const r = gunRay(b, this.ray);
    const len = Math.hypot(r.dx, r.dz) || 1;
    const fx = r.dx / len;
    const fz = r.dz / len;
    return out.set(b.x + fx * 1.1 + fz * -0.5, b.y + 2.75, b.z + fz * 1.1 - fx * -0.5);
  }

  update(dt: number, b: Body, world: World, camera: THREE.PerspectiveCamera): void {
    this.time += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    this.kick = Math.max(0, this.kick - dt * 3.2);
    this.blend = clamp(this.blend + (this.inSight ? dt : -dt) * 9, 0, 1);
    const fwd = dirOf(this.yaw, this.pitch, this.fwd);
    const t = this.time;
    let fov: number = FOV;
    let sway = 0;

    if (this.inSight) {
      this.sightEye(b, this.eye);
      const mag = ZOOMS[this.zoom]!;
      fov = (Math.atan(Math.tan((FOV * Math.PI) / 360) / mag) * 360) / Math.PI;
      // The hull's movement and the engine reach the sight as a slow sway and a fine tremble.
      const moving = saturate(Math.abs(b.v) / 9);
      sway = (0.0007 + moving * 0.0042) * (1.4 / Math.sqrt(mag));
    } else {
      this.pivot(b, this.eye);
      this.right.set(-fwd.z, 0, fwd.x).normalize();
      const want = 9.6 + saturate(Math.abs(b.v) / 14) * 1.1;
      const back = this.a.copy(fwd).multiplyScalar(-1);
      back.y += 0.13;
      back.normalize();
      const open = this.room(world, this.eye, back, want);
      // Look a little to both sides, so the camera starts to move before a wall arrives.
      let soon = open;
      for (const s of [-0.42, -0.2, 0.2, 0.42]) {
        const c = Math.cos(s);
        const q = Math.sin(s);
        const side = new THREE.Vector3(back.x * c + back.z * q, back.y, back.z * c - back.x * q);
        soon = Math.min(soon, lerp(this.room(world, this.eye, side, want), want, Math.abs(s) * 1.7));
      }
      const rate = soon < this.dist ? 7 : 2.2;
      this.dist = Math.min(open, this.dist + (soon - this.dist) * Math.min(1, dt * rate));
      this.eye.addScaledVector(back, this.dist);
      const floor = world.ground(this.eye.x, this.eye.z, this.eye.y) + 0.6;
      if (this.eye.y < floor) this.eye.y = floor;
      fov = FOV + this.kick * 2.5 + saturate((Math.abs(b.v) - 9) / 9) * 4;
    }

    const shake = this.trauma * this.trauma * this.shakeScale;
    const wave = (f: number, p: number): number => Math.sin(t * f + p) * 0.6 + Math.sin(t * f * 1.83 + p * 2.1) * 0.4;
    const strength = this.inSight ? 0.012 / Math.sqrt(ZOOMS[this.zoom]!) : 0.02;
    const yaw = this.yaw + wave(31, 1) * shake * strength + wave(1.9, 4) * sway;
    const pitch = this.pitch + wave(37, 3) * shake * strength + wave(2.6, 7) * sway + this.kick * (this.inSight ? 0.006 : 0.008) * this.shakeScale;
    if (!this.inSight) {
      this.eye.addScaledVector(this.right, wave(29, 5) * shake * 0.16);
      this.eye.y += wave(33, 8) * shake * 0.12;
    }
    camera.position.copy(this.eye);
    dirOf(yaw, pitch, this.a).add(this.eye);
    camera.up.set(Math.sin(wave(27, 2) * shake * 0.012) * Math.cos(this.yaw), 1, 0);
    camera.lookAt(this.a);
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }

  /** Free distance behind the tank for a camera with some width. */
  private room(world: World, from: THREE.Vector3, d: THREE.Vector3, want: number): number {
    let best = want;
    const { x, y, z } = this.right;
    for (const [s, up] of [[0, 0], [0.55, 0], [-0.55, 0], [0, 0.4], [0, -0.4]] as const) {
      const hit = world.raycast(from.x + x * s, from.y + y * s + up, from.z + z * s, d.x, d.y, d.z, want + 0.5, false, thin);
      if (hit) best = Math.min(best, hit.t - 0.5);
    }
    return Math.max(1.2, best);
  }

  /** Finds what the player looks at. `tank` tests other tanks and returns a distance. */
  aim(b: Body, world: World, drop: (dist: number, dy: number) => number, tank: (o: THREE.Vector3, d: THREE.Vector3, max: number) => number): void {
    const d = dirOf(this.yaw, this.pitch, this.fwd);
    // Start beyond the player's own tank.
    const skip = this.inSight ? 0.5 : this.dist + 1.5;
    const o = this.a.copy(this.eye).addScaledVector(d, skip);
    const hit = world.raycast(o.x, o.y, o.z, d.x, d.y, d.z, RANGE);
    let t = hit ? hit.t : RANGE;
    t = Math.min(t, tank(o, d, t));
    this.look.copy(o).addScaledVector(d, t);
    const gx = this.look.x - b.x;
    const gy = this.look.y - (b.y + 1.92);
    const gz = this.look.z - b.z;
    const flat = Math.hypot(gx, gz);
    this.range = Math.hypot(flat, gy);
    this.aimYaw = Math.atan2(gx, gz);
    this.aimPitch = clamp(drop(Math.max(flat, 4), gy), -1.2, 1.2);
  }
}
