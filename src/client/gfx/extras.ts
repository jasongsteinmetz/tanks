// Headlight beams in the wet air, supply crates and their markers.

import * as THREE from 'three/webgpu';
import {
  abs, float, fract, length, normalView, positionLocal, positionView, positionWorld, pow, saturate, sin, smoothstep, texture, uniform, varying, vec2, vec3,
} from 'three/tsl';
import { env } from './env.ts';
import { ModelBuilder } from './geo.ts';
import { overlay } from './overlay.ts';
import type { Surfaces } from './textures.ts';

const own = (key: string): THREE.Node<'float'> => uniform(0).onObjectUpdate(({ object }) => (object!.userData[key] as number | undefined) ?? 0) as unknown as THREE.Node<'float'>;

/** Makes the visible part of a headlight beam, which points along +z. */
export class Beams {
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicNodeMaterial;

  constructor(s: Surfaces) {
    const g = new THREE.CylinderGeometry(1, 0.05, 1, 28, 6, true);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, 0.5);
    this.geometry = g;
    const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }));
    const along = varying(positionLocal.z);
    const toEye = positionView.negate().normalize();
    const world = varying(positionWorld);
    const mist = texture(s.noise, vec2(world.x.add(world.z).mul(0.06).add(env.time.mul(0.05)), world.y.mul(0.09).sub(env.time.mul(0.12)))).r;
    const streaks = texture(s.noise, vec2(world.x.sub(world.z).mul(0.21), world.y.mul(0.05).add(env.time.mul(0.9)))).g;
    const face = abs(normalView.dot(toEye));
    const dist = length(positionView);
    const warm = own('warm');
    mat.colorNode = vec3(1, 0.88, 0.7).mul(float(1).sub(warm)).add(vec3(1, 0.5, 0.2).mul(warm))
      .mul(pow(face, 2.4)).mul(pow(saturate(float(1).sub(along)), 1.8))
      .mul(mist.mul(0.7).add(0.3)).mul(streaks.mul(0.4).add(0.7))
      .mul(own('power')).mul(0.2).mul(float(1).sub(env.day))
      .mul(dist.mul(env.fogDensity).mul(-0.8).exp()).mul(smoothstep(1, 5, dist));
    this.material = mat;
  }

  make(length: number, radius: number, warm: number): THREE.Mesh {
    const m = new THREE.Mesh(this.geometry, this.material);
    m.scale.set(radius, radius, length);
    m.renderOrder = 19;
    m.userData.warm = warm;
    m.userData.power = 1;
    m.matrixAutoUpdate = true;
    return m;
  }
}

/** Crates with ammunition or spare parts, and the light that shows where they are. */
export class Supply {
  readonly group = new THREE.Group();
  readonly type: 0 | 1;
  private readonly marker: THREE.Mesh;
  private readonly crates: THREE.Mesh;
  private grow = 1;
  ready = true;

  constructor(type: 0 | 1, crates: THREE.BufferGeometry, crateMat: THREE.Material, column: THREE.Material, columnShape: THREE.BufferGeometry) {
    this.type = type;
    this.crates = new THREE.Mesh(crates, crateMat);
    this.crates.castShadow = true;
    this.crates.receiveShadow = true;
    this.marker = new THREE.Mesh(columnShape, column);
    this.marker.renderOrder = 18;
    this.group.add(this.crates, this.marker);
  }

  update(dt: number): void {
    this.grow = saturateJs(this.grow + (this.ready ? dt : -dt) * 1.6);
    this.crates.scale.setScalar(Math.max(0.001, this.grow));
    this.crates.visible = this.grow > 0.01;
    this.marker.visible = this.grow > 0.01;
    this.marker.scale.set(1, this.grow, 1);
  }
}

const saturateJs = (v: number): number => Math.min(1, Math.max(0, v));

export function supplyShapes(): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const make = (repair: boolean): THREE.BufferGeometry => {
    const m = new ModelBuilder();
    const wood = { color: 0x5b4a30, rough: 0.9, metal: 0 };
    const steel = { color: 0x4a4f52, rough: 0.45, metal: 0.8 };
    const band = { color: repair ? 0x2fd08a : 0xffb030, rough: 0.4, metal: 0, glow: 1.5 };
    // Pallet.
    for (const z of [-0.8, 0, 0.8]) m.box([0, 0.08, z], [2.3, 0.12, 0.16], wood);
    for (let i = 0; i < 6; i++) m.box([-0.95 + i * 0.38, 0.17, 0], [0.3, 0.05, 1.9], wood);
    if (repair) {
      m.box([-0.45, 0.62, 0], [1.1, 0.85, 1.4], { color: 0x3b4a44, rough: 0.55, metal: 0.5 });
      m.box([-0.45, 0.85, 0], [1.14, 0.07, 1.44], band);
      m.box([-0.45, 1.07, 0], [0.6, 0.05, 0.2], band);
      m.box([-0.45, 1.075, 0], [0.2, 0.05, 0.6], band);
      for (const z of [-0.45, 0.05, 0.5]) m.cyl([0.62, 0.55, z], 0.2, 0.2, 0.7, 'y', steel, 14);
      m.cyl([0.62, 0.95, -0.45], 0.08, 0.12, 0.12, 'y', band, 12);
    } else {
      const crate = { color: 0x47502f, rough: 0.75, metal: 0.1 };
      for (const [x, y, z] of [[-0.55, 0.44, -0.4], [-0.55, 0.44, 0.45], [0.5, 0.44, 0], [-0.4, 0.95, 0]] as const) {
        m.box([x, y, z], [0.92, 0.46, 0.74], crate);
        m.box([x, y + 0.02, z], [0.95, 0.06, 0.77], band);
        for (const s of [-1, 1]) m.box([x + s * 0.47, y + 0.08, z], [0.03, 0.05, 0.3], steel);
      }
      for (let i = 0; i < 4; i++) {
        m.cyl([0.35 + i * 0.17, 0.86, 0.1], 0.065, 0.065, 0.42, 'y', { color: 0xa88a3c, rough: 0.35, metal: 0.9 }, 12);
        m.cyl([0.35 + i * 0.17, 1.13, 0.1], 0.012, 0.062, 0.18, 'y', steel, 12);
      }
    }
    return m.build();
  };
  return [make(false), make(true)];
}

/** Soft column of light above a crate. */
export function markerMaterial(color: number): THREE.MeshBasicNodeMaterial {
  const c = new THREE.Color(color);
  const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }));
  const up = varying(positionLocal.y);
  const rings = smoothstep(0.86, 1, fract(up.mul(2.2).sub(env.time.mul(0.45))));
  mat.colorNode = vec3(c.r, c.g, c.b).mul(pow(saturate(float(1).sub(up.div(7))), 2)).mul(rings.mul(0.35).add(0.1)).mul(sin(env.time.mul(2)).mul(0.12).add(0.9)).mul(length(positionView).mul(env.fogDensity).negate().exp());
  return mat;
}

/** A curtain of color around a place to reach, which stands out in bright sunlight too. */
export function beacon(color: number, radius: number, height: number): THREE.Mesh {
  const c = new THREE.Color(color);
  const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  const up = varying(positionLocal.y).div(height);
  const rings = smoothstep(0.8, 1, fract(up.mul(3).sub(env.time.mul(0.3))));
  mat.colorNode = vec3(c.r, c.g, c.b);
  mat.opacityNode = pow(saturate(float(1).sub(up)), 1.4).mul(rings.mul(0.3).add(0.55));
  return new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, height, 64, 1, true).translate(0, height / 2, 0), mat);
}

export function markerShape(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1.7, 1.7, 7, 28, 1, true);
  g.translate(0, 3.5, 0);
  return g;
}
