// How lamps flicker, fail and recover. The shader draws the glow and the page moves the
// real lights, so both use the same rules here.

import type * as THREE from 'three/webgpu';
import { float, sin, step } from 'three/tsl';
import { env } from './env.ts';
import { Blink } from './geo.ts';

type Float = THREE.Node<'float'>;

/** Brightness from 0 to 1. `r` is random for each lamp. */
export function blinkNode(code: Float, r: Float): Float {
  const t = env.time;
  const is = (n: number) => step(code.sub(n).abs(), 0.5);
  const unsteady = step(-0.35, sin(t.mul(r.mul(20).add(11))).add(sin(t.mul(r.mul(13).add(27)))));
  const lamp = step(env.dark.mul(0.5).add(0.26), r).mul(step(0.45, r).max(unsteady)).mul(step(sin(t.mul(0.13).add(r.mul(40))), 0.93).max(unsteady.mul(0.4)));
  const neon = step(env.dark.mul(0.4), r).mul(step(0.3, r).max(unsteady)).mul(sin(t.mul(47)).mul(0.04).add(0.96));
  const red = step(0.1, sin(t.mul(9).add(r.mul(6))));
  const blue = step(0.1, sin(t.mul(9).add(r.mul(6)).add(Math.PI)));
  const signal = step(0, sin(t.mul(4.2)));
  const alarm = step(0, sin(t.mul(7).add(r.mul(9))));
  return is(Blink.Steady).add(is(Blink.Lamp).mul(lamp)).add(is(Blink.PoliceRed).mul(red)).add(is(Blink.PoliceBlue).mul(blue)).add(is(Blink.Signal).mul(signal)).add(is(Blink.Neon).mul(neon)).add(is(Blink.Alarm).mul(alarm)).add(float(0)) as Float;
}

export function blinkValue(code: number, r: number): number {
  const t = env.time.value;
  const dark = env.dark.value;
  const unsteady = Math.sin(t * (r * 20 + 11)) + Math.sin(t * (r * 13 + 27)) > -0.35;
  switch (code) {
    case Blink.Lamp:
      if (r < 0.26 + dark * 0.5 || (r < 0.45 && !unsteady)) return 0;
      return Math.sin(t * 0.13 + r * 40) < 0.93 ? 1 : unsteady ? 0.4 : 0;
    case Blink.Neon:
      return r < dark * 0.4 || (r < 0.3 && !unsteady) ? 0 : 1;
    case Blink.PoliceRed:
      return Math.sin(t * 9 + r * 6) > 0.1 ? 1 : 0;
    case Blink.PoliceBlue:
      return Math.sin(t * 9 + r * 6 + Math.PI) > 0.1 ? 1 : 0;
    case Blink.Signal:
      return Math.sin(t * 4.2) > 0 ? 1 : 0;
    case Blink.Alarm:
      return Math.sin(t * 7 + r * 9) > 0 ? 1 : 0;
    default:
      return 1;
  }
}
