// The ground of a map: tiles of terrain, a picture of what covers them, and rings of rain on
// puddles. Each map brings its own materials.

import * as THREE from 'three/webgpu';
import { float, floor, Fn, fract, length, sin, smoothstep, vec2, vec3 } from 'three/tsl';
import { HALF, type World } from '../../shared/world.ts';
import { env } from './env.ts';
import type { Growth } from './turf.ts';

/** Side of the ground of a map of the usual size, and of its picture in pixels. */
export const SIZE = HALF * 2 + 8;
export const MASK = 1200;
const CELL = 2;
const TILE = 74;

export type Vec2 = THREE.Node<'vec2'>;

/** Slope of the rings that raindrops leave on standing water. */
const ripples = Fn(([p, seed]: [Vec2, THREE.Node<'float'>]) => {
  const cell = floor(p);
  const rnd = fract(sin(vec3(cell.dot(vec2(127.1, 311.7)), cell.dot(vec2(269.5, 183.3)), cell.dot(vec2(419.2, 371.9))).add(seed)).mul(43758.5453));
  const t = fract(env.time.mul(1.35).add(rnd.z));
  const d = fract(p).sub(rnd.xy.mul(0.5).add(0.25));
  const r = length(d);
  const ring = sin(r.sub(t.mul(0.42)).mul(46)).mul(smoothstep(0.09, 0, r.sub(t.mul(0.42)).abs())).mul(float(1).sub(t));
  return d.div(r.add(0.001)).mul(ring);
});

export const rainRipples = (p: Vec2): Vec2 => ripples(p.mul(1.7), float(0)).add(ripples(p.mul(2.6).add(17.3), float(9))).add(ripples(p.mul(4.1).add(5.1), float(23)).mul(0.6)) as Vec2;

export abstract class Ground {
  private readonly pictures: THREE.DataTexture[] = [];
  readonly group = new THREE.Group();
  /** What the lightest graphics leave out. */
  protected readonly small: THREE.Object3D[] = [];
  protected world: World;
  /** Side of this ground, and of its picture in pixels. */
  protected readonly size: number;
  protected readonly pixels: number;
  /** All tiles in one mesh, which leaves out those outside the view by itself. */
  private soil!: THREE.BatchedMesh;
  private readonly tiles: { id: number; x: number; z: number; near: number; far: number }[] = [];
  private thinned = false;
  /** Four bytes for each pixel. The first three say how much is street, paving and rubble. */
  protected cover: Uint8Array;

  /** `size` is given for ground that goes on beyond the limit of the map. */
  constructor(world: World, size?: number) {
    this.world = world;
    this.size = size ?? world.half * 2 + 8;
    this.pixels = size ? 2048 : world.half > HALF ? 1600 : MASK;
    this.cover = new Uint8Array(this.pixels * this.pixels * 4);
  }

  /** Lays the tiles and decks. */
  protected lay(mat: THREE.Material): void {
    const { world } = this;
    const shapes: { x: number; z: number; g: THREE.BufferGeometry }[] = [];
    for (let z = -this.size / 2; z < this.size / 2 - 1; z += TILE) for (let x = -this.size / 2; x < this.size / 2 - 1; x += TILE) shapes.push({ x, z, g: this.tile(x, z) });
    const sum = (n: (g: THREE.BufferGeometry) => number): number => shapes.reduce((a, s) => a + n(s.g), 0);
    // Room for the coarse shape of every tile too.
    this.soil = new THREE.BatchedMesh(shapes.length, sum((g) => g.getAttribute('position').count) + shapes.length * 17 ** 2, sum((g) => g.index!.count) + shapes.length * 16 ** 2 * 6, mat);
    this.soil.receiveShadow = true;
    // The mesh asks for each tile, so it is never left out as a whole.
    this.soil.frustumCulled = false;
    // Its surface takes the longest to draw, so whatever stands in front of it goes first.
    this.soil.renderOrder = 0.5;
    this.group.add(this.soil);
    for (const { x, z, g } of shapes) {
      const near = this.soil.addGeometry(g);
      this.tiles.push({ id: this.soil.addInstance(near), x, z, near, far: -1 });
    }
    for (const d of world.decks) {
      const g = new THREE.PlaneGeometry(d.x1 - d.x0, d.z1 - d.z0, 1, 8);
      g.rotateX(-Math.PI / 2);
      g.translate((d.x0 + d.x1) / 2, 0, (d.z0 + d.z1) / 2);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) p.setY(i, d.ya + ((d.yb - d.ya) * (p.getZ(i) - d.z0)) / (d.z1 - d.z0));
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  /** For the lightest graphics: a coarser ground far away. `k` tells how much closer a sight brings everything. */
  thin(x: number, z: number, k: number): void {
    this.thinned = true;
    for (const t of this.tiles) {
      const coarse = Math.hypot(t.x + TILE / 2 - x, t.z + TILE / 2 - z) * k > 150;
      if (coarse && t.far < 0) t.far = this.soil.addGeometry(this.tile(t.x, t.z, 16, 3));
      this.soil.setGeometryIdAt(t.id, coarse ? t.far : t.near);
    }
    for (const e of this.small) e.visible = false;
  }

  /** Everything again as it is meant to be. */
  whole(): void {
    if (!this.thinned) return;
    this.thinned = false;
    for (const t of this.tiles) this.soil.setGeometryIdAt(t.id, t.near);
    for (const e of this.small) e.visible = true;
  }

  /** `more` makes it overlap its neighbours, which hides the gaps between fine and coarse ones. */
  private tile(x0: number, z0: number, n = TILE / this.cell(x0 + TILE / 2, z0 + TILE / 2), more = 0): THREE.BufferGeometry {
    const g = new THREE.PlaneGeometry(TILE + more, TILE + more, n, n);
    g.rotateX(-Math.PI / 2);
    g.translate(x0 + TILE / 2, 0, z0 + TILE / 2);
    this.shape(g);
    return g;
  }

  /** Metres between two points of the ground around here. A divisor of 74. */
  protected cell(_x: number, _z: number): number {
    return CELL;
  }

  /** Height of the ground as it is drawn. */
  protected level(x: number, z: number): number {
    return this.world.terrain(x, z);
  }

  private shape(g: THREE.BufferGeometry): void {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
    const h = (x: number, z: number): number => this.level(x, z);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const z = p.getZ(i);
      p.setY(i, h(x, z));
      // Take the slope from the terrain itself, so that tiles meet without a seam.
      const dx = h(x - 0.8, z) - h(x + 0.8, z);
      const dz = h(x, z - 0.8) - h(x, z + 0.8);
      const len = Math.hypot(dx, 1.6, dz);
      nrm.setXYZ(i, dx / len, 1.6 / len, dz / len);
    }
    p.needsUpdate = true;
    nrm.needsUpdate = true;
    g.computeBoundingSphere();
    g.computeBoundingBox();
  }

  renew(world: World): void {
    this.world = world;
  }

  /** Rebuilds the ground around a building that has fallen. */
  refresh(x: number, z: number, r: number): void {
    for (const t of this.tiles) {
      if (x + r < t.x || x - r > t.x + TILE || z + r < t.z || z - r > t.z + TILE) continue;
      this.soil.setGeometryAt(t.near, this.tile(t.x, t.z));
      if (t.far >= 0) this.soil.setGeometryAt(t.far, this.tile(t.x, t.z, 16, 3));
    }
  }

  protected at(x: number, z: number, channel: number): number {
    const n = this.pixels;
    const i = Math.round((x + this.size / 2) * (n / this.size));
    const j = Math.round((z + this.size / 2) * (n / this.size));
    return i < 0 || j < 0 || i >= n || j >= n ? 0 : this.cover[(j * n + i) * 4 + channel]! / 255;
  }

  /** 1 on streets, where tracks throw up water, down to 0 on dry rubble. */
  wetness(x: number, z: number): number {
    return Math.max(this.at(x, z, 0), this.at(x, z, 1) * 0.8);
  }

  /** 1 in mud, 0 on hard ground. */
  softness(x: number, z: number): number {
    return 1 - Math.min(1, this.at(x, z, 0) + this.at(x, z, 1) * 1.3 + this.at(x, z, 2) * 0.6);
  }

  /** 1 on loose rubble. */
  rubble(x: number, z: number): number {
    return this.at(x, z, 2);
  }

  /** Grass that grows here on high graphics, if any does. */
  grows(_x: number, _z: number): Growth | null {
    return null;
  }

  /** 1 where the grass is mown now and then, 0 on wild meadows, and nothing where no grass grows. */
  get lawn(): number | null {
    return null;
  }

  protected picture(data: Uint8Array): THREE.DataTexture {
    const t = new THREE.DataTexture(data, this.pixels, this.pixels, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    this.pictures.push(t);
    return t;
  }

  dispose(): void {
    for (const t of this.pictures) t.dispose();
    this.soil.dispose();
  }
}

/** Cheap smooth waves made of a few crossed sines. */
export const triSample = Fn(([p]: [Vec2]) => {
  const a = sin(p.x.mul(6.1).add(sin(p.y.mul(3.7)).mul(1.3)));
  const b = sin(p.y.mul(7.3).add(sin(p.x.mul(4.9)).mul(1.1)));
  const c = sin(p.x.add(p.y).mul(9.7));
  return a.add(b).add(c.mul(0.5)).mul(0.2);
});
