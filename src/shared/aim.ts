// The aiming circle. Every shell lands somewhere inside it. It grows while a tank drives,
// turns, swings its turret or fires, and shrinks while it holds steady.

import { DT, Part, SPECS } from './config.ts';
import type { Body, GunRay } from './tank.ts';
import { hashInt, TAU } from './math.ts';

/** What one metre per second of speed and one radian per second of turning add to the circle. */
const DRIVING = 0.55;
const TURNING = 6;
const SWINGING = 6;
/** What a shot adds, and the widest the circle gets, in circles at rest. */
const KICK = 5;
const WIDEST = 11;

/** Size that the circle cannot shrink below while the tank moves like this. 1 is at rest. */
const floorOf = (b: Body): number => Math.min(WIDEST, Math.hypot(1, b.v * DRIVING, b.w * TURNING, b.turretV * SWINGING));

/** Lets the circle grow at once, or shrink with time. */
export function stepBloom(b: Body): void {
  b.bloom = Math.max(floorOf(b), b.bloom * Math.exp(-DT / SPECS[b.cls]!.settle));
}

export function kickBloom(b: Body): void {
  b.bloom = Math.min(WIDEST, Math.hypot(b.bloom, KICK));
}

/** Angle between the middle of the circle and its edge, in radians. */
export const spreadOf = (b: Body): number => SPECS[b.cls]!.spread * b.bloom * (b.parts & Part.Gun ? 2 : 1);

/** Two even random numbers for a shot. The browser and the match get the same ones from the same number. */
export const luckOf = (seq: number): [number, number] => [(hashInt(seq, 77) >>> 0) / 2 ** 32, (hashInt(seq, 78) >>> 0) / 2 ** 32];

/**
 * Turns a shot away from the middle of the circle by chance. Most land near the middle:
 * it is a normal distribution cut off at two standard deviations, which is the edge.
 */
export function scatter(r: GunRay, spread: number, [u, v]: readonly [number, number]): GunRay {
  const off = (spread * Math.sqrt(-2 * Math.log(1 - u * (1 - Math.exp(-2))))) / 2;
  const side = Math.cos(v * TAU) * off;
  const up = Math.sin(v * TAU) * off;
  const flat = Math.hypot(r.dx, r.dz) || 1;
  const sx = r.dz / flat;
  const sz = -r.dx / flat;
  const x = r.dx + sx * side - ((r.dy * r.dx) / flat) * up;
  const y = r.dy + flat * up;
  const z = r.dz + sz * side - ((r.dy * r.dz) / flat) * up;
  const len = Math.hypot(x, y, z);
  r.dx = x / len;
  r.dy = y / len;
  r.dz = z / len;
  return r;
}
