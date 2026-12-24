// Scorch marks, shell holes and tracks in the mud, plus loose chunks thrown by blasts.

import * as THREE from 'three/webgpu';
import {
  abs, attribute, cos, cross, exp, float, Fn, fract, length, max, min, mix, normalLocal, positionGeometry, positionWorld, saturate, select, sin, smoothstep, sqrt, step, texture, varying, vec3,
} from 'three/tsl';
import { env } from './env.ts';
import { overlay } from './overlay.ts';
import type { Surfaces } from './textures.ts';

export const Mark = { Scorch: 0, Hole: 1, Track: 2 } as const;
export type Mark = (typeof Mark)[keyof typeof Mark];

/** Ring of instances. The oldest one is replaced when all are in use. */
class Ring {
  readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly attrs: THREE.InstancedBufferAttribute[];
  private readonly size: number;
  private next = 0;

  constructor(size: number, shape: THREE.BufferGeometry, names: string[]) {
    this.size = size;
    this.geometry.index = shape.index;
    this.geometry.setAttribute('position', shape.getAttribute('position'));
    this.geometry.setAttribute('normal', shape.getAttribute('normal'));
    this.attrs = names.map((n, k) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(size * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      if (k === 0) for (let i = 0; i < size; i++) a.setXYZW(i, 0, -500, 0, -1e6);
      this.geometry.setAttribute(n, a);
      return a;
    });
    this.geometry.instanceCount = size;
  }

  put(...values: (readonly [number, number, number, number])[]): void {
    const i = this.next;
    this.next = (i + 1) % this.size;
    values.forEach((v, k) => {
      const a = this.attrs[k]!;
      a.setXYZW(i, v[0], v[1], v[2], v[3]);
      a.addUpdateRange(i * 4, 4);
      a.needsUpdate = true;
    });
  }

  /** Forgets the ranges that were already sent. */
  sent(): void {
    for (const a of this.attrs) a.clearUpdateRanges();
  }
}

export class Marks {
  readonly group = new THREE.Group();
  private readonly spots: Ring;
  private readonly tracks: Ring;
  private readonly chunks: Ring;

  constructor(s: Surfaces) {
    const quad = new THREE.PlaneGeometry(2, 2);
    this.spots = new Ring(260, quad, ['place', 'face', 'info']);
    this.tracks = new Ring(1400, quad, ['place', 'face', 'info']);
    const rock = new THREE.IcosahedronGeometry(0.5, 0);
    this.chunks = new Ring(500, rock, ['place', 'motion', 'info']);
    for (const r of [this.tracks, this.spots]) {
      const mesh = new THREE.Mesh(r.geometry, markMaterial(s));
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.renderOrder = 2;
      this.group.add(mesh);
    }
    const loose = new THREE.Mesh(this.chunks.geometry, chunkMaterial());
    loose.frustumCulled = false;
    loose.castShadow = true;
    this.group.add(loose);
  }

  spot(kind: Mark, x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number, heat = 1): void {
    this.spots.put([x + nx * 0.03, y + ny * 0.03, z + nz * 0.03, env.time.value], [nx, ny, nz, Math.random() * 6.28], [size, size, kind, heat]);
  }

  /** One stretch of a track mark. */
  track(x: number, y: number, z: number, nx: number, ny: number, nz: number, yaw: number, width: number, length: number, depth: number): void {
    this.tracks.put([x, y + 0.018, z, env.time.value], [nx, ny, nz, yaw], [width, length, Mark.Track, depth]);
  }

  chunk(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, ground: number, hot: number): void {
    this.chunks.put([x, y, z, env.time.value], [vx, vy, vz, 9 + Math.random() * 8], [size, Math.random(), ground, hot]);
  }

  /** Call after each frame. */
  sent(): void {
    this.spots.sent();
    this.tracks.sent();
    this.chunks.sent();
  }
}

function markMaterial(s: Surfaces): THREE.MeshStandardNodeMaterial {
  const mat = overlay(new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const place = attribute<'vec4'>('place', 'vec4');
  const face = attribute<'vec4'>('face', 'vec4');
  const info = attribute<'vec4'>('info', 'vec4');
  mat.positionNode = Fn(() => {
    const n = face.xyz;
    const a = select(abs(n.y).greaterThan(0.7), vec3(sin(face.w), 0, cos(face.w)), vec3(0, 1, 0));
    const side = cross(a, n).normalize();
    const along = cross(n, side);
    normalLocal.assign(n);
    return place.xyz.add(side.mul(positionGeometry.x.mul(info.x))).add(along.mul(positionGeometry.y.mul(info.y)));
  })();
  const p = varying(positionGeometry.xy);
  const kind = varying(info.z);
  const amount = varying(info.w);
  const age = varying(env.time.sub(place.w));
  const turn = varying(face.w);
  const r = length(p);
  const rough = texture(s.noise, p.mul(0.19).add(turn)).g;
  const scorch = smoothstep(1, 0.15, r.add(rough.sub(0.5).mul(0.7)));
  const hole = smoothstep(0.42, 0.3, r.add(rough.sub(0.5).mul(0.25)));
  const rim = smoothstep(0.8, 0.45, r.add(rough.sub(0.5).mul(0.5))).mul(float(1).sub(hole));
  const isHole = step(kind.sub(1).abs(), 0.5);
  const isTrack = step(1.5, kind);
  const pads = smoothstep(0.2, 0.32, fract(positionWorld.x.mul(sin(turn)).add(positionWorld.z.mul(cos(turn))).mul(6)).sub(0.5).abs());
  const lanes = smoothstep(1, 0.86, abs(p.x));
  const tread = lanes.mul(pads.mul(0.6).add(0.4)).mul(rough.mul(0.5).add(0.6));
  const fade = saturate(float(1).sub(age.sub(70).div(30)));
  mat.colorNode = mix(mix(vec3(0.006), vec3(0.16, 0.15, 0.135), isHole.mul(rim)), mix(vec3(0.013, 0.011, 0.009), vec3(0.24, 0.175, 0.105), env.sand), isTrack);
  mat.opacityNode = mix(mix(scorch.mul(0.86), max(hole, rim.mul(0.75)), isHole), tread.mul(amount), isTrack).mul(fade);
  mat.roughnessNode = mix(float(0.95), float(0.28), isTrack.mul(float(1).sub(env.day)));
  const hot = exp(age.mul(-0.7)).mul(float(1).sub(isTrack)).mul(amount);
  mat.emissiveNode = vec3(2.4, 0.5, 0.06).mul(hot).mul(mix(smoothstep(0.45, 0, r.add(rough.sub(0.5).mul(0.6))), hole, isHole));
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -3;
  mat.polygonOffsetUnits = -3;
  return mat;
}

function chunkMaterial(): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ flatShading: true });
  const place = attribute<'vec4'>('place', 'vec4');
  const move = attribute<'vec4'>('motion', 'vec4');
  const info = attribute<'vec4'>('info', 'vec4');
  const age = max(env.time.sub(place.w), 0);
  mat.positionNode = Fn(() => {
    const drop = max(place.y.sub(info.z), 0.02);
    const land = move.y.add(sqrt(max(move.y.mul(move.y).add(drop.mul(19.6)), 0.01))).div(9.8);
    const air = min(age, land);
    const slide = float(1).sub(exp(max(age.sub(land), 0).mul(-6))).mul(0.12);
    const turn = air.mul(info.y.mul(14).add(4)).add(slide.mul(8));
    const c = cos(turn);
    const q = sin(turn);
    const spin = (v: THREE.Node<'vec3'>): THREE.Node<'vec3'> => {
      const a = vec3(v.x.mul(c).sub(v.y.mul(q)), v.x.mul(q).add(v.y.mul(c)), v.z);
      return vec3(a.x.mul(c).add(a.z.mul(q)), a.y, a.z.mul(c).sub(a.x.mul(q)));
    };
    // Sinks away at the end of its life.
    const left = saturate(move.w.sub(age).mul(0.8)).mul(step(age, move.w));
    const odd = vec3(1, info.y.mul(0.6).add(0.4), fract(info.y.mul(7)).mul(0.6).add(0.5));
    normalLocal.assign(spin(normalLocal));
    const at = vec3(place.x.add(move.x.mul(air.add(slide))), place.y.add(move.y.mul(air)).sub(air.mul(air).mul(4.9)), place.z.add(move.z.mul(air.add(slide))));
    return at.add(spin(positionGeometry.mul(odd).mul(info.x).mul(left)));
  })();
  const hot = varying(info.w.mul(exp(age.mul(-1.1))));
  mat.colorNode = mix(mix(vec3(0.09, 0.085, 0.076), vec3(0.36, 0.28, 0.185), env.sand), vec3(0.03), varying(step(0.6, fract(info.y.mul(13)))));
  mat.roughnessNode = float(0.8);
  mat.emissiveNode = vec3(2.2, 0.55, 0.08).mul(hot);
  return mat;
}
