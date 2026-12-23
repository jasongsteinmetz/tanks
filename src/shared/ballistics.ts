// Shell flight and what happens when a shell meets armour.

import { DT, GRAVITY, Part, SHELLS, Shell, SPECS, type Team } from './config.ts';
import type { Rng } from './math.ts';
import { type Body, hullToWorld } from './tank.ts';

export interface Projectile {
  id: number;
  type: Shell;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Tank that fired it. */
  owner: number;
  team: Team;
  damage: number;
  pen: number;
  /** Ticks to look back when testing targets, which makes up for the shooter's delay. */
  rewind: number;
  age: number;
}

export const Face = { Front: 0, Side: 1, Rear: 2, Top: 3 } as const;
export type Face = (typeof Face)[keyof typeof Face];

export interface TankHit {
  t: number;
  turret: boolean;
  face: Face;
  /** Cosine of the angle between the shot and the plate, 1 when square on. */
  cos: number;
  /** Hit point in the frame of the hull or turret. */
  lx: number;
  ly: number;
  lz: number;
  /** Outward direction of the plate in world space. */
  nx: number;
  ny: number;
  nz: number;
}

const tmp = { x: 0, y: 0, z: 0 };

/** The part of a body's state that a hit test needs. History entries have this shape too. */
export type Pose = Pick<Body, 'cls' | 'x' | 'y' | 'z' | 'yaw' | 'pitch' | 'roll' | 'turret'>;

function toHull(b: Pose, x: number, y: number, z: number, out: { x: number; y: number; z: number }): void {
  const s = Math.sin(b.yaw);
  const c = Math.cos(b.yaw);
  const x0 = x * c - z * s;
  const z0 = x * s + z * c;
  const sp = Math.sin(b.pitch);
  const cp = Math.cos(b.pitch);
  const y1 = y * cp - z0 * sp;
  const z1 = y * sp + z0 * cp;
  const sr = Math.sin(-b.roll);
  const cr = Math.cos(b.roll);
  out.x = x0 * cr - y1 * sr;
  out.y = x0 * sr + y1 * cr;
  out.z = z1;
}

interface BoxHit {
  t: number;
  axis: number;
  sign: number;
}

function box(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, hx: number, y0: number, y1: number, hz: number, max: number): BoxHit | null {
  let t0 = 0;
  let t1 = max;
  let axis = -1;
  let sign = 0;
  const o = [ox, oy, oz];
  const d = [dx, dy, dz];
  const lo = [-hx, y0, -hz];
  const hi = [hx, y1, hz];
  for (let a = 0; a < 3; a++) {
    const da = d[a]!;
    const oa = o[a]!;
    if (Math.abs(da) < 1e-9) {
      if (oa < lo[a]! || oa > hi[a]!) return null;
      continue;
    }
    let near = (lo[a]! - oa) / da;
    let far = (hi[a]! - oa) / da;
    if (near > far) [near, far] = [far, near];
    if (near > t0) {
      t0 = near;
      axis = a;
      sign = da > 0 ? -1 : 1;
    }
    t1 = Math.min(t1, far);
    if (t0 > t1) return null;
  }
  return axis < 0 ? null : { t: t0, axis, sign };
}

/** Tests a shot against the hull and turret of one tank. The direction must have unit length. */
export function rayTank(b: Pose, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): TankHit | null {
  const spec = SPECS[b.cls]!;
  const rx = ox - b.x;
  const ry = oy - b.y;
  const rz = oz - b.z;
  const reach = spec.hz + 1.5;
  const along = -(rx * dx + ry * dy + rz * dz);
  const px = rx + dx * along;
  const py = ry + dy * along;
  const pz = rz + dz * along;
  if (along < -reach || along > max + reach || px * px + py * py + pz * pz > reach * reach) return null;

  toHull(b, rx, ry, rz, tmp);
  const { x: hx, y: hy, z: hz } = tmp;
  toHull(b, dx, dy, dz, tmp);
  const { x: ux, y: uy, z: uz } = tmp;
  const hull = box(hx, hy, hz, ux, uy, uz, spec.hx, 0.2, spec.hullH, spec.hz, max);

  // The turret box turns with the turret.
  const s = Math.sin(b.turret);
  const c = Math.cos(b.turret);
  const tz = hz - spec.turretZ;
  const qx = hx * c - tz * s;
  const qz = hx * s + tz * c;
  const wx = ux * c - uz * s;
  const wz = ux * s + uz * c;
  const top = box(qx, hy, qz, wx, uy, wz, spec.thx, spec.hullH, spec.turretTop, spec.thz, hull ? hull.t : max);
  const hit = top ?? hull;
  if (!hit) return null;

  const turret = top !== null;
  // Outward plate normal in the hull or turret frame. Front plates are sloped back.
  let nx = hit.axis === 0 ? hit.sign : 0;
  let ny = hit.axis === 1 ? hit.sign : 0;
  let nz = hit.axis === 2 ? hit.sign : 0;
  const face: Face = hit.axis === 1 ? Face.Top : hit.axis === 0 ? Face.Side : hit.sign > 0 ? Face.Front : Face.Rear;
  if (face === Face.Front && !turret) {
    ny = 0.42;
    nz = 0.9075;
  }
  const ex = turret ? wx : ux;
  const ez = turret ? wz : uz;
  const cos = Math.min(1, Math.abs(ex * nx + uy * ny + ez * nz));
  const lx = (turret ? qx : hx) + ex * hit.t;
  const ly = hy + uy * hit.t;
  const lz = (turret ? qz : hz) + ez * hit.t;
  if (turret) {
    const x = nx * c + nz * s;
    nz = -nx * s + nz * c;
    nx = x;
  }
  hullToWorld(b as Body, nx, ny, nz, tmp);
  return { t: hit.t, turret, face, cos, lx, ly, lz, nx: tmp.x, ny: tmp.y, nz: tmp.z };
}

export const Outcome = { Pen: 0, Ricochet: 1, NoPen: 2, Rack: 3, Splash: 4 } as const;
export type Outcome = (typeof Outcome)[keyof typeof Outcome];

export interface Damage {
  outcome: Outcome;
  damage: number;
  /** Newly broken parts, as bits of Part. */
  parts: number;
}

/** Decides what one direct hit does. */
export function resolveHit(rng: Rng, target: Pose, hit: TankHit, shell: Pick<Projectile, 'type' | 'pen' | 'damage'>): Damage {
  const spec = SPECS[target.cls]!;
  const a = spec.armour;
  const plate = hit.turret
    ? [a.turretFront, a.turretSide, a.turretRear, a.turretRear][hit.face]!
    : [a.front, a.side, a.rear, a.rear][hit.face]!;
  const he = shell.type === Shell.He;
  // Low hits on the flank, and on the front corners, land on the running gear.
  const running = !hit.turret && hit.ly < spec.hullH * 0.62 && (hit.face === Face.Side || (hit.face !== Face.Top && Math.abs(hit.lx) > spec.hx * 0.66));
  const track = running ? (hit.lx > 0 ? Part.TrackL : Part.TrackR) : 0;

  if (!he && hit.cos < 0.36) return { outcome: Outcome.Ricochet, damage: 0, parts: rng.chance(0.25) ? track : 0 };
  const effective = plate / Math.max(hit.cos, 0.2);
  const pen = shell.pen * rng.range(0.93, 1.07);
  if (pen < effective) {
    // High explosive still hurts through the plate. Armour-piercing does nothing.
    const parts = track && rng.chance(he ? 0.85 : 0.55) ? track : 0;
    return { outcome: Outcome.NoPen, damage: he ? Math.round(shell.damage * Math.min(0.42, 16 / plate)) : 0, parts };
  }

  let parts = track && rng.chance(0.6) ? track : 0;
  let rack = false;
  if (hit.turret) {
    if (rng.chance(0.32)) parts |= Part.Turret;
    if (hit.face === Face.Front && rng.chance(0.25)) parts |= Part.Gun;
    rack = hit.face === Face.Rear ? rng.chance(0.6) : hit.face === Face.Side && hit.lz < -spec.thz * 0.35 && rng.chance(0.4);
  } else {
    if (hit.face === Face.Rear || (hit.face === Face.Side && hit.lz < -spec.hz * 0.45)) {
      if (rng.chance(0.65)) parts |= Part.Engine;
      if (rng.chance(0.45)) parts |= Part.Fire | Part.Engine;
    }
    // Ammunition sits low, just behind the middle of the hull.
    rack = hit.face === Face.Side && hit.lz < spec.hz * 0.08 && hit.lz > -spec.hz * 0.42 && hit.ly < spec.hullH * 0.8 && rng.chance(0.5);
  }
  if (rack) return { outcome: Outcome.Rack, damage: spec.name === 'Command' ? 700 : spec.hp * 2, parts };
  return { outcome: Outcome.Pen, damage: Math.round(shell.damage * rng.range(0.88, 1.12)), parts };
}

/** Chance that a hit goes through, as 0 no, 1 perhaps, 2 yes. The sight shows this to the player. */
export function guessHit(cls: number, hit: TankHit, type: Shell, penMul = 1): 0 | 1 | 2 {
  const a = SPECS[cls]!.armour;
  const plate = hit.turret ? [a.turretFront, a.turretSide, a.turretRear, a.turretRear][hit.face]! : [a.front, a.side, a.rear, a.rear][hit.face]!;
  if (type !== Shell.He && hit.cos < 0.36) return 0;
  const share = (SHELLS[type]!.pen * penMul) / (plate / Math.max(hit.cos, 0.2));
  return share < 0.93 ? 0 : share > 1.07 ? 2 : 1;
}

/** Advances a shell by one tick of flight. */
export function flyShell(p: Projectile): void {
  p.vy -= GRAVITY * SHELLS[p.type]!.drop * DT;
  p.x += p.vx * DT;
  p.y += p.vy * DT;
  p.z += p.vz * DT;
  p.age++;
}

/** Elevation needed to hit something `dist` metres away and `dy` metres higher. */
export function solveElevation(type: Shell, dist: number, dy: number): number {
  const spec = SHELLS[type]!;
  const g = GRAVITY * spec.drop;
  const t = dist / spec.speed;
  return Math.atan2(dy + 0.5 * g * t * t, dist);
}
