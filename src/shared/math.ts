// Small maths helpers shared by the match simulation and the browser.
//
// Axes: metres, y up. A yaw of 0 faces +z and a growing yaw turns left (towards
// +x), so forward is (sin yaw, cos yaw) and left is (cos yaw, -sin yaw).

export const TAU = Math.PI * 2;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const saturate = (v: number): number => clamp(v, 0, 1);

export function smoothstep(lo: number, hi: number, v: number): number {
  const t = saturate((v - lo) / (hi - lo));
  return t * t * (3 - 2 * t);
}

/** Wraps an angle into (-PI, PI]. */
export function wrapAngle(a: number): number {
  a %= TAU;
  if (a > Math.PI) a -= TAU;
  else if (a <= -Math.PI) a += TAU;
  return a;
}

/** Moves `from` towards `to` by at most `step`. */
export function approach(from: number, to: number, step: number): number {
  return from < to ? Math.min(from + step, to) : Math.max(from - step, to);
}

export const lerpAngle = (a: number, b: number, t: number): number => a + wrapAngle(b - a) * t;

/** Mixes integers into a well distributed unsigned 32-bit value. */
export function hashInt(a: number, b = 0, c = 0): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13) ^ b, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16) ^ c, 0x27d4eb2f);
  return (h ^ (h >>> 15)) >>> 0;
}

/** Seeded generator. Uses integer steps only, so every JavaScript engine agrees. */
export class Rng {
  private s: number;

  constructor(seed: number) {
    this.s = seed >>> 0;
  }

  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(lo: number, hi: number): number {
    return lo + (hi - lo) * this.next();
  }

  /** Integer in [0, n). */
  int(n: number): number {
    return Math.floor(this.next() * n);
  }

  chance(p: number): boolean {
    return this.next() < p;
  }

  pick<T>(items: readonly T[]): T {
    return items[this.int(items.length)]!;
  }

  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      const t = items[i]!;
      items[i] = items[j]!;
      items[j] = t;
    }
    return items;
  }
}

/** Smooth value noise in [0, 1]. */
export function noise2(x: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const u = smoothstep(0, 1, x - xi);
  const v = smoothstep(0, 1, z - zi);
  const at = (ix: number, iz: number): number => hashInt(ix, iz, seed) / 4294967296;
  return lerp(lerp(at(xi, zi), at(xi + 1, zi), u), lerp(at(xi, zi + 1), at(xi + 1, zi + 1), u), v);
}
