// Thick grass around the camera, for high graphics. It is planted in squares as the camera comes
// near, and dug up again behind it, so a whole map of it costs no more than what is close by.

import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cameraViewMatrix, cos, float, length, mix, positionLocal, sin, smoothstep, texture, varying, vec2, vec3, vec4 } from 'three/tsl';
import { hashInt, noise2, Rng } from '../../shared/math.ts';
import type { World } from '../../shared/world.ts';
import { snowed } from './cover.ts';
import { env } from './env.ts';

import type { Surfaces } from './textures.ts';

type Float = THREE.Node<'float'>;
type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;

/** Side of a square in metres. */
const SQUARE = 8;

/** What grows at a place: how tall in metres, and 1 for dry straw. */
export type Growth = readonly [tall: number, dry: number];

/** Colour of meadows, for the ground and for the blades that stand on it. `level` is for use where the picture has no neighbours to compare with. */
export function meadowColour(s: Surfaces, at: Vec2, lawn: number, level = false): Vec3 {
  const look = (scale: number): THREE.Node<'vec4'> => (level ? texture(s.noise, at.mul(scale), float(1) as never) : texture(s.noise, at.mul(scale))) as unknown as THREE.Node<'vec4'>;
  const [broad, mid, fine] = [look(1 / 46), look(1 / 11), look(0.43)];
  const green = smoothstep(0.3, 0.62, mid.r.add(fine.g.mul(0.35)).sub(0.12));
  const old = mix(vec3(0.074, 0.066, 0.03), vec3(0.082, 0.078, 0.036), lawn);
  const fresh = mix(mix(vec3(0.044, 0.062, 0.018), vec3(0.06, 0.074, 0.024), broad.g), vec3(0.052, 0.08, 0.024), lawn);
  return mix(old, fresh, green).mul(fine.g.mul(0.3).add(0.82)) as Vec3;
}

/** A clump of blades. `parts` is how many pieces each blade bends in. */
function clump(blades: number, parts: number, wide: number, seed: number): THREE.BufferGeometry {
  const r = new Rng(seed);
  const pos: number[] = [];
  const side: number[] = [];
  const face: number[] = [];
  const index: number[] = [];
  for (let b = 0; b < blades; b++) {
    const [a, d] = [r.range(0, 6.283), Math.sqrt(r.next()) * 0.27];
    const [x, z] = [Math.sin(a) * d, Math.cos(a) * d];
    const way = r.range(0, 6.283);
    const [sx, sz] = [Math.sin(way), Math.cos(way)];
    const lean = r.range(0.12, 0.62);
    const tall = r.range(0.55, 1);
    const w = wide * r.range(0.7, 1.15);
    const first = pos.length / 3;
    for (let k = 0; k <= parts; k++) {
      const t = k / parts;
      // Blades lean over more towards the tip.
      const out = lean * t * t * tall;
      const half = (w * (1 - t ** 1.6)) / 2;
      for (const e of k < parts ? [-1, 1] : [0]) {
        pos.push(x + sx * out, t * tall * (1 - lean * 0.22 * t), z + sz * out);
        side.push(e * sz * half, -e * sx * half);
        face.push(sx, 1, sz);
      }
      if (k === parts) index.push(first + k * 2 - 2, first + k * 2 - 1, first + k * 2);
      else if (k) index.push(first + k * 2 - 2, first + k * 2 - 1, first + k * 2, first + k * 2, first + k * 2 - 1, first + k * 2 + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(face, 3));
  g.setAttribute('breadth', new THREE.Float32BufferAttribute(side, 2));
  g.setIndex(index);
  return g;
}

interface Square {
  key: string;
  x: number;
  z: number;
  /** Close by, and further away with fewer blades. Nothing grows where there are none. */
  meshes: [THREE.Mesh, THREE.Mesh] | null;
}

export class Turf {
  readonly group = new THREE.Group();
  world: World;
  private readonly grows: (x: number, z: number) => Growth | null;
  private readonly mat: THREE.MeshStandardNodeMaterial;
  private readonly shapes = [clump(9, 3, 0.017, 71), clump(6, 1, 0.034, 72)] as const;
  private readonly squares = new Map<string, Square>();
  private reach = 0;
  private x = 1e9;
  private z = 1e9;

  /** `lawn` is 1 where somebody looks after the grass. */
  constructor(world: World, s: Surfaces, lawn: number, reach: number, grows: (x: number, z: number) => Growth | null) {
    this.world = world;
    this.grows = grows;
    this.reach = reach;
    this.mat = this.material(s, lawn, reach);
  }

  private material(s: Surfaces, lawn: number, reach: number): THREE.MeshStandardNodeMaterial {
    const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
    /** Place and height, then turn, dryness and two chances. */
    const root = attribute<'vec4'>('root', 'vec4');
    const look = attribute<'vec4'>('habit', 'vec4');
    const breadth = attribute<'vec2'>('breadth', 'vec2');
    const [c, q] = [cos(look.x), sin(look.x)];
    const turned = (v: Vec2): Vec2 => vec2(v.x.mul(c).add(v.y.mul(q)), v.y.mul(c).sub(v.x.mul(q))) as Vec2;
    const away = length(root.xyz.sub(cameraPosition));
    // Every clump has its own distance at which it sinks into the ground.
    const share = smoothstep(reach, reach * 0.72, away.add(look.z.mul(reach * 0.28)));
    const tall = root.w.mul(share);
    const t = positionLocal.y;
    const high = t.mul(tall);
    const gust = sin(env.time.mul(1.7).add(root.x.mul(0.21)).add(root.z.mul(0.17))).mul(0.5).add(0.6).mul(env.gust.mul(0.5).add(0.25));
    const quick = sin(env.time.mul(6).add(root.x.mul(2.1)).add(root.z.mul(3.3)).add(look.w.mul(6))).mul(0.12);
    const bend = t.mul(t).mul(tall).mul(gust.add(quick)).mul(0.13);
    // Tracks press it flat.
    const pressed = smoothstep(2.6, 1.6, length(root.xz.sub(env.tank.xz)));
    // Blades are never thinner than a pixel, which would make them glitter.
    const out = turned(positionLocal.xz as Vec2).mul(mix(float(1), tall.mul(2.2).add(0.35), 0.6)).add(turned(breadth as Vec2).mul(away.mul(0.055).add(0.85)));
    mat.positionNode = vec3(
      root.x.add(out.x).add(env.wind.x.mul(bend)),
      root.y.add(high.mul(float(1).sub(pressed.mul(0.88)))),
      root.z.add(out.y).add(env.wind.y.mul(bend)),
    );
    const ground = meadowColour(s, root.xz as Vec2, lawn, true);
    const straw = mix(vec3(0.2, 0.158, 0.076), vec3(0.27, 0.215, 0.11), look.w);
    const dry = look.y;
    const tint = mix(ground.mul(mix(vec3(0.82, 0.9, 0.8), vec3(1.3, 1.22, 1.05), look.w)), straw, dry);
    // Little light gets down between the blades.
    const shade = mix(float(0.42), float(1.38), t.pow(0.8));
    // Beyond some distance the blades turn into the ground they stand on.
    mat.colorNode = varying(tint.mul(shade)) as Vec3;
    mat.roughnessNode = float(0.72);
    const lean = turned(attribute<'vec3'>('normal', 'vec3').xz as Vec2);
    const up = varying(vec3(lean.x.mul(0.42), 1, lean.y.mul(0.42)));
    mat.normalNode = cameraViewMatrix.mul(vec4(up.normalize(), 0)).xyz.normalize();
    snowed(mat, varying(t) as Float, varying(look.w) as Float, 0.6);
    return mat;
  }

  private plant(i: number, j: number): Square['meshes'] {
    const { world, grows } = this;
    const [x0, z0] = [i * SQUARE, j * SQUARE];
    const near = world.buildings.filter((b) => Math.hypot(b.x - x0 - SQUARE / 2, b.z - z0 - SQUARE / 2) < Math.hypot(b.hx, b.hz) + SQUARE);
    const r = new Rng(hashInt(i, j, 977));
    const across = Math.round(SQUARE / 0.36);
    const root: number[] = [];
    const trait: number[] = [];
    for (let a = 0; a < across; a++) for (let b = 0; b < across; b++) {
      const x = x0 + ((a + r.next()) / across) * SQUARE;
      const z = z0 + ((b + r.next()) / across) * SQUARE;
      const [turn, chance, tone] = [r.next(), r.next(), r.next()];
      if (Math.abs(x) > world.half || Math.abs(z) > world.half) continue;
      const g = grows(x, z);
      if (!g) continue;
      if (near.some((o) => Math.abs((x - o.x) * o.cos - (z - o.z) * o.sin) < o.hx + 0.1 && Math.abs((x - o.x) * o.sin + (z - o.z) * o.cos) < o.hz + 0.1)) continue;
      // Taller and shorter patches.
      const tall = g[0] * (0.55 + 0.9 * noise2(x / 3.1, z / 3.1, 81)) * (0.8 + 0.4 * tone);
      root.push(x, world.terrain(x, z) - 0.015, z, tall);
      trait.push(turn * 6.283, g[1], chance, tone);
    }
    const n = root.length / 4;
    if (!n) return null;
    const [roots, traits] = [new THREE.InstancedBufferAttribute(new Float32Array(root), 4), new THREE.InstancedBufferAttribute(new Float32Array(trait), 4)];
    const middle = new THREE.Sphere(new THREE.Vector3(x0 + SQUARE / 2, root[1]!, z0 + SQUARE / 2), SQUARE * 0.75 + 1.5);
    const mesh = (shape: THREE.BufferGeometry): THREE.Mesh => {
      const g = new THREE.InstancedBufferGeometry();
      for (const name of ['position', 'normal', 'breadth']) g.setAttribute(name, shape.getAttribute(name));
      g.setIndex(shape.index);
      g.setAttribute('root', roots);
      g.setAttribute('habit', traits);
      g.instanceCount = n;
      g.boundingSphere = middle;
      const mesh = new THREE.Mesh(g, this.mat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
      return mesh;
    };
    return [mesh(this.shapes[0]), mesh(this.shapes[1])];
  }

  private dig(s: Square): void {
    this.squares.delete(s.key);
    for (const m of s.meshes ?? []) {
      m.removeFromParent();
      m.dispatchEvent({ type: 'dispose' } as never);
      m.geometry.dispose();
    }
  }

  /** Lets everything within `r` grow again, after the ground has changed. */
  renew(x: number, z: number, r: number): void {
    for (const s of [...this.squares.values()]) if (Math.hypot(s.x - x, s.z - z) < r + SQUARE) this.dig(s);
    this.x = 1e9;
  }

  update(camera: THREE.Camera): void {
    const { x, z } = camera.position;
    const { reach, squares } = this;
    for (const s of squares.values()) {
      if (!s.meshes) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      s.meshes[0].visible = d < 17;
      s.meshes[1].visible = !s.meshes[0].visible && d < reach + SQUARE * 0.6;
    }
    const far = Math.hypot(x - this.x, z - this.z);
    if (far < 1) return;
    const missing: [number, number, number][] = [];
    const n = Math.ceil(reach / SQUARE) + 1;
    const [ci, cj] = [Math.floor(x / SQUARE), Math.floor(z / SQUARE)];
    for (let i = ci - n; i <= ci + n; i++) for (let j = cj - n; j <= cj + n; j++) {
      const d = Math.hypot((i + 0.5) * SQUARE - x, (j + 0.5) * SQUARE - z);
      if (d < reach + SQUARE * 0.6 && !squares.has(`${i},${j}`)) missing.push([d, i, j]);
    }
    // A few squares at a time while driving, and all of them after a jump.
    const some = far > 30 ? missing.length : 3;
    missing.sort((a, b) => a[0] - b[0]);
    for (const [, i, j] of missing.slice(0, some)) {
      const key = `${i},${j}`;
      const s: Square = { key, x: (i + 0.5) * SQUARE, z: (j + 0.5) * SQUARE, meshes: this.plant(i, j) };
      if (s.meshes) s.meshes[0].visible = !(s.meshes[1].visible = Math.hypot(s.x - x, s.z - z) >= 17);
      squares.set(key, s);
    }
    if (missing.length <= some) [this.x, this.z] = [x, z];
    for (const s of [...squares.values()]) if (Math.hypot(s.x - x, s.z - z) > reach + SQUARE * 2.5) this.dig(s);
  }

  dispose(): void {
    for (const s of [...this.squares.values()]) this.dig(s);
    this.group.removeFromParent();
    for (const g of this.shapes) g.dispose();
    this.mat.dispose();
  }
}
