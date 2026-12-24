// What falls or blows past the camera: rain, snow or sand. It catches the light of nearby lamps and fires.

import * as THREE from 'three/webgpu';
import {
  cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cos, float, Fn, fract, instanceIndex, length, Loop, max, mod, positionGeometry, saturate, sin, smoothstep, uniform, uniformArray, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { rainIn, type Sky, Weather } from '../../shared/sky.ts';
import { env } from './env.ts';
import type { LightSource } from './lights.ts';
import { overlay } from './overlay.ts';

type Vec3 = THREE.Node<'vec3'>;
const NEAR = 8;

export class Rain {
  readonly group = new THREE.Group();
  /** 0 under a roof, 1 in the open. */
  readonly open = uniform(1);
  /** Drops closer than this are left out. Through the sight they would look like planks. */
  readonly clear = uniform(0.7);
  private readonly where = Array.from({ length: NEAR }, () => new THREE.Vector4(0, -1000, 0, 1));
  private readonly tint = Array.from({ length: NEAR }, () => new THREE.Vector4());
  private readonly drops: THREE.Mesh;
  private readonly flakes: THREE.Mesh;
  private readonly grains: THREE.Mesh;
  private readonly clouds: THREE.Mesh;
  private share = 1;
  private amount = 1;

  constructor() {
    const where = uniformArray<'vec4'>(this.where, 'vec4');
    const tint = uniformArray<'vec4'>(this.tint, 'vec4');
    /** Light at a place, from the sky, from flashes and from the nearest lamps. */
    const lightAt = (at: Vec3, sky: Vec3): Vec3 => Fn(() => {
      const sum = sky.add(env.flashColor.mul(env.flash).mul(0.16)).toVar();
      Loop(NEAR, ({ i: k }) => {
        const d = at.sub(where.element(k).xyz);
        sum.addAssign(tint.element(k).xyz.div(d.dot(d).add(1.5)));
      });
      return sum;
    })() as unknown as Vec3;
    const i = float(instanceIndex);
    const rnd = fract(sin(vec3(i.mul(12.9898), i.mul(78.233), i.mul(39.425))).mul(43758.5453));
    /** Moves with the wind inside a box that travels with the camera. */
    const spot = (box: Vec3, vel: Vec3): Vec3 => mod(rnd.mul(box).add(vel.mul(env.time)).sub(cameraPosition), box).sub(box.mul(0.5)) as Vec3;
    const p = positionGeometry;
    const across01 = varying(p.x);
    const along01 = varying(p.y.add(0.5));
    const streak = float(1).sub(across01.mul(across01)).mul(along01.mul(float(1).sub(along01)).mul(4));

    /** Thin lines along the way they fly. */
    const lines = (size: readonly [number, number, number], vel: Vec3, long: THREE.Node<'float'>, wide: number, sky: Vec3, solid: boolean): THREE.Mesh => {
      const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: solid ? THREE.NormalBlending : THREE.AdditiveBlending, side: THREE.DoubleSide }));
      const at = cameraPosition.add(spot(vec3(...size), vel)) as Vec3;
      const view = cameraViewMatrix.mul(vec4(at, 1)).xyz;
      const dir = cameraViewMatrix.mul(vec4(vel.normalize(), 0)).xyz;
      const across = dir.cross(view.normalize()).normalize();
      const dist = max(length(view), 0.5);
      mat.vertexNode = cameraProjectionMatrix.mul(vec4(view.add(across.mul(p.x.mul(max(float(wide), dist.mul(0.00055))))).add(dir.mul(p.y.mul(long))), 1));
      const fade = saturate(dist.sub(this.clear)).mul(saturate(float(size[0] / 2).sub(dist).mul(0.25))).mul(this.open);
      if (solid) {
        mat.colorNode = varying(lightAt(at, sky));
        mat.opacityNode = varying(fade).mul(streak).mul(0.55);
      } else mat.colorNode = varying(lightAt(at, sky).mul(fade)).mul(streak).mul(0.85);
      return this.mesh(mat, 40);
    };
    /** Soft discs that always face the camera. */
    const discs = (size: readonly [number, number, number], vel: Vec3, sway: number, wide: THREE.Node<'float'>, sky: Vec3, alpha: number, soft: number, clear: THREE.Node<'float'>, order: number): THREE.Mesh => {
      const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false }));
      const swing = vec3(sin(env.time.mul(rnd.y.add(0.7)).add(rnd.x.mul(40))), 0, cos(env.time.mul(rnd.x.add(0.6)).add(rnd.z.mul(40)))).mul(sway);
      const at = cameraPosition.add(spot(vec3(...size), vel)).add(swing) as Vec3;
      const view = cameraViewMatrix.mul(vec4(at, 1)).xyz;
      const dist = max(length(view), 0.3);
      const uv = vec2(p.x, p.y.mul(2));
      mat.vertexNode = cameraProjectionMatrix.mul(vec4(view.add(vec3(uv.mul(max(wide, dist.mul(0.0017))), 0)), 1));
      const fade = saturate(dist.sub(clear).mul(0.6)).mul(saturate(float(size[0] / 2).sub(dist).mul(0.3))).mul(this.open);
      mat.colorNode = varying(lightAt(at, sky));
      mat.opacityNode = varying(fade).mul(smoothstep(1, soft, length(varying(uv)))).mul(alpha);
      return this.mesh(mat, order);
    };

    const { wind, ambient } = env;
    this.drops = lines([34, 22, 34], vec3(wind.x.mul(1.1), rnd.x.mul(5).add(15).negate(), wind.y.mul(1.1)) as Vec3, rnd.y.mul(0.35).add(0.45) as THREE.Node<'float'>, 0.0035, ambient.mul(0.46) as Vec3, false);
    this.flakes = discs([30, 18, 30], vec3(wind.x.mul(0.45), rnd.x.mul(0.8).add(1).negate(), wind.y.mul(0.45)) as Vec3, 0.35, rnd.z.mul(0.014).add(0.014) as THREE.Node<'float'>, ambient.mul(2).add(vec3(0.02, 0.024, 0.03)) as Vec3, 0.9, 0.35, this.clear, 40);
    const blown = vec3(wind.x.mul(rnd.x.mul(0.9).add(1.5)), rnd.y.sub(0.6).mul(1.2), wind.y.mul(rnd.x.mul(0.9).add(1.5))) as Vec3;
    this.grains = lines([30, 14, 30], blown, rnd.y.mul(0.22).add(0.12) as THREE.Node<'float'>, 0.003, ambient.mul(1.25) as Vec3, true);
    this.clouds = discs([64, 12, 64], vec3(wind.x.mul(1.4), 0, wind.y.mul(1.4)) as Vec3, 0, rnd.z.mul(4).add(3.5) as THREE.Node<'float'>, vec3(1.02, 0.98, 0.92).mul(ambient) as Vec3, 0.13, 0, this.clear.add(3) as THREE.Node<'float'>, 39);
    this.group.add(this.drops, this.flakes, this.grains, this.clouds);
  }

  private mesh(mat: THREE.Material, order: number): THREE.Mesh {
    const quad = new THREE.PlaneGeometry(2, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    return mesh;
  }

  /** Chooses what fills the air. */
  show(sky: Sky): void {
    this.amount = rainIn(sky);
    this.drops.visible = this.amount > 0;
    this.flakes.visible = sky.weather === Weather.Snow;
    this.grains.visible = this.clouds.visible = sky.weather === Weather.Dust;
    this.density(this.share);
  }

  density(share: number): void {
    this.share = share;
    for (const [mesh, n] of [[this.drops, 9000 * this.amount], [this.flakes, 8000], [this.grains, 5000], [this.clouds, 90]] as const) (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.round(n * share);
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
