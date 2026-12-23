// Night sky, storm clouds, the burning horizon and fog.

import * as THREE from 'three/webgpu';
import {
  cameraPosition, exp, float, fog, Fn, length, max, mix, normalize, positionLocal, positionWorld, pow, saturate, smoothstep, texture, vec2, vec3,
} from 'three/tsl';
import { Rng } from '../../shared/math.ts';
import { HALF } from '../../shared/world.ts';
import { env } from './env.ts';
import type { Surfaces } from './textures.ts';

type Vec3 = THREE.Node<'vec3'>;

/** Light in the air in a given direction, which both the sky and the fog use. */
const airLight = Fn(([dir]: [Vec3]) => {
  const low = pow(saturate(float(1).sub(dir.y.abs())), 5);
  // Fires glow behind the skyline to the east and south.
  const glow = pow(saturate(dir.x.mul(0.8).add(dir.z.mul(0.45)).add(0.15)), 3);
  const base = env.fogColor.mul(low.mul(1.2).add(0.55)).add(vec3(0.05, 0.017, 0.004).mul(glow).mul(low));
  const toFlash = pow(saturate(dir.dot(env.flashDir).mul(0.5).add(0.5)), 4);
  return base.add(env.flashColor.mul(env.flash).mul(toFlash.mul(0.16).add(0.025)));
});

export class Sky {
  readonly group = new THREE.Group();
  private readonly dome: THREE.Mesh;

  constructor(scene: THREE.Scene, s: Surfaces) {
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    const dir = normalize(positionLocal);
    const plane = dir.xz.div(max(dir.y, 0).add(0.16));
    const drift = vec2(env.time.mul(0.0035), env.time.mul(0.0016));
    const a = texture(s.noise, plane.mul(0.085).add(drift)).r;
    const b = texture(s.noise, plane.mul(0.21).sub(drift.mul(1.7))).g;
    const cloud = smoothstep(0.32, 0.8, a.mul(0.68).add(b.mul(0.36)));
    const up = smoothstep(-0.02, 0.35, dir.y);
    const air = airLight(dir as Vec3);
    const toFlash = pow(saturate(dir.dot(env.flashDir)), 7);
    const lit = env.flashColor.mul(env.flash).mul(toFlash.mul(1.4).add(0.07)).mul(cloud.mul(0.85).add(0.15));
    const cover = mix(vec3(0.004, 0.0055, 0.0085), vec3(0.02, 0.022, 0.027), cloud);
    mat.colorNode = mix(air, cover.add(lit), up);
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1400, 48, 24), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    this.group.add(this.dome, this.skyline());
    scene.add(this.group);

    // Fog is thicker near the ground and picks up the colour of the air behind it.
    const toEye = positionWorld.sub(cameraPosition);
    const dist = length(toEye);
    const height = exp(max(positionWorld.y, 0).mul(-0.028));
    const patch = texture(s.noise, positionWorld.xz.mul(0.006).add(drift.mul(3))).r;
    const amount = float(1).sub(exp(dist.mul(env.fogDensity).mul(height.mul(0.8).add(0.2)).mul(patch.mul(0.7).add(0.65)).negate()));
    scene.fogNode = fog(airLight(normalize(toEye) as Vec3), amount);
  }

  /** Ruined towers beyond the edge of the map, which stand out against flashes. */
  private skyline(): THREE.Mesh {
    const rng = new Rng(4242);
    const pos: number[] = [];
    const box = (x: number, z: number, w: number, d: number, h: number, cut: number): void => {
      const x0 = x - w;
      const x1 = x + w;
      const z0 = z - d;
      const z1 = z + d;
      // Broken roof lines: every corner ends at another height.
      const t = [h, h - cut * rng.next(), h - cut * rng.next(), h - cut * rng.next()];
      const c: [number, number, number][] = [[x0, z0, t[0]!], [x1, z0, t[1]!], [x1, z1, t[2]!], [x0, z1, t[3]!]];
      for (let i = 0; i < 4; i++) {
        const p = c[i]!;
        const q = c[(i + 1) % 4]!;
        pos.push(p[0], -8, p[1], q[0], -8, q[1], q[0], q[2], q[1], p[0], -8, p[1], q[0], q[2], q[1], p[0], p[2], p[1]);
      }
      pos.push(c[0]![0], t[0]!, c[0]![1], c[1]![0], t[1]!, c[1]![1], c[2]![0], t[2]!, c[2]![1], c[0]![0], t[0]!, c[0]![1], c[2]![0], t[2]!, c[2]![1], c[3]![0], t[3]!, c[3]![1]);
    };
    for (let i = 0; i < 240; i++) {
      const a = (i / 240) * Math.PI * 2 + rng.range(-0.02, 0.02);
      // The map is a square, so its corners reach further out than its sides.
      const r = Math.max(rng.range(410, 720), (HALF + 55 + rng.range(0, 120)) / Math.max(Math.abs(Math.sin(a)), Math.abs(Math.cos(a))));
      const tall = rng.chance(0.16);
      const h = tall ? rng.range(80, 170) : rng.range(18, 70);
      box(Math.sin(a) * r, Math.cos(a) * r, rng.range(7, 19), rng.range(7, 19), h, h * (rng.chance(0.4) ? 0.45 : 0.06));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
    const dir = normalize(positionWorld.sub(cameraPosition)) as Vec3;
    // Distance hides the walls in haze, but they stay darker than the sky.
    const haze = smoothstep(250, 900, length(positionWorld.sub(cameraPosition)));
    // Their feet stand in the same mist as the ruins in front of them.
    mat.colorNode = airLight(dir).mul(mix(float(0.86), haze.mul(0.45).add(0.24), smoothstep(4, 85, positionWorld.y)));
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  update(camera: THREE.Camera): void {
    this.dome.position.copy(camera.position);
  }
}
