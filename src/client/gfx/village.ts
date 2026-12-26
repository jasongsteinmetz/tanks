// Puts the village on screen: houses, bridge, walls, fields, vehicles and the forest around it.

import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, float, Fn, mix, normalLocal, positionLocal, positionWorld, sin, smoothstep, texture, varying, vec3, vec4 } from 'three/tsl';
import { hashInt, lerp, Rng, smoothstep as ease } from '../../shared/math.ts';
import { type Building, Kind, type Solid, Style, within, type World } from '../../shared/world.ts';
import { BRIDGE, lineDistance, Look, lookOf, STREAM_LINE, Wood } from '../../shared/village.ts';
import { ARMS, armCell, boardCell, Boards, NAMES, nameCell, PLACE, SHOPS, TRADES, tradeCell } from './boards.ts';
import { env } from './env.ts';
import { snowed } from './cover.ts';
import { FaceBins } from './facade.ts';
import { buildFine, buildRail, type Extras } from './fine.ts';
import { Blink } from './geo.ts';
import { buildChurch, buildHouse, buildSteeple, dress, type Front, looseWall, Mason } from './houses.ts';
import type { Lights } from './lights.ts';
import { Panes } from './panes.ts';
import { Move, PieceBins, type Template } from './pieces.ts';
import * as models from './rural.ts';
import { propMaterial, Scenery } from './scenery.ts';
import type { Surfaces } from './textures.ts';
import { timberLayout, timberMaterial, Wall } from './timber.ts';
import { VillageGround } from './villageground.ts';

const CARS = [0x1c1f22, 0x3a1614, 0x20302a, 0x2a3442, 0x59503c, 0x101113];
const LORRIES = [0x4a4a34, 0x5d553a, 0x34392e, 0x3d4246];
const VANS = [0xa89a78, 0x7d8a86, 0x8a7650];
const WAGONS = [0x4e2318, 0x3b2a1e, 0x47382a];
const DRUMS = [0x3a3d2c, 0x4a2219, 0x30363a];
const LAMPLIGHT = 0xffa04a;
const EVENING = 0xff961c;

export class Village extends Scenery {
  readonly ground: VillageGround;
  protected readonly panes = new Panes(timberLayout);
  /** Shutters, sills and beam ends of intact houses. */
  protected readonly trim = new FaceBins(true, this.panes);

  constructor(world: World, s: Surfaces, lights: Lights) {
    super(world, s, lights);
    this.ground = this.land(world, s);
    this.group.add(this.ground.group);

    const walls = new FaceBins(true, this.panes);
    const pieces = new PieceBins();
    const boards = new Boards();
    this.buildings(walls, pieces, boards);
    this.landmarks(walls, pieces);
    this.solids(walls, pieces, boards);
    this.rubble(pieces);
    this.panes.finish();
    const timber = timberMaterial(s, this.state, this.panes);
    this.show(walls.build(timber), 620);
    this.show(this.trim.build(timber), 150);
    const props = pieces.build(propMaterial(s, this.state));
    this.show(props.large, 330);
    this.show(props.near, 75);
    this.group.add(boards.build(s, this.state), this.glow(), this.cones(s));
    this.forest();
    this.meadow();
  }

  private readonly get = (key: string, make: () => Template): Template => this.template(key, make);

  protected land(world: World, s: Surfaces): VillageGround {
    return new VillageGround(world, s);
  }

  /** What only this place has. */
  protected landmarks(walls: FaceBins, pieces: PieceBins): void {
    this.bridge(walls);
    this.railway(walls, pieces);
  }

  /** Beyond the map: 1 where the forest stands, 0 where something else goes on. */
  protected wooded(x: number, z: number): number {
    return ease(9, 20, lineDistance(STREAM_LINE, x, z));
  }

  /** True where the land beyond the map stays level when no forest stands there. */
  protected get level(): boolean {
    return false;
  }

  /** Sides that stand against the next house, or nothing when houses stand apart. */
  protected blind(_b: Building): readonly boolean[] | undefined {
    return undefined;
  }

  /** True where houses have shops. */
  protected busy(b: Building): boolean {
    return b.style === Style.Townhouse && Math.hypot(b.x, b.z) < 130;
  }

  // ---- buildings ----

  private buildings(walls: FaceBins, pieces: PieceBins, boards: Boards): void {
    const { world, state } = this;
    const shops = new Rng(hashInt(world.seed, 520)).shuffle(SHOPS.map((_, i) => i));
    let next = 0;
    for (const b of world.buildings) {
      const entry = world.solids.length + b.id;
      state.define(entry, b.y, b.hollow ? Move.Shatter : b.style === Style.Steeple ? Move.Tower : Move.Module);
      if (b.hollow) for (let i = b.first; i < b.first + b.count; i++) state.define(i, b.y, Move.Shatter);
      if (b.style === Style.Church) {
        buildChurch(walls, world, b);
        continue;
      }
      if (b.style === Style.Steeple) {
        buildSteeple(walls, world, b);
        continue;
      }
      if (b.look) {
        const extras = buildFine(walls, this.trim, world, b, this.blind(b) ?? [false, false, false, false]);
        this.shine(extras.lamps, 0, b.id, entry);
        for (const s of extras.signs) boards.hang(entry, ...s.at, s.yaw, 0.8, tradeCell(b.look % TRADES.length));
        continue;
      }
      const { lit, front } = buildHouse(walls, world, b, this.blind(b), this.trim);
      dress(walls, world, b);
      const r = new Rng(hashInt(b.seed, 909));
      // By day nobody needs a lamp.
      if (env.day.value) lit.length = 0;
      for (const w of lit) {
        const rnd = r.range(0.35, 1);
        const source = this.lights.add(w.x + w.nx * 0.7, w.y - 0.2, w.z + w.nz * 0.7, LAMPLIGHT, 0, 11);
        this.lamps.push({ solid: Math.max(0, w.solid), building: w.solid < 0 ? w.building : -1, source, code: Blink.Neon, rnd, power: 16, behind: true });
      }
      if (!env.day.value && b.hollow && b.wear < 2 && r.chance(0.5)) {
        // An oil lamp still burns inside.
        const y = b.y + (b.style === Style.Barn ? b.eaves - 0.3 : b.eaves > 4.5 ? b.eaves / Math.round(b.eaves / 2.75) - 0.25 : 2.7);
        const rnd = r.range(0.3, 1);
        pieces.place(this.get('oil', () => models.oilLamp()), new THREE.Matrix4().makeTranslation(b.x, y, b.z), entry, 0, rnd);
        const source = this.lights.add(b.x, y - 0.95, b.z, LAMPLIGHT, 0, 14);
        this.lamps.push({ solid: 0, building: b.id, source, code: Blink.Neon, rnd, power: 20 });
        this.halos.push({ x: b.x, y: y - 0.76, z: b.z, size: 0.7, color: LAMPLIGHT, power: 0.6, code: Blink.Neon, rnd, id: entry, cone: 0 });
      }
      if (front.width) {
        const name = this.nameOf(front);
        if (name >= 0) this.board(boards, front, nameCell(name), r);
        else if (this.busy(b) && r.chance(0.85)) this.board(boards, front, boardCell(shops[next++ % shops.length]!), r);
      }
    }
  }

  /** Lamps on a building, which go out when it falls. */
  protected shine(lamps: Extras['lamps'], solid: number, building: number, entry: number): void {
    if (env.day.value) return;
    for (const { at: [x, y, z], power, range, halo } of lamps) {
      const rnd = ((Math.abs(x * 7.3 + z * 3.1) * 10) % 10) / 10;
      const source = this.lights.add(x, y, z, EVENING, 0, range);
      this.lamps.push({ solid, building, source, code: Blink.Steady, rnd, power: env.dusk.value ? power : power * 0.7 });
      if (halo) this.halos.push({ x, y, z, size: halo, color: EVENING, power: 1, code: Blink.Steady, rnd, id: entry, cone: 0 });
    }
  }

  /** Name of a building that everybody knows, or -1. */
  protected nameOf({ building: b }: Front): number {
    const name = (n: (typeof NAMES)[number]): number => NAMES.indexOf(n);
    switch (b.style) {
      case Style.Hall: return name('Rathaus');
      case Style.Mill: return name('Mühle');
      case Style.Halt: return name('Krähenfurt');
      case Style.Inn: return b.z < 0 ? name('Gasthof zum Raben') : name('Schule');
      case Style.Townhouse: return Math.hypot(b.x, b.z) > 250 ? name('Gutshof') : -1;
      default: return -1;
    }
  }

  private board(boards: Boards, f: Front, cell: readonly [number, number, number, number], r: Rng): void {
    const w = Math.min(3.6, f.width * 0.42);
    const [sin, cos] = [Math.sin(f.yaw), Math.cos(f.yaw)];
    const inn = f.building.style === Style.Inn && f.building.z < 0;
    boards.add(f.id, f.x, f.y, f.z, f.yaw, w, w / 4, cell, false, r.range(-0.02, 0.02));
    if (!inn && (f.building.style !== Style.Townhouse || r.chance(0.4))) return;
    // Trade sign on an arm at one end of the front.
    const along = (r.chance(0.5) ? 1 : -1) * f.width * 0.32;
    boards.hang(f.id, f.x + cos * along, f.y + 0.75, f.z - sin * along, f.yaw, 0.95, tradeCell(inn ? TRADES.indexOf('raven') : r.int(TRADES.length)));
  }

  // ---- stone, rails and rubble ----

  /** Old stone bridge on low arches. */
  private bridge(f: FaceBins): void {
    const { half, reach, rise } = BRIDGE;
    const m = new Mason(f, { x: 0, y: 0, z: 0, sin: 0, cos: 1 }, 0.4, new Rng(12));
    const id = this.rubbleEntry;
    const deck = (z: number): number => rise * (1 - Math.abs(z) / reach) + 0.02;
    const slab = (z0: number, z1: number, b0: number, b1: number, x0: number, x1: number, t0: number, t1: number, kind: number): void => {
      m.block(id, [[x1, b1, z1], [x1, b0, z0], [x1, t0, z0], [x1, t1, z1]], [[x0, b1, z1], [x0, b0, z0], [x0, t0, z0], [x0, t1, z1]], [kind, kind, kind]);
    };
    const under = (z: number): number => deck(z) - 0.05;
    for (const [a, b] of [[-9.6, -6.1], [-4.3, -0.9], [0.9, 4.3], [6.1, 9.6]] as const) {
      const mid = (a + b) / 2;
      const arch = (z: number): number => -1.75 + (deck(mid) - 0.5 + 1.75) * Math.sqrt(Math.max(0, 1 - ((z - mid) / ((b - a) / 2)) ** 2));
      for (let i = 0; i < 10; i++) {
        const z0 = a + ((b - a) * i) / 10;
        const z1 = a + ((b - a) * (i + 1)) / 10;
        slab(z0, z1, arch(z0), arch(z1), -half + 0.05, half - 0.05, under(z0), under(z1), Wall.Rough);
        // Ring of cut stones around the arch.
        for (const s of [-1, 1]) slab(z0, z1, arch(z0), arch(z1), s > 0 ? half - 0.05 : -half - 0.06, s > 0 ? half + 0.06 : -half + 0.05, arch(z0) + 0.36, arch(z1) + 0.36, Wall.Ashlar);
      }
    }
    for (const [a, b] of [[-12.5, -9.6], [-6.1, -4.3], [-0.9, 0.9], [4.3, 6.1], [9.6, 12.5]] as const) {
      slab(a, (a + b) / 2, -2.6, -2.6, -half + 0.05, half - 0.05, under(a), under((a + b) / 2), Wall.Rough);
      slab((a + b) / 2, b, -2.6, -2.6, -half + 0.05, half - 0.05, under((a + b) / 2), under(b), Wall.Rough);
      if (Math.abs(a + b) > 12) continue;
      // Pointed piers that part the water.
      for (const s of [-1, 1]) {
        const x = s * half;
        const tip = s * (half + 0.9);
        const [zl, zr] = s > 0 ? [b, a] : [a, b];
        const mid = (a + b) / 2;
        for (const [p, q] of [[[x, zl], [tip, mid]], [[tip, mid], [x, zr]]] as const) {
          m.block(id, [[p[0], -2.6, p[1]], [q[0], -2.6, q[1]], [q[0], -0.7, q[1]], [p[0], -0.7, p[1]]], [[x, -2.6, p[1]], [x, -2.6, q[1]], [x, -0.1, q[1]], [x, -0.1, p[1]]], [Wall.Ashlar, -1, Wall.Ashlar]);
        }
      }
    }
    for (const p of this.world.solids) {
      if (p.kind !== Kind.Parapet) continue;
      const [z0, z1] = [p.z - p.hz, p.z + p.hz];
      slab(z0, z1, deck(z0) - 0.3, deck(z1) - 0.3, p.x - 0.22, p.x + 0.22, deck(z0) + 0.92, deck(z1) + 0.92, Wall.Rough);
      slab(z0, z1, deck(z0) + 0.92, deck(z1) + 0.92, p.x - 0.31, p.x + 0.31, deck(z0) + 1.08, deck(z1) + 1.08, Wall.Ashlar);
    }
  }

  /** Track across the north-east, with tunnels where it leaves the map. */
  private railway(f: FaceBins, pieces: PieceBins): void {
    const { world } = this;
    const rail = world.paths.find((p) => p.surface === 'rail')!;
    const t = this.get('track', () => models.track());
    const m = new THREE.Matrix4();
    const e = new THREE.Euler();
    const { points } = rail;
    for (let i = 1; i < points.length; i++) {
      const [ax, az] = points[i - 1]!;
      const [bx, bz] = points[i]!;
      const [ya, yb] = [world.plan.height(ax, az), world.plan.height(bx, bz)];
      const len = Math.hypot(bx - ax, bz - az);
      m.makeRotationFromEuler(e.set(-Math.atan2(yb - ya, len), Math.atan2(bx - ax, bz - az), 0, 'YXZ')).scale(new THREE.Vector3(1, 1, (len + 0.06) / 3)).setPosition((ax + bx) / 2, (ya + yb) / 2, (az + bz) / 2);
      pieces.place(t, m, this.rubbleEntry, 0, (i * 0.37) % 1);
    }
    for (const [i, k] of [[0, 1], [points.length - 1, points.length - 2]] as const) {
      const [x, z] = points[i]!;
      const [nx, nz] = points[k]!;
      const yaw = Math.abs(x) > Math.abs(z) ? (x > 0 ? -Math.PI / 2 : Math.PI / 2) : z > 0 ? Math.PI : 0;
      const at = Math.abs(x) > Math.abs(z) ? { x: Math.sign(x) * (world.half - 0.6), z: lerp(z, nz, (Math.abs(x) - world.half + 0.6) / Math.abs(x - nx)) } : { x: lerp(x, nx, (Math.abs(z) - world.half + 0.6) / Math.abs(z - nz)), z: Math.sign(z) * (world.half - 0.6) };
      const p = new Mason(f, { ...at, y: world.plan.height(at.x, at.z), sin: Math.sin(yaw), cos: Math.cos(yaw) }, 0.2, new Rng(3));
      const id = this.rubbleEntry;
      for (const s of [-1, 1]) p.box(id, s > 0 ? 2.4 : -5, s > 0 ? 5 : -2.4, -1, 5.4, -3, 0.5, Wall.Ashlar);
      p.box(id, -5, 5, 5.4, 7.6, -3, 0.5, Wall.Ashlar);
      p.box(id, -5.4, 5.4, 7.6, 8, -3.2, 0.8, Wall.Ashlar);
      p.box(id, -2.4, 2.4, -1, 5.4, -3, -2.6, Wall.Beam);
      for (const s of [-1, 1]) p.box(id, s > 0 ? 1.4 : -2.4, s > 0 ? 2.4 : -1.4, 4.5, 5.4, -2.9, 0.3, Wall.Ashlar);
    }
  }

  /** Stones, bricks, beams and tiles on the heaps and along the walls. */
  private rubble(pieces: PieceBins): void {
    const { world } = this;
    const r = new Rng(hashInt(world.seed, 77));
    const kinds = Array.from({ length: 8 }, (_, i) => models.debris(i));
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const drop = (x: number, z: number, size: number, sink: number, kind = r.int(8)): void => {
      const beam = kind === 5 || kind === 6;
      if (world.plan.wet(x, world.plan.height(x, z), z)) return;
      q.setFromEuler(new THREE.Euler(r.range(-0.6, 0.6) * (beam ? 0.5 : 1), r.range(0, 6.3), r.range(-0.6, 0.6)));
      const k = beam ? r.range(0.7, 1.2) : size;
      m.compose(new THREE.Vector3(x, world.terrain(x, z) - sink * size, z), q, new THREE.Vector3(k, k, k));
      pieces.place(kinds[kind]!, m, this.rubbleEntry, 0, r.next(), size < 0.8 && !beam);
    };
    for (const h of world.mounds) {
      if (h.building >= 0) continue;
      const n = Math.round(h.hx * h.hz * 1.5);
      for (let i = 0; i < n; i++) {
        const [a, b] = [r.range(-1, 1) * h.hx, r.range(-1, 1) * h.hz];
        drop(h.x + a * h.cos + b * h.sin, h.z - a * h.sin + b * h.cos, r.chance(0.14) ? r.range(0.9, 1.6) : r.range(0.35, 0.9), 0.1);
      }
    }
    for (const b of world.buildings) {
      const n = [2, 6, 14][b.wear]!;
      for (let i = 0; i < n; i++) {
        const along = r.range(-1, 1);
        const out = r.range(0.3, 1.7);
        let [u, v] = r.chance(0.5) ? [along * b.hx, (r.chance(0.5) ? 1 : -1) * (b.hz + out)] : [(r.chance(0.5) ? 1 : -1) * (b.hx + out), along * b.hz];
        // Burnt-out houses are full of it.
        if (b.wear === 2 && i % 2) [u, v] = [r.range(-0.8, 0.8) * b.hx, r.range(-0.8, 0.8) * b.hz];
        const [x, z] = [b.x + u * b.cos + v * b.sin, b.z - u * b.sin + v * b.cos];
        drop(x, z, r.range(0.2, 0.55), 0.08, b.wear ? r.int(8) : r.pick([0, 1, 7]));
      }
    }
    // Mud and stones thrown out of the shell holes.
    for (const h of world.holes) for (let i = 0; i < 5; i++) {
      const a = r.range(0, 6.28);
      drop(h.x + Math.sin(a) * h.r * r.range(0.8, 1.6), h.z + Math.cos(a) * h.r * r.range(0.8, 1.6), r.range(0.15, 0.4), 0.15, r.int(3));
    }
  }

  // ---- everything else that stands around ----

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
      const turned = (scale: number, up = scale): THREE.Matrix4 => m.makeRotationY(s.yaw).scale(new THREE.Vector3(scale, up, scale)).setPosition(s.x, y, s.z);
      const put = (key: string, make: () => Template, move: Move, paint = 0, scale = 1, up = scale): void => {
        state.define(s.id, y, move);
        pieces.place(get(key, make), turned(scale, up), s.id, paint, rnd);
      };
      switch (s.kind) {
        case Kind.Brick:
          state.define(s.id, y, Move.Shatter);
          looseWall(walls, s, y, look === Look.Ruin ? pick([Wall.Plaster, Wall.Brick, Wall.Stone, Wall.Frame]) : look === Look.StoneWall ? Wall.Rough : pick([Wall.Rough, Wall.Rough, Wall.Brick]), look === Look.Ruin ? 1 : 0);
          break;
        case Kind.Car:
          put(`car${look}`, () => models.oldCar(look), Move.Crumple, pick(CARS));
          break;
        case Kind.Van:
          put(`lorry${look}`, () => models.lorry(look), Move.Crumple, pick(look === 2 ? VANS : LORRIES));
          break;
        case Kind.Container:
          this.townWall(s, y, walls);
          break;
        case Kind.Tanker:
          put('fuel', () => models.fuelLorry(), Move.Crumple, pick(LORRIES));
          break;
        case Kind.Pump:
          put('drums', () => models.drums(), Move.Topple, pick(DRUMS));
          break;
        case Kind.Cart:
          put(`cart${look}`, () => models.cart(look), Move.Crumple);
          break;
        case Kind.Freight:
          put(`wagon${look}`, () => models.wagon(look), Move.Still, pick(WAGONS));
          break;
        case Kind.Lamp:
          put('lamp', () => models.gasLamp(), Move.Topple);
          if (!env.day.value) this.lamp(s, s.x, y + 3.6, s.z, LAMPLIGHT, 85, 21, Blink.Lamp, rnd, 1.15, 3.6);
          break;
        case Kind.Signal:
          put(`pole${s.id}`, () => models.telegraph(wires.get(s.id) ?? []), Move.Topple);
          break;
        case Kind.Tree: {
          const n = spare % [4, 5, 3, 2, 2][look]!;
          const k = (s.y1 - y) / models.TREE_HEIGHT[look]!;
          put(`tree${look}/${n}`, () => models.tree(look, n), Move.Topple, 0, look === Wood.Poplar ? 1 : k, k);
          break;
        }
        case Kind.Hay:
          put(`hay${spare % 3}`, () => models.haystack(spare % 3), Move.Crumple, 0, s.hx, (s.y1 - y) / 2);
          break;
        case Kind.Fence:
          if (look === Look.Posts) {
            state.define(s.id, y, Move.Shatter);
            const near = (dz: number): boolean => !world.solids.some((o) => o !== s && o.kind === Kind.Fence && lookOf(o) === Look.Posts && Math.hypot(o.x - (s.x + s.sin * dz), o.z - (s.z + s.cos * dz)) < o.hz + 0.6);
            buildRail(walls, s.id, s, y, (x, z) => world.plan.height(x, z), near(-s.hz), near(s.hz));
            break;
          }
          this.fence(s, y, look, pieces, m, rnd);
          break;
        case Kind.Shelter:
          put(`stall${spare % 2}`, () => models.stall(spare % 2), Move.Crumple);
          break;
        case Kind.Barrier:
          put('logs', () => models.logs(), Move.Crumple);
          break;
        case Kind.Hedgehog:
          put('hedgehog', () => models.hedgehog(), Move.Topple);
          break;
        case Kind.Sandbag: {
          state.define(s.id, y, Move.Shatter);
          m.makeRotationY(s.yaw + (s.hx > s.hz ? 0 : Math.PI / 2)).setPosition(s.x, y, s.z);
          pieces.place(get('sandbags', () => models.sandbags()), m, s.id, 0, rnd);
          break;
        }
        case Kind.Column:
          put(`column${look}`, () => (look === Look.Fountain ? models.fountain() : look === Look.Memorial ? models.memorial() : models.well()), Move.Shatter);
          break;
        case Kind.Sign: {
          put(`post${look}`, () => models.signpost(look), Move.Topple);
          if (look === 0) boards.add(s.id, s.x + s.sin * 0.035, y + 2.08, s.z + s.cos * 0.035, s.yaw, 1.18, 0.78, PLACE);
          else for (let i = 0; i < 3; i++) {
            // The arms point the same way as on the model.
            const a = s.yaw + [0.3, 2.2, 4.4][i]!;
            boards.add(s.id, s.x + Math.sin(a) * 0.56, y + 2.62 - i * 0.24, s.z + Math.cos(a) * 0.56, a + Math.PI / 2, 0.98, 0.18, armCell((spare + i) % ARMS.length), true);
          }
          break;
        }
      }
    }
  }

  protected townWall(_s: Solid, _y: number, _walls: FaceBins): void {}

  private fence(s: Solid, y: number, look: number, pieces: PieceBins, m: THREE.Matrix4, rnd: number): void {
    this.state.define(s.id, y, Move.Topple);
    if (look === Look.Graves) {
      m.makeRotationY(s.yaw).setPosition(s.x, y, s.z);
      pieces.place(this.get(`graves${s.variant % 5}`, () => models.graves(s.variant % 5)), m, s.id, 0, rnd);
      return;
    }
    const alongX = s.hx > s.hz;
    const half = Math.max(s.hx, s.hz);
    const n = Math.max(1, Math.round(half));
    const yaw = s.yaw + (alongX ? 0 : Math.PI / 2);
    for (let i = 0; i < n; i++) {
      const at = -half + ((half * 2) * (i + 0.5)) / n;
      const [x, z] = [s.x + Math.cos(yaw) * at, s.z - Math.sin(yaw) * at];
      m.makeRotationY(yaw).scale(new THREE.Vector3(half / n, 1, 1)).setPosition(x, this.world.plan.height(x, z), z);
      pieces.place(this.get(`fence${look}`, () => models.fence(look)), m, s.id, 0, rnd);
    }
  }

  // ---- forest and meadow ----

  /** Wooded slope that closes the map. The stream leaves through a gap in it. */
  private forest(): void {
    const { world, surfaces: s } = this;
    const open = (x: number, z: number): number => this.wooded(x, z);
    const more = world.half - 292;
    const steps = [289.6, 291.6, 293.4, 296, 301, 312, 334, 372].map((v) => v + more);
    const rise = [-0.8, 0.5, 3.1, 4.6, 6, 8, 9.5, 11] as const;
    const pos: number[] = [];
    const corner = (side: number, along: number, k: number): [number, number, number] => {
      const out = steps[k]!;
      // Corners of the square stretch outwards with the slope.
      const a = along * out;
      const [x, z] = ([[a, -out], [out, a], [-a, out], [-out, -a]] as const)[side]!;
      const wave = Math.sin(x * 0.13) * 0.5 + Math.sin(z * 0.17 + x * 0.05) * 0.5;
      const base = world.plan.height(x, z);
      return [x, base + rise[k]! * lerp(1, open(x, z), k < 5 || this.level ? 1 : 0) + (k > 1 ? wave * 0.7 : 0), z];
    };
    const n = 150;
    for (let side = 0; side < 4; side++) {
      for (let i = 0; i < n; i++) {
        const [a, b] = [-1 + (2 * i) / n, -1 + (2 * (i + 1)) / n];
        for (let k = 0; k < steps.length - 1; k++) {
          const [p, q, u, v] = [corner(side, a, k), corner(side, b, k), corner(side, b, k + 1), corner(side, a, k + 1)];
          pos.push(...p, ...q, ...u, ...p, ...u, ...v);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
    const flat = positionWorld.xz;
    const noise = texture(s.noise, flat.mul(0.09).add(positionWorld.y.mul(0.07)));
    const fine = texture(s.noise, flat.mul(0.43).add(positionWorld.y.mul(0.31)));
    mat.colorNode = mix(vec3(0.045, 0.034, 0.024), vec3(0.022, 0.028, 0.012), smoothstep(0.4, 0.62, noise.g)).mul(fine.g.mul(0.9).add(0.4));
    mat.roughnessNode = float(0.95);
    const bank = new THREE.Mesh(g, mat);
    bank.receiveShadow = true;
    bank.frustumCulled = false;
    this.group.add(bank);

    // Trees stand close at the edge and thin out where nobody can look.
    const shapes = [0, 1, 2].map((i) => fir(i));
    const wood = firMaterial();
    const lists = new Map<string, number[]>();
    const r = new Rng(808);
    for (let side = 0; side < 4; side++) {
      for (const [from, gap] of [[293.6, 4], [297.5, 4.4], [303, 5], [311, 6], [322, 8], [338, 10]] as const) {
        const out = from + more;
        for (let along = -out; along < out; along += gap * r.range(0.7, 1.3)) {
          const o = out + r.range(-1, 1.6);
          const [x, z] = ([[along, -o], [o, along], [-along, o], [-o, -along]] as const)[side]!;
          if (this.wooded(x, z) < 0.05 || world.paths.some((p) => p.surface === 'rail' && lineDistance(p.points, x, z) < 6)) continue;
          let k = 0;
          while (k < steps.length - 2 && steps[k + 1]! < o) k++;
          const y = world.plan.height(x, z) + lerp(rise[k]!, rise[k + 1]!, (o - steps[k]!) / (steps[k + 1]! - steps[k]!)) * open(x, z);
          const part = Math.floor(along / 75);
          // One kind of tree for each stretch makes one draw of it instead of three.
          const key = `${side},${part},${(part + 99) % 3}`;
          const list = lists.get(key) ?? [];
          lists.set(key, list);
          list.push(x, y - 0.6, z, r.range(0.75, 1.45), r.range(0, 6.28));
        }
      }
    }
    for (const [key, list] of lists) {
      const shape = shapes[Number(key.split(',')[2])]!;
      const count = list.length / 5;
      const geo = new THREE.InstancedBufferGeometry();
      geo.setAttribute('position', shape.getAttribute('position'));
      geo.setAttribute('normal', shape.getAttribute('normal'));
      const root = new Float32Array(count * 4);
      const turn = new Float32Array(count);
      const box = new THREE.Box3();
      for (let i = 0; i < count; i++) {
        root.set(list.slice(i * 5, i * 5 + 4), i * 4);
        turn[i] = list[i * 5 + 4]!;
        box.expandByPoint(new THREE.Vector3(list[i * 5], list[i * 5 + 1]! + 7, list[i * 5 + 2]));
      }
      geo.setAttribute('root', new THREE.InstancedBufferAttribute(root, 4));
      geo.setAttribute('turn', new THREE.InstancedBufferAttribute(turn, 1));
      geo.instanceCount = count;
      geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      geo.boundingSphere.radius += 14;
      const mesh = new THREE.Mesh(geo, wood);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  /** Long grass on the meadows, short stalks on the stubble. */
  private meadow(): void {
    const { world, ground } = this;
    const r = new Rng(hashInt(world.seed, 31));
    const bare = world.patches.filter((p) => p.cover === 'plough' || p.cover === 'stubble');
    this.grass(r, (plant) => {
      for (let i = 0; i < 92000 * (world.half / 292) ** 2; i++) {
        const x = r.range(-world.half, world.half);
        const z = r.range(-world.half, world.half);
        const size = r.range(0.45, 1.1) * (r.chance(0.12) ? 1.35 : 1);
        if (ground.wetness(x, z) > 0.45 || ground.rubble(x, z) > 0.4) continue;
        const field = bare.find((p) => within(p, x, z));
        if (field?.cover === 'plough') continue;
        const y = world.plan.height(x, z);
        if (world.plan.wet(x, y - 0.15, z)) continue;
        plant(x, z, field ? 0.34 : size);
      }
    });
  }
}

/** One tree of the forest around the map: fewer boughs than those on it. */
function fir(seed: number): THREE.BufferGeometry {
  const r = new Rng(hashInt(seed, 6060));
  const pos: number[] = [];
  const levels = 9;
  for (let i = 0; i < levels; i++) {
    const t = i / levels;
    const y = 1.4 + t * 11;
    const len = 2.9 * (1 - t) ** 0.85 + 0.35;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + i * 1.1 + r.range(-0.25, 0.25);
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const l = len * r.range(0.72, 1.15);
      const p = (along: number, side: number, dy: number): number[] => [c * along - s * side, y + dy, s * along + c * side];
      const top = p(0, 0, 0.9);
      const tip = p(l, 0, -l * 0.34);
      pos.push(...top, ...p(l * 0.6, l * 0.42, -l * 0.3), ...tip, ...top, ...tip, ...p(l * 0.6, -l * 0.42, -l * 0.3));
    }
  }
  for (let i = 0; i < 4; i++) {
    const [a, b] = [(i / 4) * 6.283, ((i + 1) / 4) * 6.283];
    pos.push(Math.cos(a) * 0.2, -0.5, Math.sin(a) * 0.2, 0, 6, 0, Math.cos(b) * 0.2, -0.5, Math.sin(b) * 0.2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function firMaterial(): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const root = attribute<'vec4'>('root', 'vec4');
  const turn = attribute<'float'>('turn', 'float');
  const c = turn.cos();
  const s = turn.sin();
  mat.positionNode = Fn(() => {
    const p = positionLocal.toVar();
    const n = normalLocal.toVar();
    p.assign(vec3(p.x.mul(c).add(p.z.mul(s)), p.y, p.z.mul(c).sub(p.x.mul(s))).mul(root.w));
    normalLocal.assign(vec3(n.x.mul(c).add(n.z.mul(s)), n.y, n.z.mul(c).sub(n.x.mul(s))));
    const sway = sin(env.time.mul(1.3).add(root.x.mul(0.3)).add(root.z.mul(0.2))).add(1.2).mul(p.y.mul(p.y)).mul(0.0016).mul(env.gust.add(0.3));
    return p.add(root.xyz).add(vec3(env.wind.x, 0, env.wind.y).mul(sway).mul(0.3));
  })();
  const tone = varying(turn.mul(7.3).fract());
  const high = varying(positionLocal.y);
  mat.colorNode = mix(vec3(0.011, 0.017, 0.009), vec3(0.02, 0.028, 0.013), tone).mul(high.mul(0.05).add(0.5));
  mat.roughnessNode = float(0.9);
  snowed(mat, varying(normalLocal.y).mul(0.6).add(0.35) as THREE.Node<'float'>, tone as THREE.Node<'float'>, 0.8);
  // Boughs are thin, so both sides take light from above.
  mat.normalNode = cameraViewMatrix.mul(vec4(varying(normalLocal).mul(vec3(1, 0.6, 1)).add(vec3(0, 0.45, 0)).normalize(), 0)).xyz.normalize();
  return mat;
}
