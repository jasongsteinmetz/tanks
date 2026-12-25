// Draws the loose pieces that Debris moves.

import * as THREE from 'three/webgpu';
import { attribute, exp, float, mix, positionGeometry, saturate, smoothstep, texture, varying, vec3 } from 'three/tsl';
import { type Debris, Form, ROCK } from '../debris.ts';
import { env } from './env.ts';
import { note } from '../rescue.ts';
import type { Surfaces } from './textures.ts';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';

/** Most pieces of one form that can be drawn. */
const ROOM = 720;

export class Loose {
  readonly group = new THREE.Group();
  private readonly meshes: THREE.InstancedMesh[];
  private readonly heat: THREE.InstancedBufferAttribute[] = [];
  private drawn = -1;
  private readonly m = new THREE.Matrix4();
  private readonly at = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly size = new THREE.Vector3();
  private readonly tint = new THREE.Color();
  private readonly out = { x: 0, y: 0, z: 0, q: [0, 0, 0, 1] as [number, number, number, number], size: 1 };

  constructor(s: Surfaces) {
    const mat = pieceMaterial(s);
    this.meshes = shapes().map((g) => {
      const heat = new THREE.InstancedBufferAttribute(new Float32Array(ROOM), 1);
      heat.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('heat', heat);
      this.heat.push(heat);
      const mesh = new THREE.InstancedMesh(g, mat, ROOM);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, this.tint.set(0));
      mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
      return mesh;
    });
  }

  /** Shows one far below the ground, so that the shaders are ready before the first shot. */
  reveal(on: boolean): void {
    this.drawn = -1;
    for (const mesh of this.meshes) {
      mesh.visible = on;
      mesh.count = on ? 1 : 0;
      if (on) mesh.setMatrixAt(0, this.m.makeTranslation(0, -300, 0));
    }
  }

  update(d: Debris | null): void {
    if (!d) {
      if (this.drawn !== -1) this.reveal(false);
      return;
    }
    if (d.version === this.drawn) return;
    this.drawn = d.version;
    const n = this.meshes.map(() => 0);
    d.pieces.forEach((p, i) => {
      const k = n[p.form]!;
      if (k >= ROOM) return;
      n[p.form] = k + 1;
      d.pose(i, this.out);
      const { x, y, z, q, size } = this.out;
      const mesh = this.meshes[p.form]!;
      mesh.setMatrixAt(k, this.m.compose(this.at.set(x, y, z), this.turn.set(q[0], q[1], q[2], q[3]), this.size.set(p.hx * size, p.hy * size, (p.form === Form.Wheel ? p.hx : p.hz) * size)));
      mesh.setColorAt(k, this.tint.set(p.color));
      this.heat[p.form]!.setX(k, p.hot * Math.exp(-p.age * 1.3));
    });
    this.meshes.forEach((mesh, f) => {
      if (!mesh.visible && n[f]) note(`loose pieces of form ${f} appear`);
      mesh.count = n[f]!;
      mesh.visible = n[f]! > 0;
      if (!mesh.visible) return;
      for (const a of [mesh.instanceMatrix, mesh.instanceColor!, this.heat[f]!]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n[f]! * a.itemSize);
        a.needsUpdate = true;
      }
    });
  }
}

function shapes(): THREE.BufferGeometry[] {
  const rock = new ConvexGeometry(ROCK.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const box = new THREE.BoxGeometry(2, 2, 2);
  // A tyre with a rim that lies a little deeper, turned about its height.
  const wheel = new THREE.LatheGeometry([[0, 0.8], [0.35, 0.8], [0.4, 0.6], [0.62, 0.6], [0.68, 0.95], [0.9, 1], [1, 0.7], [1, -0.7], [0.9, -1], [0.68, -0.95], [0.62, -0.6], [0.4, -0.6], [0.35, -0.8], [0, -0.8]].reverse().map(([x, y]) => new THREE.Vector2(x, y)), 14);
  // Torn metal: dented, with a corner missing.
  const sheet = new THREE.BoxGeometry(2, 2, 2, 4, 1, 4);
  const at = sheet.getAttribute('position');
  for (let i = 0; i < at.count; i++) {
    const x = at.getX(i);
    const z = at.getZ(i);
    const cut = Math.max(0, x + z - 1) * 0.55;
    at.setXYZ(i, x * (1 + 0.1 * Math.sin(z * 5)) - cut, at.getY(i) * 0.5 + 2.6 * Math.sin(x * 2.1 + 0.6) * Math.cos(z * 1.7) - 1.1 * Math.sin(z * 3.3 + x), z * (1 + 0.08 * Math.cos(x * 6)) - cut * 0.6);
  }
  return [rock, box, wheel, sheet];
}

function pieceMaterial(s: Surfaces): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ flatShading: true });
  const p = varying(positionGeometry);
  const n = texture(s.noise, p.xz.mul(0.23).add(p.y.mul(0.17)));
  const heat = varying(attribute<'float'>('heat', 'float'));
  // The colour of each piece is multiplied in by the renderer.
  mat.colorNode = vec3(mix(float(0.62), float(1.25), n.g)).mul(mix(float(1), float(0.72), env.wet));
  mat.roughnessNode = mix(float(0.9), float(0.5), env.wet);
  mat.emissiveNode = vec3(2.2, 0.5, 0.07).mul(saturate(heat).pow(1.6)).mul(smoothstep(0.35, 0.6, n.r).mul(exp(heat.mul(0.3))));
  return mat;
}
