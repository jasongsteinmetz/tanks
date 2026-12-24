// Puts the whole city on screen and shows what breaks.

import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraProjectionMatrix, cameraViewMatrix, float, floor, Fn, int, ivec2, length, max, mix, normalLocal, normalWorld, positionLocal, positionView, positionWorld, pow, saturate, sin, smoothstep, step, texture, textureLoad, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { MapId } from '../../shared/config.ts';
import { hashInt, Rng } from '../../shared/math.ts';
import { HIGHWAY, RIVER } from '../../shared/city.ts';
import { Kind, type Solid, Style, type World } from '../../shared/world.ts';
import { blinkNode, blinkValue } from './blink.ts';
import { fallingBuilding, massBuilding, matrixOf, ruinedEdge, shellTemplate } from './buildings.ts';
import { env } from './env.ts';
import { Face, FaceBins, facadeMaterial } from './facade.ts';
import { Blink, Skin } from './geo.ts';
import { Ground } from './ground.ts';
import type { Lights, LightSource } from './lights.ts';
import { overlay } from './overlay.ts';
import { Move, movingPieces, PieceBins, StateStore, type Template, unpackColour } from './pieces.ts';
import * as models from './templates.ts';
import type { Surfaces } from './textures.ts';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

const CAR_PAINT = [0x23262b, 0x5e6266, 0x7b7d7e, 0x4a0f0d, 0x10233f, 0x1b3326, 0x5c4a2a, 0x8a8478];
const BRICKS = [0x6a4030, 0x58392e, 0x74553f, 0x4e3a34, 0x7a6a56, 0x5b4a40];
const SHEETS = [0x5f6b6c, 0x54615a, 0x6e5a48, 0x4d565e];
const BOXES = [0x6a2f1c, 0x22445c, 0x3d5236, 0x6b5a20, 0x4b4e52];

/** A lamp with its real light, tied to the thing that carries it. */
interface Lamp {
  solid: number;
  /** Building that it hangs in, or -1. */
  building: number;
  source: LightSource;
  code: number;
  rnd: number;
  power: number;
}

interface Halo {
  x: number;
  y: number;
  z: number;
  size: number;
  color: number;
  power: number;
  code: number;
  rnd: number;
  /** Entry in the state texture. */
  id: number;
  /** Height of the light cone below it, or 0. */
  cone: number;
}

export class City {
  readonly group = new THREE.Group();
  readonly ground: Ground;
  readonly state: StateStore;
  private world: World;
  private readonly tiles: { mesh: THREE.Object3D; x: number; z: number; r: number; far: number }[] = [];
  private readonly lamps: Lamp[] = [];
  private readonly halos: Halo[] = [];
  /** State entry shared by loose things that never move. */
  private readonly rubbleEntry: number;

  constructor(world: World, s: Surfaces, lights: Lights) {
    this.world = world;
    this.ground = new Ground(world, s);
    this.group.add(this.ground.group);
    this.state = new StateStore(world.solids.length + world.buildings.length + 1);
    this.rubbleEntry = world.solids.length + world.buildings.length;
    this.state.define(this.rubbleEntry, 0, Move.Still);

    const still = new FaceBins(false);
    const falling = new FaceBins(true);
    const pieces = new PieceBins();
    for (const b of world.buildings) {
      const id = world.solids.length + b.id;
      if (b.hollow) {
        this.state.define(id, b.y, Move.Shatter);
        const paint = b.style === Style.Warehouse ? SHEETS[b.seed % SHEETS.length]! : BRICKS[b.seed % BRICKS.length]!;
        pieces.place(shellTemplate(b, paint), new THREE.Matrix4().makeTranslation(b.x, b.y, b.z), id, paint, 0.5);
      } else if (world.solids[b.first]!.kind === Kind.Mass) massBuilding(still, b);
      else {
        this.state.define(id, b.y, Move.Module);
        fallingBuilding(falling, b, id);
      }
    }
    this.decks(still);
    this.rubble(pieces);
    this.solids(still, pieces, lights);
    this.indoors(pieces, lights);
    const add = (list: THREE.Mesh[], far: number): void => {
      for (const mesh of list) {
        const c = mesh.geometry.boundingSphere!;
        this.group.add(mesh);
        this.tiles.push({ mesh, x: c.center.x, z: c.center.z, r: c.radius, far });
      }
    };
    add(still.build(facadeMaterial(s, null)), 620);
    add(falling.build(facadeMaterial(s, this.state)), 420);
    const props = pieces.build(propMaterial(s, this.state));
    add(props.large, 300);
    add(props.near, 75);
    this.group.add(this.glow(), this.cones(s));
    this.grass(s);
  }

  // ---- building the scene ----

  private decks(f: FaceBins): void {
    const raw = [Face.Raw, Face.Raw, -1, Face.Raw, Face.Raw, Face.Raw] as const;
    for (const d of this.world.decks) {
      const n = d.ya === d.yb ? 1 : 12;
      for (let i = 0; i < n; i++) {
        const z0 = d.z0 + ((d.z1 - d.z0) * i) / n;
        const z1 = d.z0 + ((d.z1 - d.z0) * (i + 1)) / n;
        const top = Math.min(d.ya + ((d.yb - d.ya) * i) / n, d.ya + ((d.yb - d.ya) * (i + 1)) / n) - 0.03;
        f.at((d.x0 + d.x1) / 2, (z0 + z1) / 2);
        f.box(d.x0, d.x1, d.ya === d.yb ? top - 0.9 : -0.6, top, z0, z1, raw, 3);
      }
      if (d.ya !== d.yb) continue;
      // Girders underneath, and piers in the river.
      f.at((d.x0 + d.x1) / 2, (d.z0 + d.z1) / 2);
      for (let x = d.x0 + 1.2; x < d.x1; x += (d.x1 - d.x0 - 2.4) / 4) f.box(x - 0.25, x + 0.25, d.ya - 1.7, d.ya - 0.9, d.z0, d.z1, raw, 3);
      if (d.z0 > RIVER.z0 - 6) for (const z of [RIVER.z0 + 9, RIVER.z1 - 9]) f.box(d.x0 + 1, d.x1 - 1, RIVER.bed, d.ya - 0.9, z - 0.9, z + 0.9, raw, 3);
    }
    // The river banks.
    for (const z of [RIVER.z0 - 0.4, RIVER.z1 + 0.4]) {
      for (let x = -300; x < 300; x += 50) f.at(x + 25, z).box(x, x + 50, RIVER.bed, 0.06, z - 0.5, z + 0.5, [Face.Raw, Face.Raw, Face.Trim, -1, Face.Raw, Face.Raw], 5);
    }
  }

  /** Broken concrete, bricks and bars on the heaps of ruined blocks. */
  private rubble(pieces: PieceBins): void {
    const r = new Rng(hashInt(this.world.seed, 77));
    const chunks = Array.from({ length: 8 }, (_, i) => models.rubble(i));
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const drop = (x: number, z: number, size: number, sink: number): void => {
      q.setFromEuler(new THREE.Euler(r.range(-0.7, 0.7), r.range(0, 6.3), r.range(-0.7, 0.7)));
      m.compose(new THREE.Vector3(x, this.world.terrain(x, z) - sink * size, z), q, new THREE.Vector3(size, size, size));
      pieces.place(r.next() < 0.86 ? chunks[r.int(6)]! : chunks[6 + r.int(2)]!, m, this.rubbleEntry, 0, r.next(), size < 0.8);
    };
    for (const h of this.world.mounds) {
      if (h.building >= 0) continue;
      const n = Math.round(h.hx * h.hz * 0.95);
      for (let i = 0; i < n; i++) drop(h.x + r.range(-1, 1) * h.hx, h.z + r.range(-1, 1) * h.hz, r.chance(0.12) ? r.range(1.1, 2.2) : r.range(0.25, 0.9), 0.12);
    }
    // A little debris lies along most walls.
    for (const b of this.world.buildings) {
      const n = b.style === Style.House ? 5 : 16;
      for (let i = 0; i < n; i++) {
        const along = r.range(-1, 1);
        const [x, z] = r.chance(0.5) ? [b.x + along * b.hx, b.z + (r.chance(0.5) ? 1 : -1) * (b.hz + r.range(0.3, 1.8))] : [b.x + (r.chance(0.5) ? 1 : -1) * (b.hx + r.range(0.3, 1.8)), b.z + along * b.hz];
        drop(x, z, r.range(0.12, 0.42), 0.1);
      }
    }
  }

  private solids(still: FaceBins, pieces: PieceBins, lights: Lights): void {
    const { world, state } = this;
    const m = new THREE.Matrix4();
    const cache = new Map<string, Template>();
    const get = (key: string, make: () => Template): Template => {
      let t = cache.get(key);
      if (!t) cache.set(key, (t = make()));
      return t;
    };
    for (const s of world.solids) {
      if (s.y1 < -20) continue;
      const rnd = ((s.variant * 7919) % 1000) / 1000;
      const y = world.plan.height(s.x, s.z);
      const pick = <T>(list: readonly T[]): T => list[s.variant % list.length]!;
      const on = s.variant % 11 === 0;
      const put = (t: Template, move: Move, paint = 0, at = y, base = y): void => {
        state.define(s.id, base, move);
        pieces.place(t, matrixOf(s, at, m), s.id, paint, rnd);
      };
      switch (s.kind) {
        case Kind.Car: {
          const shape = s.variant % 3;
          put(get(`car${shape}${on}`, () => models.car(shape, on)), Move.Crumple, pick(CAR_PAINT));
          break;
        }
        case Kind.Police: {
          put(get('police', () => models.car(0, true, true)), Move.Crumple, 0x14161a);
          for (const [code, color, side] of [[Blink.PoliceRed, 0xff1c10, -1], [Blink.PoliceBlue, 0x2848ff, 1]] as const) {
            const x = s.x + s.cos * 0.32 * side;
            const z = s.z - s.sin * 0.32 * side;
            this.lamp(lights, s, x, y + 1.9, z, color, 130, 26, code, rnd, 0.9);
          }
          break;
        }
        case Kind.Van:
          put(get(`van${on}`, () => models.van(on)), Move.Crumple, pick(CAR_PAINT));
          break;
        case Kind.Bus:
          put(get(`bus${on}`, () => models.bus(on || rnd > 0.5)), Move.Crumple, pick([0x7a1d14, 0x274a63, 0x7d6a2c]));
          break;
        case Kind.Tanker:
          put(get('tanker', () => models.tanker()), Move.Crumple, pick([0x5a1712, 0x203448, 0x6b6f72]));
          break;
        case Kind.Lamp: {
          put(get('lamp', () => models.lamp(false)), Move.Topple);
          this.lamp(lights, s, s.x + s.sin * 2.1, y + 7.8, s.z + s.cos * 2.1, 0xff9238, 210, 27, Blink.Lamp, rnd, 1.7, 7.8);
          break;
        }
        case Kind.Signal:
          put(get('signal', () => models.signal()), Move.Topple);
          this.lamp(lights, s, s.x + s.sin * 2.8, y + 5.2, s.z + s.cos * 2.8, 0xff2410, 26, 13, Blink.Signal, rnd, 1);
          break;
        case Kind.Tree: {
          const n = s.variant % 6;
          state.define(s.id, y, Move.Topple);
          pieces.place(get(`tree${n}`, () => models.tree(n)), matrixOf(s, y, m, (s.y1 - y) / 7), s.id, 0, rnd);
          break;
        }
        case Kind.Fence: {
          const alongX = s.hx > s.hz;
          const len = Math.max(s.hx, s.hz) * 2;
          const n = Math.max(1, Math.round(len / 2));
          const wood = s.variant % 2 === 0;
          state.define(s.id, y, Move.Topple);
          for (let i = 0; i < n; i++) {
            const at = -len / 2 + (len * (i + 0.5)) / n;
            m.makeRotationY(alongX ? 0 : Math.PI / 2).scale(new THREE.Vector3(len / n / 2, 1, 1)).setPosition(s.x + (alongX ? at : 0), y, s.z + (alongX ? 0 : at));
            pieces.place(get(`fence${wood}`, () => models.fence(wood)), m, s.id, 0, rnd);
          }
          break;
        }
        case Kind.Shelter:
          put(get('shelter', () => models.shelter()), Move.Topple);
          this.lamp(lights, s, s.x + s.cos * 0.05 + s.sin * 1.5, y + 1.4, s.z - s.sin * 0.05 + s.cos * 1.5, 0xa8dcff, 24, 9, Blink.Neon, rnd, 0);
          break;
        case Kind.Sign:
          put(get('sign', () => models.poleSign()), Move.Topple);
          this.lamp(lights, s, s.x, y + 7, s.z + 1.2, 0xff6038, 120, 24, Blink.Neon, 0.7, 0);
          break;
        case Kind.Pump:
          put(get('pump', () => models.pump()), Move.Topple);
          break;
        case Kind.Freight:
          put(get(`freight${s.variant % 2}`, () => models.freight(s.variant % 2)), Move.Still, pick(BOXES));
          break;
        case Kind.Container:
          put(get('container', () => models.container()), Move.Crumple, pick(BOXES));
          break;
        case Kind.Barrier:
          put(get('barrier', () => models.barrier()), Move.Shatter);
          break;
        case Kind.Column:
          put(get(`column${(s.y1 - y).toFixed(1)}`, () => models.column(s.y1 - y)), Move.Shatter);
          break;
        case Kind.Pillar:
          put(get(`pillar${s.hx},${s.hz},${s.y1.toFixed(1)}`, () => models.pillar(s.hx, s.hz, s.y1 - y)), Move.Still);
          break;
        case Kind.Parapet:
          put(get(`parapet${s.hx.toFixed(2)},${s.hz.toFixed(2)},${(s.y1 - s.y0).toFixed(2)}`, () => models.parapet(s.hx, s.hz, s.y1 - s.y0)), Move.Still, 0, s.y0);
          break;
        case Kind.Brick:
        case Kind.Metal:
        case Kind.Glass:
          this.wallPanel(s, pieces, get, m, rnd);
          break;
        case Kind.Edge:
          ruinedEdge(still, s);
          break;
      }
    }
  }

  /** Lamps in the buildings that tanks can drive through, so nobody fights in the pitch dark. */
  private indoors(pieces: PieceBins, lights: Lights): void {
    const bulb = models.hanging(false);
    const tube = models.hanging(true);
    const m = new THREE.Matrix4();
    for (const b of this.world.buildings) {
      if (!b.hollow) continue;
      const r = new Rng(hashInt(b.seed, 909));
      const home = b.style === Style.House;
      const alongX = b.hx > b.hz;
      const long = Math.max(b.hx, b.hz);
      const n = home ? 1 : Math.max(1, Math.round(long / 9));
      const y = b.y + (home ? 2.7 : Math.min(b.h - 1.7, 5.2));
      const entry = this.world.solids.length + b.id;
      for (let i = 0; i < n; i++) {
        const at = n > 1 ? (((i + 0.5) / n) * 2 - 1) * long : 0;
        const x = b.x + (alongX ? at : 0);
        const z = b.z + (alongX ? 0 : at);
        // Every third one or so has failed.
        const rnd = r.next();
        m.makeRotationY(alongX ? 0 : Math.PI / 2).setPosition(x, y, z);
        pieces.place(home ? bulb : tube, m, entry, 0, rnd);
        const color = home ? 0xffb468 : 0xcfe4ff;
        const source = lights.add(x, y - 0.3, z, color, 0, home ? 13 : 19);
        this.lamps.push({ solid: 0, building: b.id, source, code: Blink.Neon, rnd, power: home ? 15 : 55 });
      }
    }
  }

  private wallPanel(s: Solid, pieces: PieceBins, get: (key: string, make: () => Template) => Template, m: THREE.Matrix4, rnd: number): void {
    const b = this.world.buildings[s.building];
    const alongX = s.hx > s.hz;
    const half = Math.max(s.hx, s.hz);
    const h = s.y1 - s.y0;
    const type = s.kind === Kind.Brick ? 'brick' : s.kind === Kind.Metal ? 'metal' : 'glass';
    const window = !!b && s.kind === Kind.Brick && (b.style === Style.House ? s.variant % 3 !== 0 : b.style !== Style.Garage && s.variant % 4 === 0);
    const paint = !b ? BRICKS[s.variant % BRICKS.length]! : b.style === Style.Warehouse ? SHEETS[b.seed % SHEETS.length]! : BRICKS[b.seed % BRICKS.length]!;
    const look = s.variant % 5;
    const t = get(`${type}${half.toFixed(2)}/${h.toFixed(2)}/${look}/${window}/${paint}`, () => models.panel(type, half, h, look, window, paint));
    const out = !b ? 1 : alongX ? Math.sign(s.z - b.z) : Math.sign(s.x - b.x);
    m.makeRotationY(alongX ? (out > 0 ? 0 : Math.PI) : (out * Math.PI) / 2).setPosition(s.x, s.y0, s.z);
    this.state.define(s.id, this.world.plan.height(s.x, s.z), Move.Shatter);
    pieces.place(t, m, s.id, paint, rnd);
  }

  private lamp(lights: Lights, s: Solid, x: number, y: number, z: number, color: number, power: number, range: number, code: number, rnd: number, halo: number, cone = 0): void {
    const source = lights.add(x, y - 0.25, z, color, 0, range);
    this.lamps.push({ solid: s.id, building: -1, source, code, rnd, power });
    if (halo > 0) this.halos.push({ x, y, z, size: halo, color, power: 1, code, rnd, id: s.id, cone });
  }

  /** Soft discs around lamps, visible from far away. */
  private glow(): THREE.Mesh {
    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(2, 2);
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    const n = this.halos.length;
    const place = new Float32Array(n * 4);
    const tint = new Float32Array(n * 4);
    const info = new Float32Array(n * 4);
    const c = new THREE.Color();
    this.halos.forEach((h, i) => {
      c.set(h.color);
      place.set([h.x, h.y, h.z, h.size], i * 4);
      tint.set([c.r, c.g, c.b, h.power], i * 4);
      // A cone that reached into a wall would end there in a hard line.
      let free = h.cone * 0.62;
      for (const b of this.world.buildings) {
        if (b.y + b.h < h.y - h.cone) continue;
        const d = Math.hypot(Math.max(0, Math.abs(h.x - b.x) - b.hx), Math.max(0, Math.abs(h.z - b.z) - b.hz));
        free = Math.min(free, Math.max(d * 0.94, 0.5));
      }
      info.set([h.code, h.rnd, h.id, free], i * 4);
    });
    g.setAttribute('place', new THREE.InstancedBufferAttribute(place, 4));
    g.setAttribute('tint', new THREE.InstancedBufferAttribute(tint, 4));
    g.setAttribute('info', new THREE.InstancedBufferAttribute(info, 4));
    g.instanceCount = n;
    const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    const p = attribute<'vec4'>('place', 'vec4');
    const t = attribute<'vec4'>('tint', 'vec4');
    const i = attribute<'vec4'>('info', 'vec4');
    const view = cameraViewMatrix.mul(vec4(p.xyz, 1)).xyz;
    const dist = length(view);
    const whole = this.standing(i.z as Float);
    // Far lamps stay a few pixels wide, so they do not vanish between pixels.
    const size = max(p.w, dist.mul(0.011)).mul(whole);
    const toward = view.normalize().mul(-0.35);
    mat.vertexNode = cameraProjectionMatrix.mul(vec4(view.add(toward).add(vec3(positionLocal.xy.mul(size), 0)), 1));
    const uv = varying(positionLocal.xy);
    const r = length(uv);
    const shape = pow(saturate(float(1).sub(r)), 3).mul(0.5).add(smoothstep(0.16, 0.02, r).mul(1.6));
    const seen = varying(blinkNode(i.x as Float, i.y as Float).mul(dist.mul(env.fogDensity).mul(-0.75).exp()).mul(p.w.div(size.max(0.001)).max(0.25)));
    mat.colorNode = varying(t.xyz).mul(shape).mul(seen);
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 20;
    return mesh;
  }

  /** 1 while a thing stands, 0 once it broke. */
  private standing(id: Float): Float {
    const at = int(id.add(0.5)).mul(2);
    return step(1e8, textureLoad(this.state.tex, ivec2(at.mod(128), at.div(128))).x) as Float;
  }

  /** Light that hangs in the wet air below street lamps. */
  private cones(s: Surfaces): THREE.Mesh {
    const list = this.halos.filter((h) => h.cone > 0);
    const g = new THREE.InstancedBufferGeometry();
    const shape = new THREE.CylinderGeometry(0.12, 1, 1, 24, 1, true);
    shape.translate(0, -0.5, 0);
    g.index = shape.index;
    g.setAttribute('position', shape.getAttribute('position'));
    g.setAttribute('normal', shape.getAttribute('normal'));
    const place = new Float32Array(list.length * 4);
    const info = new Float32Array(list.length * 4);
    list.forEach((h, i) => {
      place.set([h.x, h.y, h.z, h.cone], i * 4);
      info.set([h.code, h.rnd, h.id, 0], i * 4);
    });
    g.setAttribute('place', new THREE.InstancedBufferAttribute(place, 4));
    g.setAttribute('info', new THREE.InstancedBufferAttribute(info, 4));
    g.instanceCount = list.length;
    const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }));
    const p = attribute<'vec4'>('place', 'vec4');
    const i = attribute<'vec4'>('info', 'vec4');
    mat.positionNode = Fn(() => {
      const at = positionLocal.mul(vec3(i.w, p.w, i.w)).mul(this.standing(i.z as Float)).add(p.xyz);
      return at;
    })();
    const down = varying(positionLocal.y.negate());
    const mist = texture(s.noise, vec2(positionWorld.x.add(positionWorld.z).mul(0.05).add(env.time.mul(0.03)), positionWorld.y.mul(0.06).sub(env.time.mul(0.05)))).r;
    const edge = pow(softEdge(), 2.2);
    const fade = pow(saturate(float(1).sub(down)), 1.6);
    const dist = length(positionView);
    mat.colorNode = vec3(1, 0.55, 0.2).mul(edge).mul(fade).mul(mist.mul(0.8).add(0.4)).mul(varying(blinkNode(i.x as Float, i.y as Float))).mul(0.055).mul(dist.mul(env.fogDensity).negate().exp()).mul(smoothstep(1.5, 6, dist));
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 19;
    return mesh;
  }

  /** Weeds and long grass that bend in the wind and under the player's tracks. */
  private grass(s: Surfaces): void {
    const { world } = this;
    const r = new Rng(hashInt(world.seed, 31));
    const blade = new THREE.BufferGeometry();
    const pos: number[] = [];
    for (let i = 0; i < 9; i++) {
      const a = r.range(0, 6.28);
      const lean = r.range(0.05, 0.35);
      const h = r.range(0.35, 0.95);
      const w = r.range(0.01, 0.02);
      const x = r.range(-0.22, 0.22);
      const z = r.range(-0.22, 0.22);
      const c = Math.cos(a);
      const q = Math.sin(a);
      pos.push(x - w * c, 0, z - w * q, x + w * c, 0, z + w * q, x + q * lean, h, z - c * lean);
      pos.push(x + w * c, 0, z + w * q, x - w * c, 0, z - w * q, x + q * lean, h, z - c * lean);
    }
    blade.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const up = new Float32Array(pos.length);
    for (let i = 1; i < up.length; i += 3) up[i] = 1;
    blade.setAttribute('normal', new THREE.BufferAttribute(up, 3));

    const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
    const root = attribute<'vec4'>('root', 'vec4');
    const high = positionLocal.y.mul(root.w);
    const gust = sin(env.time.mul(1.7).add(root.x.mul(0.21)).add(root.z.mul(0.17))).mul(0.5).add(0.6).mul(env.gust.mul(0.5).add(0.25));
    const quick = sin(env.time.mul(7).add(root.x.mul(3.1)).add(root.z.mul(5.3))).mul(0.07);
    const away = root.xz.sub(env.tank.xz);
    const pressed = smoothstep(2.9, 1.7, length(away));
    const bend = high.mul(high).mul(gust.add(quick));
    mat.positionNode = vec3(
      positionLocal.x.mul(root.w).add(root.x).add(env.wind.x.mul(0.2).mul(bend)),
      root.y.add(high.mul(float(1).sub(pressed.mul(0.85)))),
      positionLocal.z.mul(root.w).add(root.z).add(env.wind.y.mul(0.2).mul(bend)),
    );
    const tone = varying(texture(s.noise, root.xz.mul(0.07), int(0) as never).g);
    mat.colorNode = mix(vec3(0.012, 0.018, 0.007), vec3(0.042, 0.036, 0.016), tone).mul(varying(positionLocal.y).mul(0.9).add(0.35));
    mat.roughnessNode = float(0.55);

    const tiles = new Map<string, number[]>();
    const plant = (x: number, z: number, size: number): void => {
      if (z > RIVER.z0 - 1 && z < RIVER.z1 + 1) return;
      const key = `${Math.floor(x / 50)},${Math.floor(z / 50)}`;
      const list = tiles.get(key) ?? [];
      tiles.set(key, list);
      list.push(x, world.terrain(x, z) - 0.02, z, size);
    };
    for (const b of world.blocks) {
      const soft = 'HPpRX'.includes(b.zone);
      const area = (b.x1 - b.x0) * (b.z1 - b.z0);
      const n = Math.round(area * (soft ? 0.42 : 0.035));
      for (let i = 0; i < n; i++) {
        const x = r.range(b.x0, b.x1);
        const z = r.range(b.z0, b.z1);
        if (world.buildings.some((o) => Math.abs(o.x - x) < o.hx + 0.2 && Math.abs(o.z - z) < o.hz + 0.2)) continue;
        plant(x, z, soft ? r.range(0.6, 1.25) : r.range(0.35, 0.8));
      }
      // Weeds along the kerbs.
      for (let t = 0; t < 1; t += 0.012) if (r.chance(0.35)) plant(b.x0 + (b.x1 - b.x0) * t, r.chance(0.5) ? b.z0 - 2.9 : b.z1 + 2.9, r.range(0.3, 0.75));
    }
    for (const [key, list] of tiles) {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', blade.getAttribute('position'));
      g.setAttribute('normal', blade.getAttribute('normal'));
      g.setAttribute('root', new THREE.InstancedBufferAttribute(new Float32Array(list), 4));
      g.instanceCount = list.length / 4;
      const [i, j] = key.split(',').map(Number) as [number, number];
      const center = new THREE.Vector3(i * 50 + 25, list[1]!, j * 50 + 25);
      g.boundingSphere = new THREE.Sphere(center, 40);
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.tiles.push({ mesh, x: center.x, z: center.z, r: 36, far: 85 });
    }
  }

  // ---- changes during a match ----

  /** Makes everything whole again for a new match in the same city. */
  renew(world: World): void {
    const old = this.world;
    this.world = world;
    this.ground.renew(world);
    for (const s of world.solids) this.state.mend(s.id);
    for (const b of world.buildings) {
      this.state.mend(world.solids.length + b.id);
      if (old.buildingState[b.id] === 3) this.ground.refresh(b.x, b.z, Math.max(b.hx, b.hz) + 3);
    }
  }

  get map(): MapId {
    return this.world.map;
  }

  get seed(): number {
    return this.world.seed;
  }

  /** Shows a broken thing. `late` skips the motion, for players who join later. */
  breakSolid(id: number, dx: number, dz: number, speed: number, burn: number, late = false): void {
    this.state.break(id, late ? env.time.value - 1000 : env.time.value, dx, dz, speed, burn);
  }

  mendSolid(id: number): void {
    this.state.mend(id);
  }

  /** Building damage in stages 1 and 2, then the collapse. */
  building(id: number, stage: number, dx = 0, dz = 0, late = false): void {
    const b = this.world.buildings[id]!;
    const at = late ? env.time.value - 1000 : env.time.value;
    const entry = this.world.solids.length + id;
    if (stage >= 3) {
      this.state.break(entry, at, dx, dz, 1.5);
      if (b.hollow) for (let i = b.first; i < b.first + b.count; i++) this.state.break(i, at, dx, dz, 1.5);
      this.ground.refresh(b.x, b.z, Math.max(b.hx, b.hz) + 3);
    } else if (!b.hollow) this.state.damage(entry, stage as 1 | 2, at);
  }

  update(camera: THREE.Camera): void {
    const { x, z } = camera.position;
    for (const t of this.tiles) t.mesh.visible = Math.hypot(t.x - x, t.z - z) - t.r < t.far;
    for (const l of this.lamps) l.source.power = (l.building >= 0 ? this.world.buildingState[l.building]! > 2 : this.world.state[l.solid]) ? 0 : l.power * blinkValue(l.code, l.rnd);
    this.state.flush();
  }
}

/** Fades a cone towards its outline. */
function softEdge(): Float {
  const toEye = positionView.negate().normalize();
  const n = varying(cameraViewMatrix.mul(vec4(normalLocal, 0)).xyz).normalize();
  return abs(n.dot(toEye)) as Float;
}

/** Shared look of everything that stands in the streets. */
export function propMaterial(s: Surfaces, store: StateStore): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  const moved = movingPieces(store);
  const surf = attribute<'vec4'>('surf', 'vec4');
  const code = floor(surf.z.mul(255 / 16).add(0.5));
  // Branches move with the wind until the tree falls.
  const p0 = attribute<'vec3'>('position', 'vec3');
  const piv = attribute<'vec4'>('piv', 'vec4');
  const up = max(p0.y.sub(piv.y).sub(1.5), 0);
  const sway = step(abs(code.sub(Blink.Sway)), 0.5).mul(up.mul(up)).mul(0.006).mul(env.gust.add(0.35));
  const wave = sin(env.time.mul(1.9).add(piv.x)).add(sin(env.time.mul(5.3).add(p0.x.mul(1.7)).add(p0.z)).mul(0.35)).add(1.1);
  mat.positionNode = moved.position.add(vec3(env.wind.x, 0, env.wind.y).mul(sway).mul(wave).mul(0.3));

  const { base, glow } = unpackColour();
  const kind = varying(code);
  const is = (n: number) => step(abs(kind.sub(n)), 0.5);
  const at = varying(p0);
  const n0 = abs(varying(attribute<'vec4'>('normal', 'vec4').xyz));
  const flat = n0.y.greaterThan(max(n0.x, n0.z)).select(at.xz, n0.x.greaterThan(n0.z).select(at.zy, at.xy));
  const tone = texture(s.noise, flat.mul(0.13));
  const fine = texture(s.noise, flat.mul(0.9));
  const runs = texture(s.noise, vec2(flat.x.mul(0.7), at.y.mul(0.05).add(env.time.mul(0.03)))).g;
  const brickN = texture(s.brick, flat.mul(vec2(1 / 1.5, 1)));
  const wallN = texture(s.concrete, flat.mul(0.35));
  const ribN = texture(s.metal, flat.mul(vec2(0.42, 0.42)));
  const brick = is(Skin.Brick);
  const concrete = is(Skin.Concrete);
  const metal = is(Skin.Metal);
  const wood = is(Skin.Wood);
  const relief = brickN.xy.mul(brick).add(wallN.xy.mul(concrete.mul(0.7).add(wood.mul(0.4)))).add(ribN.xy.mul(metal)).add(vec2(0.5).mul(float(1).sub(brick).sub(concrete.mul(0.7)).sub(wood.mul(0.4)).sub(metal))).mul(2).sub(1);
  const rust = smoothstep(0.55, 0.78, tone.g.mul(0.6).add(fine.g.mul(0.45))).mul(metal.mul(0.8).add(surf.y.greaterThan(0.7).select(0.3, 0)));
  const burn = moved.burn;
  let color: Vec3 = varying(base) as Vec3;
  color = color.mul(mix(float(1), brickN.w.mul(1.1).add(0.2), brick)) as Vec3;
  color = mix(color, vec3(0.1, 0.045, 0.02), rust) as Vec3;
  color = color.mul(tone.r.mul(0.45).add(0.68)).mul(float(1).sub(runs.mul(0.25).mul(float(1).sub(n0.y)))).mul(mix(float(1), fine.g.mul(0.7).add(0.55), wood.add(concrete))) as Vec3;
  color = mix(color, vec3(0.012, 0.011, 0.01).add(fine.g.mul(0.018)), burn) as Vec3;
  mat.colorNode = color;
  const top = smoothstep(0.6, 0.95, normalWorld.y);
  const wet = max(top.mul(0.55), smoothstep(0.5, 0.75, runs).mul(0.35));
  mat.roughnessNode = mix(varying(surf.x).add(rust.mul(0.35)), float(0.13), wet.mul(float(1).sub(burn.mul(0.7)))).add(fine.a.sub(0.5).mul(0.08)).clamp(0.04, 1);
  mat.metalnessNode = varying(surf.y).mul(float(1).sub(rust)).mul(float(1).sub(burn.mul(0.8)));
  const shine = varying(glow.mul(blinkNode(code as Float, surf.w as Float)));
  const embers = smoothstep(0.62, 0.82, tone.g.mul(0.5).add(fine.g.mul(0.6))).mul(burn).mul(smoothstep(0, 0.6, sin(env.time.mul(0.9).add(at.x.mul(3))).mul(0.2).add(0.6)));
  mat.emissiveNode = varying(base).mul(shine).mul(float(1).sub(burn)).add(vec3(1.3, 0.24, 0.03).mul(embers).mul(0.8));
  const side = n0.x.greaterThan(n0.z).select(vec3(0, 0, 1), vec3(1, 0, 0));
  const n = normalWorld.add(side.mul(relief.x.mul(0.8))).add(vec3(0, 1, 0).mul(relief.y.mul(0.8)).mul(float(1).sub(n0.y))).normalize();
  mat.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  return mat;
}

/** Where the highway roof keeps the rain off. */
export function sheltered(world: World, x: number, y: number, z: number): boolean {
  if (Math.abs(x - HIGHWAY.x) < HIGHWAY.half && y < HIGHWAY.y - 1.5 && z > -200 && z < 204) return true;
  return world.buildings.some((b) => b.hollow && world.buildingState[b.id]! < 3 && Math.abs(b.x - x) < b.hx && Math.abs(b.z - z) < b.hz && y < b.y + b.h);
}

