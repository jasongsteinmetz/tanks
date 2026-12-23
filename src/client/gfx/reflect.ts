// Mirror images in puddles, glass and wet metal, taken from the picture itself.
//
// A ray leaves the surface with steps that grow, and what counts as a hit grows with them, so
// it cannot jump through a wall. Each hit is then refined. The result is half the size of the
// picture, and gets softer with the roughness of the surface.

import * as THREE from 'three/webgpu';
import {
  Break, float, Fn, If, int, interleavedGradientNoise, Loop, max, min, mix, normalize, perspectiveDepthToViewZ, reflect, rtt, saturate, screenCoordinate, screenUV, smoothstep, uniform, vec2, vec3, vec4,
} from 'three/tsl';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Vec4 = THREE.Node<'vec4'>;
interface Picture {
  sample: (uv: Vec2) => Vec4;
}

const STEPS = 30;
/** Each step is this much longer than the one before. The last one ends about 60 m away. */
const GROW = 1.2;
const FIRST = 0.12;

export class Reflections {
  /** Half the width and height of the view at a distance of one metre. */
  private readonly half = uniform(new THREE.Vector2(1, 1));
  private readonly near = uniform(0.1);
  private readonly far = uniform(1000);
  private readonly texel = uniform(new THREE.Vector2(0.001, 0.001));
  private readonly picture;
  private readonly rough: Picture;

  constructor(color: Picture, depth: Picture, normal: Picture, info: Picture) {
    const { half, near, far } = this;
    this.rough = info;
    const depthAt = (uv: Vec2): Float => perspectiveDepthToViewZ(depth.sample(uv).r as Float, near, far) as unknown as Float;
    const place = (uv: Vec2, z: Float): Vec3 => vec3(uv.x.mul(2).sub(1).mul(half.x).mul(z.negate()), float(1).sub(uv.y.mul(2)).mul(half.y).mul(z.negate()), z);
    const onScreen = (p: Vec3): Vec2 => vec2(p.x.div(p.z.negate().mul(half.x)).mul(0.5).add(0.5), float(0.5).sub(p.y.div(p.z.negate().mul(half.y)).mul(0.5)));

    const trace = Fn(() => {
      const z = depthAt(screenUV).toVar();
      const at = place(screenUV, z).toVar();
      const n = normal.sample(screenUV).xyz.toVar();
      const ray = reflect(normalize(at), n).normalize().toVar();
      const found = vec2(0).toVar();
      const strength = float(0).toVar();
      const smooth = info.sample(screenUV).r.lessThan(0.55);
      If(smooth.and(z.greaterThan(far.mul(-0.9))), () => {
        const step = float(FIRST).toVar();
        // Neighbouring pixels start a little apart, which turns bands into fine grain.
        const t = step.mul(interleavedGradientNoise(screenCoordinate.xy).add(0.5)).add(z.negate().mul(0.004)).toVar();
        const p = vec3(0).toVar();
        Loop({ start: int(0), end: int(STEPS), type: 'int', condition: '<' }, () => {
          p.assign(at.add(ray.mul(t)));
          If(p.z.greaterThan(near.negate()), () => {
            Break();
          });
          const uv = onScreen(p).toVar();
          If(uv.x.lessThan(0).or(uv.x.greaterThan(1)).or(uv.y.lessThan(0)).or(uv.y.greaterThan(1)), () => {
            Break();
          });
          const behind = depthAt(uv).sub(p.z).toVar();
          If(behind.greaterThan(0).and(behind.lessThan(step.mul(1.6).add(0.25))), () => {
            // Halve the last step a few times to find the surface.
            const lo = t.sub(step).toVar();
            const hi = t.toVar();
            Loop({ start: int(0), end: int(5), type: 'int', condition: '<' }, () => {
              const m = lo.add(hi).mul(0.5).toVar();
              const q = at.add(ray.mul(m)).toVar();
              If(depthAt(onScreen(q)).greaterThan(q.z), () => {
                hi.assign(m);
              }).Else(() => {
                lo.assign(m);
              });
            });
            found.assign(onScreen(at.add(ray.mul(hi))));
            strength.assign(smoothstep(60, 30, hi));
            Break();
          });
          step.mulAssign(GROW);
          t.addAssign(step);
        });
      });
      // Nothing is known beyond the edges of the picture.
      const edge = min(min(found.x, float(1).sub(found.x)).mul(9), min(found.y, float(1).sub(found.y)).mul(7));
      strength.mulAssign(smoothstep(0, 1, edge));
      // Rays that come back towards the eye would show the far side of things.
      strength.mulAssign(smoothstep(0.85, 0.35, ray.z));
      const c = max(color.sample(found).rgb, vec3(0)).toVar();
      // One very bright lamp must not turn into a swarm of sparks.
      c.mulAssign(float(6).div(max(float(6), max(c.r, max(c.g, c.b)))));
      return vec4(c.mul(strength), strength);
    });
    this.picture = rtt(trace(), null, null, { type: THREE.HalfFloatType });
    this.picture.setResolutionScale(0.5);
  }

  /** Reflected light at this pixel. Wet surfaces smear it mostly upwards and downwards. */
  node(): Vec4 {
    const { picture, texel } = this;
    const rough = this.rough.sample(screenUV).r;
    const reach = mix(float(0.8), float(9), saturate(rough.mul(2.2)));
    const turn = interleavedGradientNoise(screenCoordinate.xy).sub(0.5);
    let sum = picture.sample(screenUV).mul(0.2) as unknown as Vec4;
    const taps: [number, number, number][] = [[0.35, 0.9, 0.14], [-0.35, -0.9, 0.14], [-0.5, 0.45, 0.13], [0.5, -0.45, 0.13], [0.1, 1.9, 0.09], [-0.1, -1.9, 0.09], [0.15, -2.9, 0.04], [-0.15, 2.9, 0.04]];
    for (const [x, y, w] of taps) sum = sum.add(picture.sample(screenUV.add(vec2(x, float(y).add(turn.mul(0.5))).mul(reach).mul(texel))).mul(w)) as unknown as Vec4;
    return sum;
  }

  update(camera: THREE.PerspectiveCamera, width: number, height: number): void {
    const tall = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom;
    this.half.value.set(tall * camera.aspect, tall);
    this.near.value = camera.near;
    this.far.value = camera.far;
    this.texel.value.set(1 / width, 1 / height);
  }

  dispose(): void {
    this.picture.dispose();
  }
}
