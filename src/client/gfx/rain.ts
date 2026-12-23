// Falling rain around the camera. The drops catch the light of nearby lamps and fires.

import * as THREE from 'three/webgpu';
import {
  cameraPosition, cameraProjectionMatrix, cameraViewMatrix, float, Fn, fract, instanceIndex, length, Loop, max, mod, positionGeometry, saturate, sin, uniform, uniformArray, varying, vec3, vec4,
} from 'three/tsl';
import { env } from './env.ts';
import type { LightSource } from './lights.ts';
import { overlay } from './overlay.ts';

const NEAR = 8;
const BOX = [34, 22, 34] as const;

export class Rain {
  readonly mesh: THREE.Mesh;
  /** 0 under a roof, 1 in the open. */
  readonly open = uniform(1);
  readonly strength = uniform(1);
  /** Drops closer than this are left out. Through the sight they would look like planks. */
  readonly clear = uniform(0.7);
  private readonly where = Array.from({ length: NEAR }, () => new THREE.Vector4(0, -1000, 0, 1));
  private readonly tint = Array.from({ length: NEAR }, () => new THREE.Vector4());
  private readonly geometry = new THREE.InstancedBufferGeometry();

  constructor() {
    const quad = new THREE.PlaneGeometry(2, 1);
    this.geometry.index = quad.index;
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.density(1);
    const where = uniformArray<'vec4'>(this.where, 'vec4');
    const tint = uniformArray<'vec4'>(this.tint, 'vec4');
    const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    const i = float(instanceIndex);
    const rnd = fract(sin(vec3(i.mul(12.9898), i.mul(78.233), i.mul(39.425))).mul(43758.5453));
    const box = vec3(...BOX);
    const speed = rnd.x.mul(5).add(15);
    const vel = vec3(env.wind.x.mul(1.1), speed.negate(), env.wind.y.mul(1.1));
    const spot = mod(rnd.mul(box).add(vel.mul(env.time)).sub(cameraPosition), box).sub(box.mul(0.5));
    const at = cameraPosition.add(spot);
    const view = cameraViewMatrix.mul(vec4(at, 1)).xyz;
    const dir = cameraViewMatrix.mul(vec4(vel.normalize(), 0)).xyz;
    const across = dir.cross(view.normalize()).normalize();
    const dist = max(length(view), 0.5);
    const p = positionGeometry;
    const wide = max(float(0.0035), dist.mul(0.00055));
    mat.vertexNode = cameraProjectionMatrix.mul(vec4(view.add(across.mul(p.x.mul(wide))).add(dir.mul(p.y.mul(rnd.y.mul(0.35).add(0.45)))), 1));
    const glow = Fn(() => {
      const sum = vec3(0.016, 0.02, 0.027).add(env.flashColor.mul(env.flash).mul(0.16)).toVar();
      Loop(NEAR, ({ i: k }) => {
        const l = where.element(k);
        const d = at.sub(l.xyz);
        sum.addAssign(tint.element(k).xyz.div(d.dot(d).add(1.5)));
      });
      return sum;
    });
    const fade = saturate(dist.sub(this.clear)).mul(saturate(float(BOX[0] / 2).sub(dist).mul(0.25)));
    const across01 = varying(p.x);
    const along01 = varying(p.y.add(0.5));
    const shape = float(1).sub(across01.mul(across01)).mul(along01.mul(float(1).sub(along01)).mul(4));
    mat.colorNode = varying(glow().mul(fade).mul(this.open).mul(this.strength)).mul(shape).mul(0.85);
    this.mesh = new THREE.Mesh(this.geometry, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 40;
  }

  density(share: number): void {
    this.geometry.instanceCount = Math.round(9000 * share);
  }

  update(camera: THREE.Camera, sources: Set<LightSource>): void {
    // Keep the lights that matter most near the camera.
    const { x, y, z } = camera.position;
    const best: { s: LightSource; k: number }[] = [];
    for (const s of sources) {
      if (s.power <= 0) continue;
      const d = (s.x - x) ** 2 + (s.y - y) ** 2 + (s.z - z) ** 2;
      if (d > 1600) continue;
      best.push({ s, k: s.power / (d + 30) });
    }
    best.sort((a, b) => b.k - a.k);
    for (let i = 0; i < NEAR; i++) {
      const s = best[i]?.s;
      if (s) {
        this.where[i]!.set(s.x, s.y, s.z, 1);
        const k = s.power * 0.012;
        this.tint[i]!.set(s.color.r * k, s.color.g * k, s.color.b * k, 1);
      } else this.tint[i]!.set(0, 0, 0, 0);
    }
  }
}
