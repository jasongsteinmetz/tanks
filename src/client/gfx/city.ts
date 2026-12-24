// Puts the whole city on screen.

import * as THREE from 'three/webgpu';
import { RIVER } from '../../shared/city.ts';
import { hashInt, Rng } from '../../shared/math.ts';
import { Kind, type Solid, Style, type World } from '../../shared/world.ts';
import { fallingBuilding, massBuilding, matrixOf, ruinedEdge, shellTemplate } from './buildings.ts';
import { Face, FaceBins, facadeLayout, facadeMaterial } from './facade.ts';
import { type Broken, Panes } from './panes.ts';
import { Blink } from './geo.ts';
import { CityGround } from './cityground.ts';
import { env } from './env.ts';
import type { Ground } from './ground.ts';
import type { Lights } from './lights.ts';
import { Move, PieceBins, type Template } from './pieces.ts';
import { propMaterial, Scenery } from './scenery.ts';
import * as models from './templates.ts';
import type { Surfaces } from './textures.ts';

const CAR_PAINT = [0x23262b, 0x5e6266, 0x7b7d7e, 0x4a0f0d, 0x10233f, 0x1b3326, 0x5c4a2a, 0x8a8478];
const BRICKS = [0x6a4030, 0x58392e, 0x74553f, 0x4e3a34, 0x7a6a56, 0x5b4a40];
const SHEETS = [0x5f6b6c, 0x54615a, 0x6e5a48, 0x4d565e];
const BOXES = [0x6a2f1c, 0x22445c, 0x3d5236, 0x6b5a20, 0x4b4e52];

export class City extends Scenery {
  readonly ground: Ground;
  protected readonly panes = new Panes(facadeLayout);
  /** Wall panels with glass in them. */
  private readonly glazed: { id: number; w: Broken }[] = [];

  constructor(world: World, s: Surfaces, lights: Lights) {
    super(world, s, lights);
    this.ground = this.lay(world, s);
    this.group.add(this.ground.group);

    const still = new FaceBins(false, this.panes);
    const falling = new FaceBins(true, this.panes);
    const pieces = new PieceBins();
    this.raise(still, falling, pieces);
    this.rubble(pieces);
    this.solids(still, pieces);
    this.indoors(pieces);
    this.panes.finish();
    this.show(still.build(facadeMaterial(s, null, this.panes)), 620);
    this.show(falling.build(facadeMaterial(s, this.state, this.panes)), 420);
    const props = pieces.build(propMaterial(s, this.state));
    this.show(props.large, 300);
    this.show(props.near, 75);
    this.group.add(this.glow(), this.cones(s));
    this.weeds();
  }

  // ---- building the scene ----
  // Other towns draw their own ground and buildings. These run while the scene is being made.

  protected lay(world: World, s: Surfaces): Ground {
    return new CityGround(world, s);
  }

  protected raise(still: FaceBins, falling: FaceBins, pieces: PieceBins): void {
    const { world } = this;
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
  }

  /** Draws a thing in a way of its own. False leaves it to the city. */
  protected special(_s: Solid, _pieces: PieceBins, _m: THREE.Matrix4, _rnd: number): boolean {
    return false;
  }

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
      for (let i = 0; i < n; i++) {
        const [a, c] = [r.range(-1, 1) * h.hx, r.range(-1, 1) * h.hz];
        drop(h.x + a * h.cos + c * h.sin, h.z - a * h.sin + c * h.cos, r.chance(0.12) ? r.range(1.1, 2.2) : r.range(0.25, 0.9), 0.12);
      }
    }
    // A little debris lies along most walls.
    for (const o of this.world.buildings) {
      const n = o.style === Style.House ? 5 : 16;
      const b = o.hollow ? o : this.world.solids[o.first]!;
      for (let i = 0; i < n; i++) {
        const along = r.range(-1, 1);
        const [a, c] = r.chance(0.5) ? [along * b.hx, (r.chance(0.5) ? 1 : -1) * (b.hz + r.range(0.3, 1.8))] : [(r.chance(0.5) ? 1 : -1) * (b.hx + r.range(0.3, 1.8)), along * b.hz];
        drop(b.x + a * b.cos + c * b.sin, b.z - a * b.sin + c * b.cos, r.range(0.12, 0.42), 0.1);
      }
    }
  }

  private solids(still: FaceBins, pieces: PieceBins): void {
    const { world, state } = this;
    const m = new THREE.Matrix4();
    const get = (key: string, make: () => Template): Template => this.template(key, make);
    for (const s of world.solids) {
      if (s.y1 < -20) continue;
      const rnd = ((s.variant * 7919) % 1000) / 1000;
      if (this.special(s, pieces, m, rnd)) continue;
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
            this.lamp(s, x, y + 1.9, z, color, 130, 26, code, rnd, 0.9);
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
          this.lamp(s, s.x + s.sin * 2.1, y + 7.8, s.z + s.cos * 2.1, 0xff9238, 210, 27, Blink.Lamp, rnd, 1.7, 7.8);
          break;
        }
        case Kind.Signal:
          put(get('signal', () => models.signal()), Move.Topple);
          this.lamp(s, s.x + s.sin * 2.8, y + 5.2, s.z + s.cos * 2.8, 0xff2410, 26, 13, Blink.Signal, rnd, 1);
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
          this.lamp(s, s.x + s.cos * 0.05 + s.sin * 1.5, y + 1.4, s.z - s.sin * 0.05 + s.cos * 1.5, 0xa8dcff, 24, 9, Blink.Neon, rnd, 0);
          break;
        case Kind.Sign:
          put(get('sign', () => models.poleSign()), Move.Topple);
          this.lamp(s, s.x, y + 7, s.z + 1.2, 0xff6038, 120, 24, Blink.Neon, 0.7, 0);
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
  private indoors(pieces: PieceBins): void {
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
        if (env.day.value) continue;
        const source = this.lights.add(x, y - 0.3, z, color, 0, home ? 13 : 19);
        this.lamps.push({ solid: 0, building: b.id, source, code: Blink.Neon, rnd, power: home ? 15 : 55 });
      }
    }
  }

  /** Breaks windows in the walls of the smaller houses as well, and shop fronts. */
  override smash(x: number, y: number, z: number, r: number, near = r): Broken[] {
    const list = super.smash(x, y, z, r, near);
    for (const { id, w } of this.glazed) {
      const dx = x - w.x;
      const dz = z - w.z;
      const off = Math.max(0, Math.abs(dx * w.nx + dz * w.nz) - 0.25);
      if (off > near) continue;
      const flat = Math.sqrt(Math.max(0.0025, r * r - off * off));
      if (Math.hypot(Math.max(0, Math.abs(dx * w.nz - dz * w.nx) - w.hw), Math.max(0, Math.abs(y - w.y) - w.hh)) < flat && this.state.unglaze(id)) list.push(w);
    }
    return list;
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
    const [nx, nz] = alongX ? [0, out] : [out, 0];
    if (window) this.glazed.push({ id: s.id, w: { x: s.x, y: s.y0 + h / 2, z: s.z, nx, ny: 0, nz, hw: half / 2, hh: h / 6 } });
    if (type === 'glass') this.glazed.push({ id: s.id, w: { x: s.x, y: s.y0 + h / 2 - 0.05, z: s.z, nx, ny: 0, nz, hw: half, hh: h / 2 - 0.75 } });
  }

  protected weeds(): void {
    const { world } = this;
    const r = new Rng(hashInt(world.seed, 31));
    this.grass(r, (put) => {
      const plant = (x: number, z: number, size: number): void => {
        if (z <= RIVER.z0 - 1 || z >= RIVER.z1 + 1) put(x, z, size);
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
    });
  }
}
