// Puts the desert on screen: mud houses, oil field, airfield, the wrecked convoy, palms and
// the high dunes around it.

import * as THREE from 'three/webgpu';
import { cameraViewMatrix, float, mix, normalWorldGeometry, positionWorld, sin, smoothstep, texture, vec3, vec4 } from 'three/tsl';
import { hashInt, noise2, Rng, saturate } from '../../shared/math.ts';
import { Look } from '../../shared/desert.ts';
import { HALF, Kind, topples, within, type World } from '../../shared/world.ts';
import { lookOf } from '../../shared/village.ts';
import { adobeLayout, adobeMaterial } from './adobe.ts';
import { Boards, cell } from './boards.ts';
import { DesertGround } from './desertground.ts';
import { buildDesert, mudWall } from './deserthouses.ts';
import * as models from './desertmodels.ts';
import { FaceBins } from './facade.ts';
import { env } from './env.ts';
import type { Lights } from './lights.ts';
import { Panes } from './panes.ts';
import { Move, PieceBins, type Template } from './pieces.ts';
import { type Plume, plumes } from './plumes.ts';
import { cart, debris, drums, hedgehog, sandbags, telegraph } from './rural.ts';
import { propMaterial, Scenery } from './scenery.ts';
import { barrier, car, container, tanker } from './templates.ts';
import type { Surfaces } from './textures.ts';

const CARS = [0xd8d4c8, 0xb9a888, 0x8d2f22, 0x5d7486, 0xc9c1a8, 0x3d4a52];
const TRUCKS = [0xa8915f, 0x8f7d52, 0x75704a];
const CARGO = [0xb98a3a, 0x9a4a30, 0x5b7f8c, 0xcfc8b4];
const TANKERS = [0xc4b898, 0xa84f2e, 0x8d9a94];
const CRATES = [0x9a8a5e, 0x6f7a5a, 0x9c5a3a, 0x7d8a90];
const DRUMS = [0x4a5a3c, 0x8a3a24, 0x5c5548];
const PUMPS = [0x9a8f4a, 0x4a7a78, 0xa0482c];
const PIPES = [0x8d8778, 0x7a6a54];
/** Boards along the roads. */
const SIGN = [cell(0, 0, 1024, 560), cell(1024, 0, 1024, 560)] as const;

export class Desert extends Scenery {
  readonly ground: DesertGround;
  protected readonly panes = new Panes(adobeLayout);

  constructor(world: World, s: Surfaces, lights: Lights) {
    super(world, s, lights);
    this.ground = new DesertGround(world, s);
    this.group.add(this.ground.group);
    const walls = new FaceBins(true, this.panes);
    const pieces = new PieceBins();
    const boards = new Boards();
    this.buildings(walls);
    this.solids(walls, pieces, boards);
    this.litter(pieces);
    this.panes.finish();
    this.show(walls.build(adobeMaterial(s, this.state, this.panes)), 700);
    const props = pieces.build(propMaterial(s, this.state));
    this.show(props.large, 420);
    this.show(props.near, 80);
    this.group.add(boards.build(s, this.state, directions()));
    this.rim();
    this.smoke();
    this.weeds();
  }

  private readonly get = (key: string, make: () => Template): Template => this.template(key, make);

  private buildings(walls: FaceBins): void {
    const { world, state } = this;
    for (const b of world.buildings) {
      state.define(world.solids.length + b.id, b.y, b.hollow ? Move.Shatter : topples(b.style) ? Move.Tower : Move.Module);
      if (b.hollow) for (let i = b.first; i < b.first + b.count; i++) state.define(i, b.y, Move.Shatter);
      buildDesert(walls, world, b);
    }
  }

  private solids(walls: FaceBins, pieces: PieceBins, boards: Boards): void {
    const { world, state, get } = this;
    const m = new THREE.Matrix4();
    const wires = this.wires();
    for (const s of world.solids) {
      if (s.y1 < -20 || s.building >= 0) continue;
      const rnd = ((s.variant * 7919) % 1000) / 1000;
      const y = world.plan.height(s.x, s.z);
      const look = lookOf(s);
      const spare = s.variant & 4095;
      const pick = <T>(list: readonly T[]): T => list[spare % list.length]!;
      const put = (key: string, make: () => Template, move: Move, paint = 0, scale = 1, turn = 0, long = scale): void => {
        state.define(s.id, y, move);
        // Long things lie along the slope of the dune.
        const reach = Math.min(3, Math.max(s.hx, s.hz) * 0.8);
        const tilt = (dx: number, dz: number): number => Math.atan((world.plan.height(s.x + dx * reach, s.z + dz * reach) - world.plan.height(s.x - dx * reach, s.z - dz * reach)) / (reach * 2));
        const lie = move === Move.Crumple && s.kind !== Kind.Shelter;
        m.makeRotationFromEuler(new THREE.Euler(lie ? -tilt(s.sin, s.cos) : 0, s.yaw, lie ? tilt(s.cos, -s.sin) : 0, 'YXZ'));
        if (turn) m.multiply(new THREE.Matrix4().makeRotationY(turn));
        m.scale(new THREE.Vector3(scale, scale, long)).setPosition(s.x, y, s.z);
        pieces.place(get(key, make), m, s.id, paint, rnd);
      };
      switch (s.kind) {
        case Kind.Brick:
          state.define(s.id, y, Move.Shatter);
          mudWall(walls, s, y, look === Look.Ruin);
          break;
        case Kind.Metal:
          put('pipe', () => models.pipe(), Move.Topple, PIPES[Math.abs(Math.round(s.yaw * 7)) % 2], 1, 0, s.hz / 3);
          break;
        case Kind.Pillar:
          if (look === Look.Pumpjack) put('pumpjack', () => models.pumpjack(), Move.Still, pick(PUMPS));
          else put('wellhead', () => models.wellhead(), Move.Still);
          break;
        case Kind.Container:
          if (look === Look.Crate) put('crate', () => container(), Move.Crumple, pick(CRATES), 1, Math.PI / 2);
          else if (look === Look.Hulk) put('hulk', () => models.hulk(), Move.Crumple);
          else put('gun', () => models.gun(), Move.Crumple);
          break;
        case Kind.Car: {
          const wreck = spare % 5 < 2;
          put(`car${look}`, () => car(look, false), Move.Crumple, wreck ? 0x35271f : pick(CARS));
          break;
        }
        case Kind.Van:
          put(`truck${look}`, () => models.truck(look), Move.Crumple, spare % 7 < 2 ? 0x35271f : pick(look === Look.Truck ? TRUCKS : CARGO));
          break;
        case Kind.Tanker:
          put('tanker', () => tanker(), Move.Crumple, pick(TANKERS));
          break;
        case Kind.Bus:
          put(`jet${spare % 3 === 0}`, () => models.jet(spare % 3 === 0), Move.Crumple);
          break;
        case Kind.Pump:
          put('drums', () => drums(), Move.Topple, pick(DRUMS));
          break;
        case Kind.Cart:
          put('cart', () => cart(1), Move.Crumple);
          break;
        case Kind.Signal:
          put(`pole${s.id}`, () => telegraph(wires.get(s.id) ?? []), Move.Topple);
          break;
        case Kind.Tree: {
          const n = spare % 4;
          const k = (s.y1 - y) / (look === Look.Stump ? 9 : models.PLANT_HEIGHT[look]!);
          put(`plant${look}/${n}`, () => models.plant(look, n), Move.Topple, 0, k);
          break;
        }
        case Kind.Shelter:
          put(`camp${look}`, () => models.shelter(look), Move.Crumple);
          break;
        case Kind.Fence:
          put('wire', () => models.wire(), Move.Crumple);
          break;
        case Kind.Barrier:
          put('barrier', () => barrier(), Move.Shatter);
          break;
        case Kind.Hedgehog:
          put('hedgehog', () => hedgehog(), Move.Topple);
          break;
        case Kind.Sandbag:
          state.define(s.id, y, Move.Shatter);
          m.makeRotationY(s.yaw + (s.hx > s.hz ? 0 : Math.PI / 2)).setPosition(s.x, y, s.z);
          pieces.place(get('sandbags', () => sandbags()), m, s.id, 0, rnd);
          break;
        case Kind.Sign:
          put('sign', () => models.roadSign(), Move.Topple);
          boards.add(s.id, s.x + s.sin * 0.055, y + 2.65, s.z + s.cos * 0.055, s.yaw, 2.6, 1.42, SIGN[spare % 2]!);
          break;
      }
    }
  }

  /** Stones and beams around ruined houses, scrap along the highway, and stones on the dunes. */
  private litter(pieces: PieceBins): void {
    const { world } = this;
    const r = new Rng(hashInt(world.seed, 79));
    const m = new THREE.Matrix4();
    const drop = (x: number, z: number, size: number, kind: number): void => {
      const wood = kind >= 5;
      const k = wood ? r.range(0.4, 0.9) : size;
      m.compose(new THREE.Vector3(x, world.terrain(x, z) - size * 0.1, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(r.range(-0.5, 0.5) * (wood ? 0.4 : 1), r.range(0, 6.3), r.range(-0.5, 0.5))), new THREE.Vector3(k, k, k));
      pieces.place(this.get(`debris${kind}`, () => debris(kind)), m, this.rubbleEntry, 0, r.next(), size < 0.8 && !wood);
    };
    const some = (): number => r.pick([0, 0, 1, 1, 2, 2, 5]);
    for (const h of world.mounds) if (h.building < 0) for (let i = 0; i < h.hx * h.hz * 1.3; i++) {
      const [a, b] = [r.range(-1, 1) * h.hx, r.range(-1, 1) * h.hz];
      drop(h.x + a * h.cos + b * h.sin, h.z - a * h.sin + b * h.cos, r.chance(0.14) ? r.range(0.8, 1.4) : r.range(0.3, 0.8), some());
    }
    for (const b of world.buildings) for (let i = 0; i < [2, 6, 18][b.wear]!; i++) {
      const out = b.wear === 2 && i % 2 ? 0.75 : r.range(1.05, 1.3);
      const a = r.range(0, 6.28);
      const [u, v] = [Math.sin(a) * b.hx * out * 1.2, Math.cos(a) * b.hz * out * 1.2];
      drop(b.x + u * b.cos + v * b.sin, b.z - u * b.sin + v * b.cos, r.range(0.2, 0.6), some());
    }
    for (let i = 0; i < 420; i++) drop(r.range(-HALF, HALF), r.range(-HALF, HALF), r.chance(0.06) ? r.range(0.9, 1.8) : r.range(0.2, 0.7), r.int(3));
  }

  /** High dunes that close the map. */
  private rim(): void {
    const { world, surfaces: s } = this;
    const steps = [289.6, 292, 295, 300, 308, 320, 340, 372, 420] as const;
    const rise = [-0.8, 1.6, 4.4, 7.4, 10.4, 12.6, 10.5, 6, 0] as const;
    const pos: number[] = [];
    const corner = (side: number, along: number, k: number): [number, number, number] => {
      const out = steps[k]!;
      const a = along * out;
      const [x, z] = ([[a, -out], [out, a], [-a, out], [-out, -a]] as const)[side]!;
      const wave = 0.62 + noise2(x / 46 + 20, z / 46 + 20, 91) * 0.85;
      return [x, world.plan.height(x, z) * saturate(1 - (out - 290) / 60) + rise[k]! * (k > 1 ? wave : 1) + (k > 1 ? noise2(x / 9, z / 9, 92) * 0.5 : 0), z];
    };
    const n = 170;
    for (let side = 0; side < 4; side++) for (let i = 0; i < n; i++) {
      const [a, b] = [-1 + (2 * i) / n, -1 + (2 * (i + 1)) / n];
      for (let k = 0; k < steps.length - 1; k++) {
        const [p, q, u, v] = [corner(side, a, k), corner(side, b, k), corner(side, b, k + 1), corner(side, a, k + 1)];
        pos.push(...p, ...q, ...u, ...p, ...u, ...v);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    smoothNormals(g);
    const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
    const flat = positionWorld.xz;
    const broad = texture(s.noise, flat.mul(1 / 61));
    const mid = texture(s.noise, flat.mul(1 / 13));
    const fine = texture(s.noise, flat.mul(0.43));
    const phase = positionWorld.y.mul(7).add(mid.r.mul(5)).add(flat.x.add(flat.y).mul(0.9));
    mat.colorNode = mix(vec3(0.5, 0.365, 0.215), vec3(0.58, 0.445, 0.28), broad.r).mul(fine.g.mul(0.2).add(0.88)).mul(sin(phase).mul(0.035).add(1)).mul(env.wet.mul(-0.42).add(1));
    mat.roughnessNode = float(0.96);
    const tilt = sin(phase.add(1.4)).mul(0.1).mul(smoothstep(0.3, 0.7, mid.g));
    mat.normalNode = cameraViewMatrix.mul(vec4(normalWorldGeometry.add(vec3(tilt, 0, tilt)).normalize(), 0)).xyz.normalize();
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  /** Columns over the burning wells, and over others beyond the dunes. */
  private smoke(): void {
    const list: Plume[] = [];
    for (const [a, d, size] of [[0.7, 640, 2.6], [1.15, 800, 3.2], [1.6, 700, 2.4], [2.5, 900, 3], [3.6, 760, 2.4], [5.4, 850, 2.8]] as const) list.push({ x: Math.sin(a) * d, y: 0, z: Math.cos(a) * d, size });
    for (const f of this.world.fires) if (f.size > 3) list.push({ x: f.x, y: this.world.plan.height(f.x, f.z), z: f.z, size: 1 });
    this.group.add(plumes(list, this.surfaces));
  }

  /** Dry tufts that hold on in the hollows. */
  private weeds(): void {
    const { world, ground } = this;
    const r = new Rng(hashInt(world.seed, 33));
    const spots = Array.from({ length: 330 }, () => [r.range(-HALF, HALF), r.range(-HALF, HALF), r.range(2, 8)] as const);
    this.grass(r, (plant) => {
      for (const [x0, z0, far] of spots) for (let i = 0; i < far * far * 0.7; i++) {
        const [a, d] = [r.range(0, 6.28), Math.sqrt(r.next()) * far];
        const [x, z] = [x0 + Math.sin(a) * d, z0 + Math.cos(a) * d];
        if (Math.abs(x) > HALF - 8 || Math.abs(z) > HALF - 8 || ground.softness(x, z) < 0.9 || world.patches.some((p) => within(p, x, z, 1))) continue;
        plant(x, z, r.range(0.3, 0.8));
      }
    });
  }
}

/** Normals that are shared by all triangles that meet in a point. */
function smoothNormals(g: THREE.BufferGeometry): void {
  g.computeVertexNormals();
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const sums = new Map<string, THREE.Vector3>();
  const key = (i: number): string => `${Math.round(p.getX(i) * 20)},${Math.round(p.getZ(i) * 20)}`;
  for (let i = 0; i < p.count; i++) {
    const v = sums.get(key(i)) ?? new THREE.Vector3();
    sums.set(key(i), v.add(new THREE.Vector3(n.getX(i), n.getY(i), n.getZ(i))));
  }
  for (let i = 0; i < p.count; i++) {
    const v = sums.get(key(i))!;
    const len = v.length() || 1;
    n.setXYZ(i, v.x / len, v.y / len, v.z / len);
  }
}

let signs: THREE.CanvasTexture | null = null;

/** Two direction boards in Arabic and English. */
function directions(): THREE.CanvasTexture {
  if (signs) return signs;
  const c = document.createElement('canvas');
  c.width = c.height = 2048;
  const g = c.getContext('2d')!;
  g.fillStyle = '#4a4640';
  g.fillRect(0, 0, 2048, 2048);
  const board = (x: number, paint: string, rows: readonly (readonly [string, string, string])[]): void => {
    g.fillStyle = paint;
    g.fillRect(x, 0, 1024, 560);
    g.strokeStyle = '#ece8da';
    g.lineWidth = 12;
    g.strokeRect(x + 18, 18, 988, 524);
    g.fillStyle = '#f2eee2';
    g.textBaseline = 'middle';
    rows.forEach(([ar, en, km], i) => {
      const y = 150 + i * 260;
      g.textAlign = 'right';
      g.font = "700 104px 'Segoe UI', Tahoma, Arial, sans-serif";
      g.fillText(ar, x + 960, y - 40, 640);
      g.font = "600 66px 'Segoe UI', Arial, sans-serif";
      g.fillText(en, x + 960, y + 62, 640);
      g.textAlign = 'left';
      g.font = "700 110px 'Segoe UI', Arial, sans-serif";
      g.fillText(km, x + 60, y + 8, 260);
    });
  };
  board(0, '#1d5a3c', [['وادي الرمال', 'Wadi al-Rimal', '2'], ['الميناء', 'Port', '64']]);
  board(1024, '#214a78', [['المطار', 'Airfield', '1'], ['حقل النفط', 'Oil field', '3']]);
  signs = new THREE.CanvasTexture(c);
  signs.colorSpace = THREE.SRGBColorSpace;
  signs.anisotropy = 8;
  return signs;
}
