// Streets, pavements, mud, puddles and the river.

import * as THREE from 'three/webgpu';
import {
  cameraPosition, cameraViewMatrix, clamp as tslClamp, float, floor, Fn, fract, length, mix, normalWorldGeometry, positionWorld, sin, smoothstep, texture, vec2, vec3, vec4,
} from 'three/tsl';
import { Rng } from '../../shared/math.ts';
import { RIVER } from '../../shared/city.ts';
import { HALF, type World, type Zone } from '../../shared/world.ts';
import { env } from './env.ts';
import { overlay } from './overlay.ts';
import type { Surfaces } from './textures.ts';

const SIZE = HALF * 2 + 8;
const CELL = 2;
const TILE = 74;

type Vec2 = THREE.Node<'vec2'>;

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

export class Ground {
  readonly group = new THREE.Group();
  private world: World;
  private readonly tiles: { mesh: THREE.Mesh; x: number; z: number }[] = [];
  private cover = new Uint8Array(0);

  constructor(world: World, s: Surfaces) {
    this.world = world;
    const mat = this.material(this.mask(), s);
    for (let z = -SIZE / 2; z < SIZE / 2 - 1; z += TILE) {
      for (let x = -SIZE / 2; x < SIZE / 2 - 1; x += TILE) {
        const mesh = new THREE.Mesh(this.tile(x, z), mat);
        mesh.receiveShadow = true;
        this.group.add(mesh);
        this.tiles.push({ mesh, x, z });
      }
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
    this.group.add(this.paint(s), this.curbs(s), this.water());
  }

  private tile(x0: number, z0: number): THREE.BufferGeometry {
    const n = TILE / CELL;
    const g = new THREE.PlaneGeometry(TILE, TILE, n, n);
    g.rotateX(-Math.PI / 2);
    g.translate(x0 + TILE / 2, 0, z0 + TILE / 2);
    this.shape(g);
    return g;
  }

  private shape(g: THREE.BufferGeometry): void {
    const p = g.getAttribute('position') as THREE.BufferAttribute;
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
    const h = (x: number, z: number): number => this.world.terrain(x, z);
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
      this.shape(t.mesh.geometry);
    }
  }

  private at(x: number, z: number, channel: number): number {
    const n = 1200;
    const i = Math.round((x + SIZE / 2) * (n / SIZE));
    const j = Math.round((z + SIZE / 2) * (n / SIZE));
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

  /** Which kind of surface lies where: road, paving and rubble in three channels. */
  private mask(): THREE.DataTexture {
    const n = 1200;
    const k = n / SIZE;
    const data = new Uint8Array(n * n * 4);
    const fill = (x0: number, x1: number, z0: number, z1: number, c: [number, number, number]): void => {
      const i0 = Math.max(0, Math.round((x0 + SIZE / 2) * k));
      const i1 = Math.min(n, Math.round((x1 + SIZE / 2) * k));
      const j0 = Math.max(0, Math.round((z0 + SIZE / 2) * k));
      const j1 = Math.min(n, Math.round((z1 + SIZE / 2) * k));
      for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) data.set(c, (j * n + i) * 4);
    };
    fill(-SIZE, SIZE, -SIZE, SIZE, [0, 200, 0]);
    const soil: Zone[] = ['H', 'P', 'p', 'R', 'X'];
    for (const b of this.world.blocks) if (soil.includes(b.zone)) fill(b.x0, b.x1, b.z0, b.z1, [0, 0, 0]);
    for (const r of this.world.roads) {
      if (r.vertical) fill(r.at - r.half, r.at + r.half, r.from, r.to, [255, 0, 0]);
      else fill(r.from, r.to, r.at - r.half, r.at + r.half, [255, 0, 0]);
    }
    fill(-SIZE, SIZE, RIVER.z0, RIVER.z1, [0, 0, 0]);
    for (const d of this.world.decks) fill(d.x0, d.x1, d.z0, d.z1, [255, 0, 0]);
    for (const m of this.world.mounds) {
      if (m.building >= 0) continue;
      for (let j = -m.hz; j < m.hz; j += 0.5) for (let i = -m.hx; i < m.hx; i += 0.5) {
        const a = Math.round((m.x + i + SIZE / 2) * k);
        const b = Math.round((m.z + j + SIZE / 2) * k);
        if (a >= 0 && b >= 0 && a < n && b < n) data[(b * n + a) * 4 + 2] = 255;
      }
    }
    this.cover = data;
    const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  }

  private material(maskTex: THREE.DataTexture, s: Surfaces): THREE.MeshStandardNodeMaterial {
    const mat = new THREE.MeshStandardNodeMaterial();
    const wp = positionWorld.xz;
    const broad = texture(s.noise, wp.mul(1 / 46));
    const mid = texture(s.noise, wp.mul(1 / 11));
    const fine = texture(s.noise, wp.mul(0.43));
    const mask = texture(maskTex, wp.div(SIZE).add(0.5));
    const ragged = mid.g.sub(0.5).mul(0.22);
    const road = smoothstep(0.42, 0.58, mask.r.add(ragged.mul(0.5)));
    const paved = smoothstep(0.35, 0.5, mask.g.add(ragged)).mul(float(1).sub(road));
    const rubble = smoothstep(0.3, 0.7, mask.b.add(ragged)).max(smoothstep(0.96, 0.8, normalWorldGeometry.y).mul(0.6));

    const asphalt = vec3(0.04, 0.041, 0.044).mul(broad.g.mul(0.7).add(0.62)).mul(fine.a.mul(0.5).add(0.75)).mul(float(1).sub(mid.b.mul(0.45)));
    const slab = fract(wp.div(1.6));
    const seam = smoothstep(0.012, 0.03, slab.x.min(slab.y).min(slab.x.oneMinus().min(slab.y.oneMinus())));
    const tone = fract(sin(floor(wp.div(1.6)).dot(vec2(12.98, 78.23))).mul(43758.54));
    const concrete = vec3(0.105, 0.1, 0.092).mul(broad.r.mul(0.5).add(0.6)).mul(tone.mul(0.22).add(0.86)).mul(seam.mul(0.5).add(0.5)).mul(float(1).sub(mid.b.mul(0.3)));
    const grass = smoothstep(0.42, 0.6, mid.r.add(fine.g.mul(0.25)).sub(0.1));
    const soil = mix(vec3(0.045, 0.034, 0.023), vec3(0.028, 0.036, 0.015), grass).mul(fine.g.mul(0.7).add(0.6));
    const debris = vec3(0.085, 0.078, 0.07).mul(fine.b.mul(-0.5).add(1)).mul(fine.g.mul(0.9).add(0.45));
    let color: THREE.Node<'vec3'> = mix(mix(soil, concrete, paved), asphalt, road);
    color = mix(color, debris, rubble);

    // Water collects where the broad noise dips, and more so on roads.
    const low = broad.r.mul(0.62).add(mid.r.mul(0.38));
    const flat = smoothstep(0.985, 0.998, normalWorldGeometry.y);
    const puddle = smoothstep(0.5, 0.42, low.add(float(1).sub(road).mul(0.05)).add(rubble.mul(0.3))).mul(flat);
    const damp = smoothstep(0.66, 0.42, low);

    const asphaltN = texture(s.asphalt, wp.mul(0.27));
    const concreteN = texture(s.concrete, wp.mul(0.4));
    const bump = mix(concreteN.xyz, asphaltN.xyz, road).mul(2).sub(1).xy;
    const cavity = mix(concreteN.w, asphaltN.w, road);
    const rain = rainRipples(wp as Vec2);
    const near = smoothstep(75, 12, length(positionWorld.sub(cameraPosition)));
    const slope = bump.mul(mix(float(0.75), float(1.3), rubble)).mul(float(1).sub(puddle)).add(rain.mul(puddle.mul(0.55).add(0.05)).mul(near));
    const n = normalWorldGeometry.add(vec3(slope.x, 0, slope.y)).normalize();
    mat.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
    mat.colorNode = color.mul(mix(float(1), float(0.55), damp)).mul(mix(float(1), float(0.4), puddle)).mul(cavity.mul(0.5).add(0.6));
    const dryish = mix(mix(float(0.86), float(0.6), paved), float(0.5), road).add(rubble.mul(0.25));
    mat.roughnessNode = tslClamp(mix(dryish.sub(damp.mul(0.24)).add(fine.a.sub(0.5).mul(0.16)), float(0.035), puddle), 0.03, 1);
    mat.metalnessNode = float(0);
    return mat;
  }

  /** Worn lane lines, stop lines and crossings. */
  private paint(s: Surfaces): THREE.Mesh {
    const pos: number[] = [];
    const quad = (x0: number, x1: number, z0: number, z1: number): void => {
      const y = (x: number, z: number): number => this.world.terrain(x, z) + 0.022;
      const a = [x0, y(x0, z0), z0];
      const b = [x0, y(x0, z1), z1];
      const c = [x1, y(x1, z1), z1];
      const d = [x1, y(x1, z0), z0];
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    };
    for (const r of this.world.roads) {
      const cross = this.world.roads.filter((o) => o.vertical !== r.vertical && r.at > o.from && r.at < o.to);
      const busy = (t: number, pad: number): boolean => cross.some((c) => Math.abs(t - c.at) < c.half + pad);
      const put = (t0: number, t1: number, a0: number, a1: number): void => (r.vertical ? quad(r.at + a0, r.at + a1, t0, t1) : quad(t0, t1, r.at + a0, r.at + a1));
      const wet = (t: number): boolean => r.vertical && r.from < RIVER.z0 && r.to > RIVER.z1 && t > RIVER.z0 - 4 && t < RIVER.z1 + 4;
      for (let t = r.from + 2; t < r.to - 4; t += 6) {
        if (busy(t + 1.5, 6) || wet(t)) continue;
        if (r.half >= 9) {
          put(t, t + 6, -0.22, -0.1);
          put(t, t + 6, 0.1, 0.22);
          for (const side of [-1, 1]) put(t, t + 2.6, side * r.half * 0.5 - 0.07, side * r.half * 0.5 + 0.07);
        } else {
          put(t, t + 2.6, -0.07, 0.07);
        }
      }
      if (r.half < 7) continue;
      for (const c of cross) {
        for (const side of [-1, 1]) {
          const at = c.at + side * (c.half + 1.2);
          if (at < r.from + 6 || at > r.to - 6 || wet(at)) continue;
          for (let a = -r.half + 0.8; a < r.half - 0.8; a += 1.25) put(at, at + side * 3, a, a + 0.6);
          const half = side > 0 ? [0.3, r.half - 0.5] : [-r.half + 0.5, -0.3];
          put(at + side * 4, at + side * 4.45, half[0]!, half[1]!);
        }
      }
    }
    for (const d of this.world.decks) {
      const mid = (d.x0 + d.x1) / 2;
      const y = (z: number): number => d.ya + ((d.yb - d.ya) * (z - d.z0)) / (d.z1 - d.z0) + 0.022;
      const strip = (x0: number, x1: number, z0: number, z1: number): void => void pos.push(x0, y(z0), z0, x0, y(z1), z1, x1, y(z1), z1, x0, y(z0), z0, x1, y(z1), z1, x1, y(z0), z0);
      for (let z = d.z0 + 1; z < d.z1 - 3; z += 6) {
        strip(mid - 0.2, mid - 0.08, z, z + 6);
        strip(mid + 0.08, mid + 0.2, z, z + 6);
        for (const side of [-1, 1]) strip(mid + side * 3.7 - 0.07, mid + side * 3.7 + 0.07, z, z + 2.6);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const up = new Float32Array(pos.length);
    for (let i = 1; i < up.length; i += 3) up[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(up, 3));
    const mat = overlay(new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    const wp = positionWorld.xz;
    const worn = texture(s.noise, wp.mul(0.31));
    const big = texture(s.noise, wp.mul(0.05));
    mat.colorNode = vec3(0.34, 0.33, 0.3).mul(worn.a.mul(0.5).add(0.6));
    mat.roughnessNode = float(0.38);
    mat.opacityNode = smoothstep(0.3, 0.62, worn.g.mul(0.7).add(big.r.mul(0.45))).mul(float(1).sub(worn.b)).mul(0.8);
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -2;
    mat.polygonOffsetUnits = -2;
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    return mesh;
  }

  /** Kerb stones around every block. */
  private curbs(s: Surfaces): THREE.InstancedMesh {
    const spots: [number, number, boolean][] = [];
    const len = 2.4;
    const rng = new Rng(3);
    const onRoad = (x: number, z: number): boolean => this.world.roads.some((r) => (r.vertical ? Math.abs(x - r.at) < r.half && z > r.from && z < r.to : Math.abs(z - r.at) < r.half && x > r.from && x < r.to));
    for (const r of this.world.roads) {
      for (const side of [-1, 1]) {
        for (let t = r.from + len / 2; t < r.to; t += len) {
          const a = r.at + side * (r.half + 0.12);
          const [x, z] = r.vertical ? [a, t] : [t, a];
          if (Math.abs(x) > HALF - 1 || Math.abs(z) > HALF - 1 || onRoad(x, z) || rng.chance(0.05)) continue;
          if (z > RIVER.z0 - 3 && z < RIVER.z1 + 3) continue;
          spots.push([x, z, r.vertical]);
        }
      }
    }
    const mat = new THREE.MeshStandardNodeMaterial();
    const tone = texture(s.noise, positionWorld.xz.add(positionWorld.y).mul(0.6));
    mat.colorNode = vec3(0.13, 0.125, 0.115).mul(tone.g.mul(0.7).add(0.5));
    mat.roughnessNode = float(0.42).add(tone.a.mul(0.2));
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.24, 0.32, len - 0.03), mat, spots.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const one = new THREE.Vector3(1, 1, 1);
    spots.forEach(([x, z, vertical], i) => {
      const [ux, uz] = vertical ? [0, 1.2] : [1.2, 0];
      const rise = Math.atan2(this.world.terrain(x + ux, z + uz) - this.world.terrain(x - ux, z - uz), len);
      e.set(rng.range(-0.015, 0.015) - rise, (vertical ? 0 : Math.PI / 2) + rng.range(-0.012, 0.012), rng.range(-0.03, 0.03), 'YXZ');
      m.compose(new THREE.Vector3(x, this.world.terrain(x, z) - 0.03, z), q.setFromEuler(e), one);
      mesh.setMatrixAt(i, m);
    });
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    return mesh;
  }

  private water(): THREE.Mesh {
    const g = new THREE.PlaneGeometry(SIZE + 400, RIVER.z1 - RIVER.z0 + 4, 1, 1);
    g.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardNodeMaterial();
    const wp = positionWorld.xz;
    mat.colorNode = vec3(0.004, 0.007, 0.008);
    mat.roughnessNode = float(0.07);
    const flow = vec2(env.time.mul(0.5), env.time.mul(0.08));
    const wave = (scale: number, k: number): THREE.Node<'vec2'> => {
      const e = 0.4;
      const at = (dx: number, dz: number) => triSample(wp.add(vec2(dx, dz)).add(flow.mul(k)).mul(scale) as Vec2);
      return vec2(at(-e, 0).sub(at(e, 0)), at(0, -e).sub(at(0, e))) as Vec2;
    };
    const n = vec3(0, 1, 0).add(vec3(wave(0.09, 1).x.mul(0.5).add(wave(0.31, 1.7).x.mul(0.35)), 0, wave(0.09, 1).y.mul(0.5).add(wave(0.31, 1.7).y.mul(0.35)))).add(vec3(rainRipples(wp as Vec2).x.mul(0.2), 0, rainRipples(wp as Vec2).y.mul(0.2)));
    mat.normalNode = cameraViewMatrix.mul(vec4(n.normalize(), 0)).xyz.normalize();
    const mesh = new THREE.Mesh(g, mat);
    mesh.position.set(0, RIVER.water, (RIVER.z0 + RIVER.z1) / 2);
    return mesh;
  }
}

/** Cheap smooth waves made of a few crossed sines. */
const triSample = Fn(([p]: [Vec2]) => {
  const a = sin(p.x.mul(6.1).add(sin(p.y.mul(3.7)).mul(1.3)));
  const b = sin(p.y.mul(7.3).add(sin(p.x.mul(4.9)).mul(1.1)));
  const c = sin(p.x.add(p.y).mul(9.7));
  return a.add(b).add(c.mul(0.5)).mul(0.2);
});
