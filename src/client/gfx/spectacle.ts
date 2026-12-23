// Big things far away: lightning, the nuclear cloud, rockets, fires beyond the city, a
// giant that only shows in flashes, and birds. None of it touches the match.

import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraProjectionMatrix, cameraViewMatrix, exp, float, length, max, min, mix, positionGeometry, positionWorld, pow, saturate, sin, smoothstep, step, texture, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { Rng } from '../../shared/math.ts';
import { env } from './env.ts';
import { overlay } from './overlay.ts';
import type { Surfaces } from './textures.ts';

const GLOWS = 14;
const STREAKS = 10;
const BIRDS = 60;

const slots = (n: number, names: string[], shape: THREE.BufferGeometry): { g: THREE.InstancedBufferGeometry; a: THREE.InstancedBufferAttribute[] } => {
  const g = new THREE.InstancedBufferGeometry();
  g.index = shape.index;
  g.setAttribute('position', shape.getAttribute('position'));
  const a = names.map((name, k) => {
    const at = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    at.setUsage(THREE.DynamicDrawUsage);
    if (k === 0) for (let i = 0; i < n; i++) at.setW(i, -1e6);
    g.setAttribute(name, at);
    return at;
  });
  g.instanceCount = n;
  return { g, a };
};

export class Spectacle {
  readonly group = new THREE.Group();
  private readonly glows: ReturnType<typeof slots>;
  private readonly streaks: ReturnType<typeof slots>;
  private readonly birds: ReturnType<typeof slots>;
  private readonly next = { glow: 0, streak: 0, bird: 0 };
  private readonly bolt: THREE.Mesh;
  private readonly boltBorn = uniform(-1e6);
  private readonly giant: THREE.Mesh;
  private giantUntil = 0;
  private readonly cloud: THREE.Mesh;
  private readonly cloudBorn = uniform(-1e6);

  constructor(s: Surfaces) {
    const quad = new THREE.PlaneGeometry(2, 2);
    this.glows = slots(GLOWS, ['place', 'tint', 'info'], quad);
    this.group.add(this.mesh(this.glows.g, this.glowMaterial(), 14));
    this.streaks = slots(STREAKS, ['start', 'path', 'info'], quad);
    this.group.add(this.mesh(this.streaks.g, this.streakMaterial(), 15));
    const wing = new THREE.BufferGeometry();
    wing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.18, 0, 0, -0.16, 0.5, 0, -0.1, 0, 0, 0.18, -0.5, 0, -0.1, 0, 0, -0.16, 0.03, 0, 0.24, -0.03, 0, 0.24, 0, 0, -0.3], 3));
    this.birds = slots(BIRDS, ['place', 'motion', 'info'], wing);
    this.group.add(this.mesh(this.birds.g, this.birdMaterial(), 0));

    const bm = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    const age = env.time.sub(this.boltBorn);
    const pulse = saturate(float(1).sub(age.mul(3.4))).mul(step(0, age)).mul(step(0.3, sin(age.mul(62))).mul(0.7).add(0.3));
    bm.colorNode = vec3(5, 6, 8).mul(pulse).mul(varying(attribute<'float'>('bright', 'float')));
    this.bolt = this.mesh(new THREE.BufferGeometry(), bm, 13);
    this.bolt.visible = false;
    this.group.add(this.bolt);

    // The giant is darker than the clouds that light up behind it.
    const gm = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, fog: false, depthWrite: false }));
    const mist = texture(s.noise, positionWorld.xy.mul(0.004)).r;
    gm.colorNode = vec3(0.006, 0.008, 0.011);
    gm.opacityNode = saturate(env.flash.mul(1.6).sub(0.12)).mul(smoothstep(0, 75, positionWorld.y)).mul(mist.mul(0.35).add(0.7));
    const shape = giantShape();
    this.giant = this.mesh(shape, gm, 12);
    // Its depth is drawn first, so that limbs do not shine through each other.
    const solid = new THREE.MeshBasicNodeMaterial({ colorWrite: false, fog: false });
    solid.transparent = true;
    this.giant.add(this.mesh(shape, solid, 11.5));
    this.giant.visible = false;
    this.group.add(this.giant);

    this.cloud = this.mesh(new THREE.PlaneGeometry(2, 2), this.cloudMaterial(s), 11);
    this.cloud.visible = false;
    this.group.add(this.cloud);
  }

  private mesh(g: THREE.BufferGeometry, m: THREE.Material, order: number): THREE.Mesh {
    const o = new THREE.Mesh(g, m);
    o.frustumCulled = false;
    o.renderOrder = order;
    return o;
  }

  private glowMaterial(): THREE.MeshBasicNodeMaterial {
    const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending }));
    const place = attribute<'vec4'>('place', 'vec4');
    const tint = attribute<'vec4'>('tint', 'vec4');
    const info = attribute<'vec4'>('info', 'vec4');
    const age = env.time.sub(place.w);
    const k = age.div(info.y);
    const on = step(0, age).mul(step(k, 1));
    const view = cameraViewMatrix.mul(vec4(place.xyz, 1)).xyz;
    const size = info.x.mul(k.mul(0.5).add(0.6)).mul(on);
    mat.vertexNode = cameraProjectionMatrix.mul(vec4(view.add(vec3(positionGeometry.xy.mul(vec2(size, size.mul(info.z))), 0)), 1));
    const p = varying(positionGeometry.xy);
    const r = length(p);
    const fade = varying(saturate(age.mul(14)).mul(pow(saturate(float(1).sub(k)), 1.7)).mul(sin(env.time.mul(31).add(place.x)).mul(0.1).add(0.9)));
    mat.colorNode = varying(tint.xyz).mul(pow(saturate(float(1).sub(r)), 2.2).add(smoothstep(0.24, 0, r).mul(1.5))).mul(fade);
    return mat;
  }

  private streakMaterial(): THREE.MeshBasicNodeMaterial {
    const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    const from = attribute<'vec4'>('start', 'vec4');
    const path = attribute<'vec4'>('path', 'vec4');
    const info = attribute<'vec4'>('info', 'vec4');
    const age = env.time.sub(from.w);
    const along = positionGeometry.y.mul(0.5).add(0.5);
    // `along` is 1 at the head and 0 at the end of the tail.
    const t = age.sub(float(1).sub(along).mul(1.5));
    const at = (u: THREE.Node<'float'>): THREE.Node<'vec3'> => from.xyz.add(path.xyz.mul(u)).sub(vec3(0, u.mul(u).mul(path.w), 0));
    const u = max(t, 0);
    const a = cameraViewMatrix.mul(vec4(at(u), 1)).xyz;
    const b = cameraViewMatrix.mul(vec4(at(u.add(0.05)), 1)).xyz;
    const side = b.sub(a).cross(a).normalize();
    const on = step(0, age).mul(step(age, info.x));
    const wide = mix(float(2.6), float(0.9), along).mul(on);
    mat.vertexNode = cameraProjectionMatrix.mul(vec4(a.add(side.mul(positionGeometry.x.mul(wide))), 1));
    const q = varying(vec2(positionGeometry.x, along));
    const edge = float(1).sub(q.x.mul(q.x));
    mat.colorNode = mix(vec3(0.05, 0.04, 0.035), vec3(6, 2.9, 1), pow(q.y, 14)).add(vec3(0.7, 0.24, 0.07).mul(pow(q.y, 4))).mul(edge).mul(q.y);
    return mat;
  }

  private birdMaterial(): THREE.MeshBasicNodeMaterial {
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    const place = attribute<'vec4'>('place', 'vec4');
    const move = attribute<'vec4'>('motion', 'vec4');
    const info = attribute<'vec4'>('info', 'vec4');
    const age = env.time.sub(place.w);
    const on = step(0, age).mul(step(age, move.w));
    const p = positionGeometry;
    const flap = sin(env.time.mul(info.x).add(info.y)).mul(abs(p.x)).mul(1.3);
    const dir = move.xyz.normalize();
    const side = vec3(dir.z, 0, dir.x.negate()).normalize();
    const body = side.mul(p.x).add(dir.mul(p.z)).add(vec3(0, flap, 0)).mul(info.z).mul(on);
    const drift = vec3(sin(age.mul(1.3).add(info.y)), sin(age.mul(1.9).add(info.y.mul(2))).mul(0.6), sin(age.mul(1.1).add(info.y.mul(3)))).mul(1.4);
    mat.positionNode = place.xyz.add(move.xyz.mul(age)).add(drift).add(body);
    mat.colorNode = vec3(0.008, 0.009, 0.011).add(env.flashColor.mul(env.flash).mul(0.03));
    return mat;
  }

  private cloudMaterial(s: Surfaces): THREE.MeshBasicNodeMaterial {
    const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false }));
    const age = env.time.sub(this.cloudBorn);
    const p = varying(positionGeometry.xy);
    const grow = float(1).sub(exp(age.mul(-0.16)));
    const n1 = texture(s.noise, p.mul(0.55).add(vec2(age.mul(0.004), age.mul(-0.013)))).r;
    const n2 = texture(s.noise, p.mul(1.7).sub(vec2(0, age.mul(0.02)))).g;
    const rough = n1.mul(0.65).add(n2.mul(0.35)).sub(0.5);
    const top = mix(float(-0.72), float(0.5), grow);
    const r = mix(float(0.14), float(0.46), grow);
    const cap = length(p.sub(vec2(0, top)).mul(vec2(1, 1.55))).sub(r);
    const collar = length(p.sub(vec2(0, top.sub(r.mul(0.72)))).mul(vec2(1, 3))).sub(r.mul(0.66));
    const stem = max(abs(p.x).sub(mix(float(0.05), float(0.12), grow).mul(p.y.add(1).mul(-0.25).add(1.2))), p.y.sub(top));
    const skirt = length(p.sub(vec2(0, -1)).mul(vec2(1, 3.4))).sub(mix(float(0.2), float(0.85), grow));
    const shape = min(min(cap, collar), min(stem, skirt)).add(rough.mul(0.3));
    const body = smoothstep(0.05, -0.1, shape);
    const heat = exp(age.mul(-0.17));
    const core = smoothstep(0.05, -0.3, cap.add(rough.mul(0.5))).add(smoothstep(0, -0.1, stem).mul(0.35));
    const smoke = mix(vec3(0.02, 0.019, 0.021), vec3(0.09, 0.062, 0.05), n2.mul(smoothstep(-1, 0.8, p.y)));
    const glow = vec3(6, 2.1, 0.55).mul(core).mul(heat).mul(n1.mul(1.1).add(0.3)).add(vec3(0.5, 0.13, 0.03).mul(heat.sqrt()).mul(smoothstep(0.4, 0.9, n2)));
    const ball = smoothstep(0.34, 0, length(p.sub(vec2(0, top)))).mul(exp(age.mul(-1.1))).mul(24);
    mat.colorNode = smoke.add(glow).add(vec3(1, 0.86, 0.66).mul(ball));
    const life = saturate(age.mul(3)).mul(saturate(float(46).sub(age).div(14)));
    mat.opacityNode = saturate(body.mul(0.95).add(ball)).mul(life).mul(smoothstep(-1, -0.72, p.y));
    return mat;
  }

  // ---- starting things ----

  private write(s: ReturnType<typeof slots>, i: number, ...v: (readonly [number, number, number, number])[]): void {
    v.forEach((q, k) => {
      const a = s.a[k]!;
      a.setXYZW(i, q[0], q[1], q[2], q[3]);
      a.needsUpdate = true;
    });
  }

  glow(x: number, y: number, z: number, size: number, life: number, color: readonly [number, number, number], flat = 0.6): void {
    const i = this.next.glow++ % GLOWS;
    this.write(this.glows, i, [x, y, z, env.time.value], [...color, 0], [size, life, flat, 0]);
  }

  /** A rocket from one place to another. `sag` bends its path down. */
  rocket(from: THREE.Vector3, v: THREE.Vector3, sag: number, life: number): void {
    const i = this.next.streak++ % STREAKS;
    this.write(this.streaks, i, [from.x, from.y, from.z, env.time.value], [v.x, v.y, v.z, sag], [life, 0, 0, 0]);
  }

  /** Birds that burst out of a place and fly off. */
  flock(x: number, y: number, z: number, vx: number, vz: number, n: number): void {
    for (let k = 0; k < n; k++) {
      const i = this.next.bird++ % BIRDS;
      const r = (a: number): number => (Math.random() - 0.5) * a;
      this.write(this.birds, i, [x + r(6), y + r(3), z + r(6), env.time.value + Math.random() * 0.7], [vx + r(4), 1.6 + r(2.4), vz + r(4), 9 + Math.random() * 4], [16 + Math.random() * 8, Math.random() * 6, 0.75 + Math.random() * 0.5, 0]);
    }
  }

  strike(x: number, z: number, rng: Rng): void {
    const pos: number[] = [];
    const bright: number[] = [];
    const toEye = Math.atan2(env.camera.value.x - x, env.camera.value.z - z);
    const sx = Math.cos(toEye);
    const sz = -Math.sin(toEye);
    const branch = (px: number, py: number, w: number, lean: number, end: number, b: number): void => {
      let ox = px;
      let oy = py;
      while (oy > end) {
        const nx = ox + rng.range(-13, 13) + lean;
        const ny = oy - rng.range(9, 24);
        pos.push(x + sx * (ox - w), oy, z + sz * (ox - w), x + sx * (ox + w), oy, z + sz * (ox + w), x + sx * (nx + w), ny, z + sz * (nx + w));
        pos.push(x + sx * (ox - w), oy, z + sz * (ox - w), x + sx * (nx + w), ny, z + sz * (nx + w), x + sx * (nx - w), ny, z + sz * (nx - w));
        for (let i = 0; i < 6; i++) bright.push(b);
        if (b === 1 && rng.chance(0.24)) branch(nx, ny, w * 0.5, rng.range(-12, 12), ny - rng.range(40, 130), 0.4);
        ox = nx;
        oy = ny;
      }
    };
    branch(0, 330, 1.5, rng.range(-4, 4), 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('bright', new THREE.Float32BufferAttribute(bright, 1));
    this.bolt.geometry.dispose();
    this.bolt.geometry = g;
    this.bolt.visible = true;
    this.boltBorn.value = env.time.value;
  }

  showGiant(x: number, z: number, yaw: number, seconds: number): void {
    this.giant.position.set(x, -14, z);
    this.giant.scale.setScalar(0.78);
    this.giant.rotation.y = yaw;
    this.giantUntil = env.time.value + seconds;
  }

  mushroom(x: number, z: number): void {
    this.cloud.position.set(x, 152, z);
    this.cloud.scale.set(215, 170, 1);
    this.cloudBorn.value = env.time.value;
  }

  /** Shows everything for one frame while the page loads. */
  reveal(on: boolean): void {
    this.bolt.visible = this.giant.visible = this.cloud.visible = on;
  }

  update(): void {
    const t = env.time.value;
    this.bolt.visible = t - this.boltBorn.value < 0.5;
    this.giant.visible = t < this.giantUntil && env.flash.value > 0.05;
    this.cloud.visible = t - this.cloudBorn.value < 46;
    const e = env.camera.value;
    this.cloud.rotation.y = Math.atan2(e.x - this.cloud.position.x, e.z - this.cloud.position.z);
  }

  /** Clears everything, for a new match. */
  clear(): void {
    this.boltBorn.value = this.cloudBorn.value = -1e6;
    this.giantUntil = 0;
    for (const s of [this.glows, this.streaks, this.birds]) {
      for (let i = 0; i < s.a[0]!.count; i++) s.a[0]!.setW(i, -1e6);
      s.a[0]!.needsUpdate = true;
    }
  }
}

/** A hunched figure as tall as a tower, in the middle of a step. */
function giantShape(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const limb = (a: [number, number, number], b: [number, number, number], r0: number, r1: number): void => {
    const from = new THREE.Vector3(...a);
    const to = new THREE.Vector3(...b);
    const d = to.clone().sub(from);
    const g = new THREE.CylinderGeometry(r1, r0, d.length(), 12, 1);
    g.translate(0, d.length() / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate(from.x, from.y, from.z);
    parts.push(g.toNonIndexed());
    for (const [p, r] of [[from, r0], [to, r1]] as const) {
      const s = new THREE.IcosahedronGeometry(r, 3);
      s.translate(p.x, p.y, p.z);
      parts.push(s);
    }
  };
  const lump = (x: number, y: number, z: number, rx: number, ry: number, rz: number, lean = 0): void => {
    const g = new THREE.IcosahedronGeometry(1, 4);
    g.scale(rx, ry, rz);
    g.rotateX(lean);
    g.translate(x, y, z);
    parts.push(g);
  };
  // Legs, one ahead of the other.
  limb([15, 116, 0], [19, 62, 26], 18, 13);
  limb([19, 62, 26], [17, 2, 14], 13, 9);
  limb([-15, 116, 0], [-19, 64, -14], 18, 13);
  limb([-19, 64, -14], [-21, 8, -48], 13, 9);
  // A heavy trunk, bent forward, with the head hanging low between the shoulders.
  lump(0, 120, 0, 31, 21, 22);
  lump(0, 147, 5, 29, 30, 21, 0.15);
  lump(0, 180, 15, 40, 31, 25, 0.35);
  lump(0, 202, 21, 33, 14, 18, 0.5);
  limb([0, 203, 26], [0, 213, 42], 14, 11);
  lump(0, 219, 48, 12.5, 16.5, 14.5, 0.45);
  lump(0, 209, 54, 8.5, 9, 9, 0.3);
  // Arms that reach below the knees.
  for (const [s, ez, hz] of [[1, 2, 34], [-1, 34, 64]] as const) {
    lump(s * 41, 191, 17, 17, 16, 16);
    limb([s * 43, 188, 17], [s * 54, 132, ez], 13.5, 9.5);
    limb([s * 54, 132, ez], [s * 49, 72, hz], 10.5, 6.5);
    lump(s * 48, 63, hz + 3, 6.5, 12, 8, -0.2);
    for (let i = -1; i <= 2; i++) {
      limb([s * 48 + i * 2.8, 57, hz + 6], [s * 48 + i * 4.6, 41, hz + 13], 2.5, 1.9);
      limb([s * 48 + i * 4.6, 41, hz + 13], [s * 48 + i * 4.2, 28, hz + 8], 1.9, 0.9);
    }
  }
  const n = parts.reduce((k, g) => k + g.getAttribute('position').count, 0);
  const pos = new Float32Array(n * 3);
  let at = 0;
  for (const g of parts) {
    pos.set(g.getAttribute('position').array as Float32Array, at);
    at += g.getAttribute('position').count * 3;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return out;
}
