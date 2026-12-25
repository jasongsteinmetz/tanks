// Smoke, dust, fire, sparks and embers. Each particle is written once, when it is born.
// The graphics card works out the rest of its life from that, so thousands cost little.

import * as THREE from 'three/webgpu';
import {
  attribute, cameraProjectionMatrix, cameraViewMatrix, cos, exp, float, floor, length, max, mix, positionGeometry, saturate, select, sin, smoothstep, step, texture, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { env } from './env.ts';
import { overlay } from './overlay.ts';
import type { Surfaces } from './textures.ts';

export const Look = { Smoke: 0, Dust: 1, Fire: 2, Spark: 3, Flash: 4, Ember: 5, Water: 6 } as const;
export type Look = (typeof Look)[keyof typeof Look];

export interface Puff {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  life: number;
  /** Size at birth and at the end, in metres. */
  size: number;
  grow?: number;
  /** How quickly the air stops it, per second. */
  drag?: number;
  /** Downward pull. Negative values rise. */
  fall?: number;
  color?: readonly [number, number, number];
  alpha?: number;
  look: Look;
  /** Height below which it fades, which hides the line where it meets the ground. */
  floor?: number;
  /** Seconds until it appears. */
  wait?: number;
  /** Light it gives off, for smoke near a fire. */
  glow?: number;
}

const FIELDS = ['born', 'motion', 'shape', 'tint', 'info'] as const;

class Pool {
  readonly mesh: THREE.Mesh;
  private readonly data: THREE.InstancedBufferAttribute[] = [];
  private readonly size: number;
  private next = 0;
  private from = 0;
  private count = 0;

  constructor(size: number, additive: boolean, s: Surfaces) {
    this.size = size;
    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(2, 2);
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    for (const name of FIELDS) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      if (name === 'born') for (let i = 0; i < size; i++) a.setW(i, -1e6);
      g.setAttribute(name, a);
      this.data.push(a);
    }
    g.instanceCount = size;
    this.mesh = new THREE.Mesh(g, particleMaterial(s, additive));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 31 : 30;
  }

  add(p: Puff): void {
    const i = this.next;
    this.next = (i + 1) % this.size;
    this.count = Math.min(this.size, this.count + 1);
    const [born, move, shape, tint, info] = this.data as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute];
    born.setXYZW(i, p.x, p.y, p.z, env.time.value + (p.wait ?? 0));
    move.setXYZW(i, p.vx ?? 0, p.vy ?? 0, p.vz ?? 0, p.life);
    shape.setXYZW(i, p.size, p.grow ?? p.size, p.drag ?? 0, p.fall ?? 0);
    const c = p.color ?? [1, 1, 1];
    tint.setXYZW(i, c[0], c[1], c[2], p.alpha ?? 1);
    info.setXYZW(i, p.look, Math.random(), p.floor ?? -100, p.glow ?? 0);
  }

  /** Ends every one of them at once. */
  clear(): void {
    const born = this.data[0]!;
    for (let i = 0; i < this.size; i++) born.setW(i, -1e6);
    this.from = this.next = 0;
    this.count = this.size;
  }

  flush(): void {
    if (!this.count) return;
    for (const a of this.data) {
      a.clearUpdateRanges();
      const end = this.from + this.count;
      a.addUpdateRange(this.from * 4, Math.min(this.count, this.size - this.from) * 4);
      if (end > this.size) a.addUpdateRange(0, (end - this.size) * 4);
      a.needsUpdate = true;
    }
    this.from = this.next;
    this.count = 0;
  }
}

function particleMaterial(s: Surfaces, additive: boolean): THREE.MeshBasicNodeMaterial {
  const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide }));
  mat.blending = THREE.CustomBlending;
  mat.blendSrc = THREE.OneFactor;
  mat.blendDst = additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
  mat.blendSrcAlpha = THREE.ZeroFactor;
  mat.blendDstAlpha = THREE.OneFactor;

  const born = attribute<'vec4'>('born', 'vec4');
  const move = attribute<'vec4'>('motion', 'vec4');
  const shape = attribute<'vec4'>('shape', 'vec4');
  const tint = attribute<'vec4'>('tint', 'vec4');
  const info = attribute<'vec4'>('info', 'vec4');
  const age = env.time.sub(born.w);
  const t = saturate(age.div(move.w));
  const alive = step(0, age).mul(step(age, move.w));
  const look = info.x;
  const is = (n: number) => step(look.sub(n).abs(), 0.5);
  const rnd = info.y;

  const drag = max(shape.z, 0.001);
  const travelled = move.xyz.mul(float(1).sub(exp(drag.mul(age).negate())).div(drag));
  const light = is(Look.Smoke).add(is(Look.Dust)).add(is(Look.Fire).mul(0.4)).add(is(Look.Ember));
  const windy = vec3(env.wind.x, 0, env.wind.y).mul(age).mul(light).mul(0.42).mul(saturate(age.mul(0.7)));
  const flutter = vec3(sin(age.mul(5).add(rnd.mul(40))), sin(age.mul(3.1).add(rnd.mul(70))).mul(0.5), cos(age.mul(4.1).add(rnd.mul(20)))).mul(is(Look.Ember)).mul(0.35).mul(saturate(age));
  const centre = born.xyz.add(travelled).add(windy).add(flutter).sub(vec3(0, shape.w.mul(age).mul(age).mul(0.5), 0));
  // Sparks stay on the ground once they land.
  const at = vec3(centre.x, select(look.greaterThan(2.5).and(look.lessThan(3.5)), max(centre.y, info.z.add(0.03)), centre.y), centre.z);
  const view = cameraViewMatrix.mul(vec4(at, 1)).xyz;
  const size = mix(shape.x, shape.y, float(1).sub(float(1).sub(t).pow(2.2))).mul(alive);
  const spinning = rnd.sub(0.5).mul(age).mul(0.5).add(rnd.mul(6.28));
  const c = cos(spinning);
  const q = sin(spinning);
  const p = positionGeometry.xy;
  const turned = vec2(p.x.mul(c).sub(p.y.mul(q)), p.x.mul(q).add(p.y.mul(c)));
  // Sparks are drawn as short streaks along their path.
  const speed = move.xyz.mul(exp(drag.mul(age).negate())).sub(vec3(0, shape.w.mul(age), 0));
  const along = cameraViewMatrix.mul(vec4(speed, 0)).xyz;
  const dir = along.xy.div(max(length(along.xy), 0.001));
  const streak = max(length(along.xy).mul(shape.y), shape.x);
  const spark = dir.mul(p.y.mul(streak)).add(vec2(dir.y.negate(), dir.x).mul(p.x.mul(max(shape.x, view.z.negate().mul(0.0011))))).mul(alive);
  const offset = select(look.greaterThan(2.5).and(look.lessThan(3.5)), spark, turned.mul(size));
  mat.vertexNode = cameraProjectionMatrix.mul(vec4(view.add(vec3(offset, 0)), 1));

  const uv = varying(p.mul(0.5).add(0.5));
  const vt = varying(t);
  const vLook = varying(look);
  const vRnd = varying(rnd);
  const vTint = varying(tint);
  const vGlow = varying(info.w);
  const dist = varying(length(view));
  const thick = dist.mul(env.fogDensity).mul(-0.8).exp();
  const height = varying(at.y.add(offset.y).sub(info.z));
  const cell = floor(vRnd.mul(15.99));
  const puff = texture(s.puffs, uv.clamp(0.01, 0.99).add(vec2(cell.mod(4), floor(cell.div(4)))).mul(0.25));
  const r = length(uv.sub(0.5)).mul(2);
  const isF = (n: number) => step(vLook.sub(n).abs(), 0.5);
  // Do not fill the screen when a cloud drifts through the camera.
  const nearby = smoothstep(0.4, 3, dist);
  const rise = smoothstep(0, 0.12, vt);
  const ground = smoothstep(0, 0.9, height);

  if (additive) {
    const heat = saturate(float(1).sub(vt).mul(1.15)).mul(puff.x);
    const fire = mix(vec3(0.7, 0.05, 0.005), mix(vec3(1.6, 0.42, 0.06), vec3(2.6, 1.7, 0.75), smoothstep(0.5, 0.9, heat)), smoothstep(0.12, 0.55, heat)).mul(smoothstep(0.04, 0.4, heat)).mul(rise);
    const cool = float(1).sub(vt);
    const streakShape = smoothstep(1, 0.1, uv.x.sub(0.5).abs().mul(2)).mul(smoothstep(0, 0.35, uv.y)).mul(smoothstep(1, 0.8, uv.y)).mul(cool.pow(0.6));
    const flash = saturate(float(1).sub(r)).pow(2.4).mul(cool.pow(2));
    const ember = smoothstep(1, 0.2, r).mul(cool).mul(sin(vt.mul(40).add(vRnd.mul(30))).mul(0.3).add(0.7));
    const c0 = fire.mul(isF(Look.Fire)).add(vec3(1).mul(streakShape).mul(isF(Look.Spark))).add(vec3(1).mul(flash).mul(isF(Look.Flash))).add(vec3(1).mul(ember).mul(isF(Look.Ember)));
    mat.colorNode = c0.mul(vTint.xyz).mul(vTint.w).mul(thick);
    mat.opacityNode = float(1);
    return mat;
  }
  const wispy = smoothstep(vt.mul(0.55), vt.mul(0.55).add(0.45), puff.x);
  const drops = smoothstep(0.35, 0.75, puff.x.mul(puff.z.mul(1.2).add(0.4)));
  const fade = float(1).sub(vt).pow(1.25);
  const alpha = saturate(mix(wispy, drops, isF(Look.Water)).mul(fade).mul(rise).mul(vTint.w).mul(nearby).mul(ground));
  const ambient = env.flashColor.mul(env.flash).mul(0.55).add(env.ambient);
  // Fire lights the underside of its smoke, and only while the smoke is young.
  const under = saturate(float(0.62).sub(varying(turned.y).mul(0.62)));
  const inner = vec3(1.25, 0.38, 0.08).mul(vGlow).mul(env.day.mul(-0.4).add(1)).mul(float(1).sub(vt).pow(6)).mul(puff.x).mul(under);
  const lit = vTint.xyz.mul(ambient.mul(puff.y.mul(1.5).add(0.25))).add(inner);
  // Distant smoke takes on the colour of the haze.
  const shade = mix(env.fogColor.mul(1.1), lit, thick);
  mat.colorNode = shade.mul(alpha);
  mat.opacityNode = alpha;
  return mat;
}

export class Particles {
  readonly group = new THREE.Group();
  private readonly soft: Pool;
  private readonly bright: Pool;

  constructor(s: Surfaces) {
    this.soft = new Pool(5000, false, s);
    this.bright = new Pool(5000, true, s);
    this.group.add(this.soft.mesh, this.bright.mesh);
  }

  add(p: Puff): void {
    const additive = p.look === Look.Fire || p.look === Look.Spark || p.look === Look.Flash || p.look === Look.Ember;
    (additive ? this.bright : this.soft).add(p);
  }

  clear(): void {
    this.soft.clear();
    this.bright.clear();
  }

  flush(): void {
    this.soft.flush();
    this.bright.flush();
  }
}
