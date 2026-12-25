// The camera behind the tank, at the driver's hatch and in the gunner's sight.

import * as THREE from 'three/webgpu';
import { SPECS, TankClass } from '../shared/config.ts';
import { type Body, type GunRay, gunRay, hullToWorld } from '../shared/tank.ts';
import { clamp, lerp, saturate, smoothstep, wrapAngle } from '../shared/math.ts';
import { Kind, type Solid, type World } from '../shared/world.ts';

export const ZOOMS = [3, 5, 8, 12] as const;
/** Views from outside the sight, in the order in which the key goes through them. */
export const CameraView = { Chase: 0, Wide: 1, Driver: 2 } as const;
export type CameraView = (typeof CameraView)[keyof typeof CameraView];
/** Where the driver's eyes are in the hull: ahead of the circle that the turret sweeps, a hand above the front plate. */
const DRIVER: { [cls: number]: [x: number, y: number, z: number] } = {
  [TankClass.Player]: [0.62, 1.49, 3.17], [TankClass.Leopard]: [0.64, 1.5, 2.97], [TankClass.T72]: [0.61, 1.55, 2.16],
  [TankClass.Challenger]: [0.65, 1.61, 2.87], [TankClass.Sherman]: [0.51, 1.92, 2.26],
};
export const VIEW_NAMES = ['Chase view', 'Wide chase view', "Driver's view"] as const;
/** How far behind the tank the camera follows, and how much it is raised. */
const FOLLOW = [{ dist: 9.6, rise: 0.13 }, { dist: 20, rise: 0.24 }] as const;
const FOV = 62;
const RANGE = 420;

/** Thin things do not push the camera around. */
const thin = (s: Solid): boolean => s.kind === Kind.Lamp || s.kind === Kind.Signal || s.kind === Kind.Tree || s.kind === Kind.Fence || s.kind === Kind.Sign || s.kind === Kind.Pump || s.kind === Kind.Shelter;

const dirOf = (yaw: number, pitch: number, out: THREE.Vector3): THREE.Vector3 => out.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));

export class Rig {
  /** Direction of the player's aim. The picture looks there too, except from the driver's hatch. */
  yaw = 0;
  pitch = -0.04;
  /** Position in ZOOMS. */
  zoom = 1;
  inSight = false;
  view: CameraView = CameraView.Chase;
  /** The wheel opened the sight, so it stays open without the right button. */
  scrolled = false;
  /** Direction in which the picture looks: ahead along the hull for the driver. */
  heading = 0;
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
    this.dist = this.follow.dist;
  }

  private get follow(): (typeof FOLLOW)[number] {
    return FOLLOW[this.view === CameraView.Wide ? 1 : 0];
  }

  /** At the driver's hatch, and not in the sight. */
  get driving(): boolean {
    return this.view === CameraView.Driver && !this.inSight;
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
    this.keepAim(b);
  }

  /** Changes the view from outside the sight. */
  setView(view: CameraView, b: Body): void {
    if (view === this.view) return;
    this.view = view;
    if (!this.inSight) this.keepAim(b);
  }

  /** Turns the camera from its new place to the spot that it looked at before. */
  private keepAim(b: Body): void {
    const from = this.inSight ? this.sightEye(b, this.a) : this.driving ? this.driverEye(b, this.a) : this.pivot(b, this.a);
    const d = this.look.clone().sub(from);
    const len = d.length();
    if (len < 3) return;
    this.yaw = Math.atan2(d.x, d.z);
    this.pitch = clamp(Math.asin(d.y / len), -0.5, 0.5);
    // Behind the tank, the camera floats above the line of sight.
    if (!this.inSight && !this.driving) this.pitch -= Math.atan2(this.follow.dist * this.follow.rise, len + this.follow.dist) * 0.6;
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

  /**
   * The driver's eyes, low over the front of the hull. No turret reaches that far, whichever way it points.
   * Only the gun passes: the driver ducks under it, and leans aside where a lowered gun leaves no room.
   */
  private driverEye(b: Body, out: THREE.Vector3): THREE.Vector3 {
    const s = SPECS[b.cls]!;
    let [x, y, z] = DRIVER[b.cls] ?? [s.hx * 0.34, s.hullH + 0.36, s.hz * 0.5];
    const [gx, gz] = [Math.sin(b.turret), Math.cos(b.turret)];
    const along = x * gx + (z - s.turretZ) * gz;
    if (along > 0) {
      const side = x * gz - (z - s.turretZ) * gx;
      const aside = Math.abs(side);
      const barrel = s.gunY + Math.tan(b.gun) * along - 0.17;
      const under = Math.max(y - 0.19, Math.min(y, barrel - 0.13));
      const lean = saturate((under + 0.13 - barrel) / 0.03) * Math.max(0, 0.45 - aside) * (side < 0 ? -1 : 1);
      y = lerp(under, y, smoothstep(0.45, 0.8, aside));
      x += gz * lean;
      z -= gx * lean;
    }
    hullToWorld(b, x, y, z, out);
    return out.set(out.x + b.x, out.y + b.y, out.z + b.z);
  }

  update(dt: number, b: Body, world: World, camera: THREE.PerspectiveCamera): void {
    this.time += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    this.kick = Math.max(0, this.kick - dt * 3.2);
    this.blend = clamp(this.blend + (this.inSight ? dt : -dt) * 9, 0, 1);
    // The driver looks ahead over the bow, wherever the gun points, and leans with the hull.
    let [ahead, tilt] = [this.yaw, this.pitch];
    camera.up.set(0, 1, 0);
    if (this.driving) {
      hullToWorld(b, 0, -0.03, 1, this.a);
      ahead = Math.atan2(this.a.x, this.a.z);
      tilt = Math.atan2(this.a.y, Math.hypot(this.a.x, this.a.z));
      hullToWorld(b, 0, 1, 0, camera.up);
    }
    this.heading = ahead;
    const fwd = dirOf(ahead, tilt, this.fwd);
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
    } else if (this.driving) {
      this.driverEye(b, this.eye);
      this.right.set(-fwd.z, 0, fwd.x).normalize();
      fov = FOV + 6 + this.kick * 2 + saturate((Math.abs(b.v) - 9) / 9) * 4;
    } else {
      this.pivot(b, this.eye);
      this.right.set(-fwd.z, 0, fwd.x).normalize();
      const want = this.follow.dist + saturate(Math.abs(b.v) / 14) * 1.1;
      const back = this.a.copy(fwd).multiplyScalar(-1);
      back.y += this.follow.rise;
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
    const yaw = ahead + wave(31, 1) * shake * strength + wave(1.9, 4) * sway;
    const pitch = tilt + wave(37, 3) * shake * strength + wave(2.6, 7) * sway + this.kick * (this.inSight ? 0.006 : 0.008) * this.shakeScale;
    if (!this.inSight) {
      // The driver is shaken less far, because the hull is close to the eyes.
      const far = this.driving ? 0.3 : 1;
      this.eye.addScaledVector(this.right, wave(29, 5) * shake * 0.16 * far);
      this.eye.y += wave(33, 8) * shake * 0.12 * far;
    }
    camera.position.copy(this.eye);
    dirOf(yaw, pitch, this.a).add(this.eye);
    camera.up.x += Math.sin(wave(27, 2) * shake * 0.012) * Math.cos(ahead);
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
    const skip = this.inSight || this.driving ? 0.5 : this.dist + 1.5;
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
