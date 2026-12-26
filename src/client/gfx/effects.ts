// Shots, hits, blasts, fires and dust, built from particles, marks, chunks and lights.

import * as THREE from 'three/webgpu';
import { positionGeometry, saturate, uniform } from 'three/tsl';
import { Outcome } from '../../shared/ballistics.ts';
import { GRAVITY, MapId, Shell, SHELLS, type TankClass, Team } from '../../shared/config.ts';
import { Met, type SmokeInfo } from '../../shared/events.ts';
import type { GunRay } from '../../shared/tank.ts';
import { type Building, Kind, topples, type World } from '../../shared/world.ts';
import { env } from './env.ts';
import type { Lights, LightSource } from './lights.ts';
import { Mark, Marks } from './marks.ts';
import { overlay } from './overlay.ts';
import { Debris, fetchEngine, Form, type Hull } from '../debris.ts';
import { Loose } from './loose.ts';
import { note } from '../rescue.ts';
import type { Broken } from './panes.ts';
import { Look, Particles } from './particles.ts';
import type { Surfaces } from './textures.ts';

const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const spread = (k: number): number => (Math.random() - 0.5) * 2 * k;

type Rgb = readonly [number, number, number];
const SMOKE: Rgb = [0.55, 0.53, 0.5];
const DARK_SMOKE: Rgb = [0.13, 0.12, 0.115];
const DUST: Rgb = [0.75, 0.66, 0.54];
const HOT: Rgb = [3.2, 1.7, 0.55];

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
const STONES = [0x57534b, 0x48443e, 0x625d53, 0x3a3731];
const SANDSTONES = [0xa88d63, 0x957b55, 0xb79c72];
const BRICKS = [0x5b352a, 0x674236, 0x4b2c24, 0x755648];
const BOARDS = [0x4a3825, 0x5b452c, 0x382a1c, 0x6a543a];
const STEEL = [0x2b2d31, 0x4a4d50, 0x1f1f21, 0x4d463c, 0x5a3a28];
const RUBBER = 0x131314;
/** Beyond this distance from the camera pieces are only drawn, not simulated. */
const CLOSE = 85;

/** Things that lose wheels and sheet metal. */
const VEHICLES = new Set<number>([Kind.Car, Kind.Van, Kind.Humvee, Kind.Bus, Kind.Tanker, Kind.Tram]);

/** A shell in flight, as it is drawn. */
export interface FlyingShell {
  id: number;
  own: boolean;
  type: Shell;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  done: boolean;
  mesh: THREE.Mesh;
  light: LightSource;
}

export interface Fire {
  x: number;
  y: number;
  z: number;
  size: number;
  until: number;
  light: LightSource;
  owed: number;
  phase: number;
  /** Whether the camera has a clear view of it, and when that was last checked. */
  open: boolean;
  checked: number;
}

/** Things that break into splinters, everywhere or only in the village. */
const WOODEN = new Set<number>([Kind.Plank, Kind.Hay, Kind.Cart]);
const VILLAGE_WOOD = new Set<number>([Kind.Fence, Kind.Tree, Kind.Shelter, Kind.Barrier, Kind.Signal, Kind.Sign]);

const DESERT_WOOD = new Set<number>([Kind.Tree, Kind.Shelter, Kind.Signal]);

export class Effects {
  readonly group = new THREE.Group();
  readonly particles: Particles;
  readonly marks: Marks;
  /** Pieces that Rapier moves. Null until the engine has arrived, or when they are turned off. */
  debris: Debris | null = null;
  /** When something last blew up, for the report after a lost picture. */
  lastBlast = -Infinity;
  private readonly loose: Loose;
  private pieces = 0;
  readonly shells: FlyingShell[] = [];
  /** Share of the usual particle numbers, lower on slow machines. Never applied to smoke screens. */
  amount = 1;
  private readonly lights: Lights;
  private readonly fires = new Set<Fire>();
  private readonly spare: THREE.Mesh[] = [];
  private readonly tracer: THREE.BufferGeometry;
  private readonly point = new THREE.Vector3();
  private world: World | null = null;
  private readonly eye = new THREE.Vector3();
  private readonly tint = new THREE.Color();

  constructor(s: Surfaces, lights: Lights) {
    this.lights = lights;
    this.particles = new Particles(s);
    this.marks = new Marks(s);
    this.loose = new Loose(s);
    this.group.add(this.particles.group, this.marks.group, this.loose.group);
    const g = new THREE.CylinderGeometry(0.02, 0.085, 5, 8, 1, false);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, -2.5);
    this.tracer = g;
  }

  load(world: World): void {
    this.world = world;
    this.debris?.dispose();
    this.debris = null;
    this.setPieces(this.pieces);
    for (const f of this.fires) this.lights.sources.delete(f.light);
    this.fires.clear();
    for (const s of this.shells) this.retire(s);
    this.shells.length = 0;
    for (const f of world.fires) this.fire(f.x, world.terrain(f.x, f.z) + 0.2, f.z, f.size, Infinity);
  }

  /** Sets how many loose pieces there may be. 0 turns the simulation off. */
  setPieces(n: number): void {
    this.pieces = n;
    if (!n) {
      this.debris?.dispose();
      this.debris = null;
    } else if (this.debris) this.debris.most = n;
    else if (this.world) {
      const { world } = this;
      fetchEngine().then((r) => {
        if (this.world === world && this.pieces && !this.debris) this.debris = new Debris(r, world, this.pieces);
      }, (err: unknown) => console.warn('no physics for debris', err));
    }
  }

  /** Takes smoke, fire and sparks away. Whatever still burns makes new ones. */
  clear(): void {
    this.particles.clear();
  }

  private sample: THREE.Mesh | null = null;

  /** Prepares the shaders of the loose pieces and the tracers. */
  reveal(on: boolean): void {
    this.loose.reveal(on);
    if (on) this.group.add((this.sample = this.spare.pop() ?? this.tracerMesh()));
    else if (this.sample) {
      this.sample.visible = false;
      this.spare.push(this.sample);
      this.sample = null;
    }
  }

  /** Tells the loose pieces where the tanks and wrecks are. */
  hulls(list: readonly Hull[]): void {
    this.debris?.place(list);
  }

  private near(x: number, y: number, z: number): Debris | null {
    return this.debris && this.far(x, y, z) < CLOSE ? this.debris : null;
  }

  /** A stone or lump of concrete. Far away, or without the engine, it only looks as if it fell. */
  private stone(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, ground: number, hot: number): void {
    const d = size > 0.09 ? this.near(x, y, z) : null;
    if (!d) return this.marks.chunk(x, y, z, vx, vy, vz, size, ground, hot);
    const h = size / 2;
    d.add(Form.Rock, x, y, z, vx, vy, vz, h * rand(0.8, 1.1), h * rand(0.5, 0.9), h * rand(0.6, 1), pick(env.sand.value ? SANDSTONES : STONES), hot);
  }

  /** Flat or long pieces of a thing that broke. `hot` ones glow for a while. */
  private parts(what: 'brick' | 'board' | 'sheet' | 'wheel' | 'link', n: number, x: number, y: number, z: number, wide: number, dx: number, dz: number, push: number, up: number, hot = 0): void {
    const d = this.near(x, y, z);
    if (!d) return;
    for (let i = Math.round(n * Math.min(1, this.amount)); i > 0; i--) {
      const at = [x + spread(wide), y + rand(-0.4, 0.8), z + spread(wide), dx * push * rand(0.3, 1.1) + spread(up * 0.6), rand(0.3, 1) * up, dz * push * rand(0.3, 1.1) + spread(up * 0.6)] as const;
      if (what === 'brick') d.add(Form.Box, ...at, 0.16, 0.08, 0.09, pick(BRICKS), hot);
      else if (what === 'board') d.add(Form.Box, ...at, rand(0.05, 0.09), 0.022, rand(0.3, 0.8), pick(BOARDS), hot);
      else if (what === 'sheet') d.add(Form.Sheet, ...at, rand(0.12, 0.38), 0.025, rand(0.16, 0.48), pick(STEEL), hot);
      else if (what === 'wheel') d.add(Form.Wheel, ...at, 0.33, 0.12, 0.33, RUBBER, hot);
      else d.add(Form.Box, ...at, 0.24, 0.045, 0.085, pick(STEEL), hot);
    }
  }

  private far(x: number, y: number, z: number): number {
    return Math.hypot(this.eye.x - x, this.eye.y - y, this.eye.z - z);
  }

  private count(n: number, dist: number): number {
    return Math.max(1, Math.round(n * this.amount * (dist > 120 ? 0.45 : 1)));
  }

  // ---- shooting ----

  muzzle(r: GunRay, cls: TankClass, ground: number): void {
    const k = cls === 2 ? 0.55 : cls === 5 || cls === 3 ? 1.25 : 1;
    const p = this.particles;
    const { x, y, z, dx, dy, dz } = r;
    const d = this.far(x, y, z);
    this.lights.flash(x + dx * 1.5, y + dy * 1.5 + 0.5, z + dz * 1.5, 0xffb060, 4200 * k, 85, 0.16);
    p.add({ x: x + dx * 0.9, y: y + dy * 0.9, z: z + dz * 0.9, life: 0.11, size: 3.4 * k, grow: 5.5 * k, look: Look.Flash, color: [7, 4.2, 1.9] });
    for (let i = this.count(9, d); i > 0; i--) {
      const v = rand(14, 46) * k;
      p.add({ x: x + dx * 0.4, y: y + dy * 0.4, z: z + dz * 0.4, vx: dx * v + spread(3), vy: dy * v + spread(3), vz: dz * v + spread(3), drag: 9, life: rand(0.14, 0.3), size: 0.5 * k, grow: rand(1.4, 2.6) * k, look: Look.Fire, color: [2.6, 2.1, 1.7] });
    }
    // Side jets from the brake.
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) p.add({ x: x - dx * 0.2, y, z: z - dz * 0.2, vx: dz * s * rand(8, 20), vy: spread(2), vz: -dx * s * rand(8, 20), drag: 10, life: rand(0.1, 0.22), size: 0.3 * k, grow: 1.4 * k, look: Look.Fire, color: [2.4, 1.8, 1.3] });
    for (let i = this.count(26, d); i > 0; i--) {
      const v = rand(25, 85);
      p.add({ x, y, z, vx: dx * v + spread(9), vy: dy * v + spread(7) + 2, vz: dz * v + spread(9), drag: 2.4, fall: 11, life: rand(0.25, 0.9), size: 0.022, grow: 0.022, look: Look.Spark, color: HOT, floor: ground });
    }
    for (let i = this.count(12, d); i > 0; i--) {
      const v = rand(3, 24) * k;
      p.add({ x: x + dx, y: y + dy, z: z + dz, vx: dx * v + spread(2.2), vy: dy * v + rand(0, 1.6), vz: dz * v + spread(2.2), drag: 3.2, fall: -0.25, life: rand(1.6, 3.8), size: 0.7 * k, grow: rand(2.6, 4.6) * k, look: Look.Smoke, color: SMOKE, alpha: 0.38, glow: 0.9 });
    }
    // The pressure wave lifts water and dust off the street.
    if (y - ground < 5) {
      for (let i = this.count(22, d); i > 0; i--) {
        const a = Math.random() * Math.PI * 2;
        const out = rand(5, 13);
        p.add({ x: x + Math.cos(a) * 1.4, y: ground + 0.15, z: z + Math.sin(a) * 1.4, vx: Math.cos(a) * out + dx * 6, vy: rand(0.6, 2.4), vz: Math.sin(a) * out + dz * 6, drag: 3.6, fall: 1.2, life: rand(0.7, 1.6), size: 0.35, grow: rand(1.4, 2.6), look: i % 2 ? Look.Water : Look.Dust, color: i % 2 ? [1.1, 1.15, 1.25] : DUST, alpha: 0.32, floor: ground - 0.1 });
      }
    }
  }

  shell(id: number, own: boolean, team: Team, type: Shell, x: number, y: number, z: number, vx: number, vy: number, vz: number): FlyingShell {
    const mesh = this.spare.pop() ?? this.tracerMesh();
    const color = team === Team.Machines ? 0xff3a18 : type === Shell.He ? 0xffd070 : 0xffb464;
    const c = this.tint.set(color);
    (mesh.userData as { color: THREE.Vector3 }).color.set(c.r, c.g, c.b);
    mesh.visible = true;
    const s: FlyingShell = { id, own, type, x, y, z, vx, vy, vz, age: 0, done: false, mesh, light: this.lights.add(x, y, z, color, 90, 22) };
    this.shells.push(s);
    this.group.add(mesh);
    this.poseShell(s);
    return s;
  }

  /** One material for all tracers. Each mesh brings its own color. */
  private readonly streak = (() => {
    const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    const color = uniform(new THREE.Vector3()).onObjectUpdate(({ object }) => object!.userData.color as THREE.Vector3) as unknown as THREE.Node<'vec3'>;
    mat.colorNode = color.mul(saturate(positionGeometry.z.add(5).div(5)).pow(2).mul(7).add(0.05));
    return mat;
  })();

  private tracerMesh(): THREE.Mesh {
    const mesh = new THREE.Mesh(this.tracer, this.streak);
    mesh.frustumCulled = false;
    mesh.userData.color = new THREE.Vector3();
    mesh.renderOrder = 25;
    return mesh;
  }

  private poseShell(s: FlyingShell): void {
    s.mesh.position.set(s.x, s.y, s.z);
    s.mesh.lookAt(s.x + s.vx, s.y + s.vy, s.z + s.vz);
    s.light.x = s.x;
    s.light.y = s.y;
    s.light.z = s.z;
  }

  private retire(s: FlyingShell): void {
    s.done = true;
    s.mesh.visible = false;
    this.lights.sources.delete(s.light);
    this.spare.push(s.mesh);
  }

  endShell(id: number): void {
    const s = this.shells.find((o) => o.id === id && !o.done);
    if (s) this.retire(s);
  }

  /** Moves the shells. `hit` returns true when one met something. */
  private fly(dt: number, hit: (s: FlyingShell, len: number) => boolean): void {
    for (const s of this.shells) {
      if (s.done) continue;
      const step = Math.min(dt, 0.05);
      const len = Math.hypot(s.vx, s.vy, s.vz) * step;
      if (hit(s, len) || s.age > 3) {
        this.retire(s);
        continue;
      }
      s.age += step;
      s.vy -= GRAVITY * SHELLS[s.type]!.drop * step;
      s.x += s.vx * step;
      s.y += s.vy * step;
      s.z += s.vz * step;
      this.poseShell(s);
      if (s.age > 0.03) {
        const n = Math.ceil(len / 3.2);
        for (let i = 0; i < n; i++) {
          const k = -i / n;
          this.particles.add({ x: s.x + s.vx * step * k, y: s.y + s.vy * step * k, z: s.z + s.vz * step * k, life: 0.7, size: 0.07, grow: 0.42, look: Look.Smoke, color: SMOKE, alpha: 0.16, glow: 0.4 });
        }
      }
    }
    for (let i = this.shells.length - 1; i >= 0; i--) if (this.shells[i]!.done) this.shells.splice(i, 1);
  }

  /** Machine-gun round as a fast streak, with sparks where it lands. */
  mg(x: number, y: number, z: number, dx: number, dy: number, dz: number, range: number, team: Team, ground: number): void {
    const speed = 340;
    const life = Math.max(0.03, range / speed);
    const color: Rgb = team === Team.Machines ? [4.5, 0.9, 0.35] : [4, 2.6, 1];
    this.particles.add({ x, y, z, vx: dx * speed, vy: dy * speed, vz: dz * speed, life, size: 0.02, grow: 0.011, look: Look.Spark, color });
    this.particles.add({ x: x + dx * 0.2, y: y + dy * 0.2, z: z + dz * 0.2, life: 0.05, size: 0.35, grow: 0.7, look: Look.Flash, color: [3.4, 2.2, 0.9] });
    this.lights.flash(x, y, z, 0xffb060, 120, 14, 0.05);
    const ex = x + dx * range;
    const ey = y + dy * range;
    const ez = z + dz * range;
    if (range > 235) return;
    for (let i = 0; i < 4; i++) this.particles.add({ x: ex, y: ey, z: ez, vx: -dx * 6 + spread(7), vy: rand(1, 7), vz: -dz * 6 + spread(7), drag: 1.5, fall: 12, life: rand(0.15, 0.45), size: 0.014, grow: 0.02, look: Look.Spark, color: HOT, floor: ground, wait: life });
    if (Math.random() < 0.5) this.particles.add({ x: ex, y: ey, z: ez, vy: 1, life: 0.6, size: 0.12, grow: 0.7, look: Look.Dust, color: DUST, alpha: 0.35, wait: life });
  }

  // ---- hits ----

  impact(met: Met, kind: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, type: Shell): void {
    if (met === Met.Water) return this.splash(x, y, z, 2.2);
    const d = this.far(x, y, z);
    const ground = this.world?.terrain(x, z) ?? 0;
    if (type === Shell.He) return this.blast(x, y, z, 0.62, met === Met.Tank ? null : [nx, ny, nz]);
    const p = this.particles;
    const steel = met === Met.Tank || met === Met.Wreck || kind === Kind.Metal || kind === Kind.Container || kind === Kind.Freight;
    this.lights.flash(x + nx, y + ny, z + nz, 0xffc080, steel ? 700 : 260, 28, 0.12);
    for (let i = this.count(steel ? 34 : 14, d); i > 0; i--) p.add({ x, y, z, vx: nx * rand(2, 15) + spread(11), vy: ny * 9 + rand(-1, 11), vz: nz * rand(2, 15) + spread(11), drag: 0.9, fall: 13, life: rand(0.25, 1.1), size: 0.02, grow: 0.026, look: Look.Spark, color: HOT, floor: ground });
    if (steel) return;
    for (let i = this.count(10, d); i > 0; i--) p.add({ x, y, z, vx: nx * rand(1, 7) + spread(2.4), vy: ny * 5 + rand(0, 3.6), vz: nz * rand(1, 7) + spread(2.4), drag: 2.4, fall: 0.5, life: rand(1, 2.6), size: 0.3, grow: rand(1.4, 2.8), look: Look.Dust, color: DUST, alpha: 0.5, floor: ground - 0.4 });
    for (let i = this.count(9, d); i > 0; i--) this.stone(x + nx * 0.2, y + ny * 0.2, z + nz * 0.2, nx * rand(2, 8) + spread(3), ny * 5 + rand(1, 5.5), nz * rand(2, 8) + spread(3), rand(0.08, 0.28), ground, 0);
    if (kind === Kind.Brick || kind === Kind.Collapse) this.parts('brick', 6, x + nx * 0.4, y, z + nz * 0.4, 0.2, nx, nz, 6, 3);
    else if (kind === Kind.Plank || kind === Kind.Cart) this.parts('board', 4, x + nx * 0.4, y, z + nz * 0.4, 0.2, nx, nz, 5, 3);
    this.marks.spot(ny > 0.7 ? Mark.Scorch : Mark.Hole, x, y, z, nx, ny, nz, ny > 0.7 ? 0.9 : 0.75, 0.8);
  }

  armourHit(outcome: Outcome, x: number, y: number, z: number, fx: number, fz: number): void {
    const p = this.particles;
    const d = this.far(x, y, z);
    if (outcome === Outcome.Splash) return;
    if (outcome === Outcome.Ricochet) {
      // The shell skips off in a bright line.
      const v = 130;
      p.add({ x, y, z, vx: -fx * v * 0.6 + spread(50), vy: rand(20, 60), vz: -fz * v * 0.6 + spread(50), life: 0.55, size: 0.05, grow: 0.03, fall: 9, look: Look.Spark, color: [6, 3.4, 1.4] });
    }
    if (outcome === Outcome.Pen || outcome === Outcome.Rack) {
      this.lights.flash(x, y + 0.5, z, 0xff8a40, 900, 34, 0.25);
      for (let i = this.count(8, d); i > 0; i--) p.add({ x, y, z, vx: fx * rand(1, 9) + spread(3), vy: rand(0.5, 5), vz: fz * rand(1, 9) + spread(3), drag: 4, life: rand(0.25, 0.55), size: 0.4, grow: rand(1, 1.9), look: Look.Fire, color: [1.5, 1.2, 1] });
      for (let i = this.count(6, d); i > 0; i--) p.add({ x, y, z, vx: fx * 3 + spread(2), vy: rand(1, 3), vz: fz * 3 + spread(2), drag: 1.6, fall: -0.5, life: rand(1.2, 2.6), size: 0.4, grow: 2.2, look: Look.Smoke, color: DARK_SMOKE, alpha: 0.6, glow: 0.5 });
    }
  }

  splash(x: number, y: number, z: number, size: number): void {
    for (let i = 0; i < 16; i++) this.particles.add({ x: x + spread(size * 0.2), y, z: z + spread(size * 0.2), vx: spread(size * 1.4), vy: rand(1.5, 4.4) * size, vz: spread(size * 1.4), fall: 9, drag: 0.6, life: rand(0.6, 1.3), size: 0.2 * size, grow: 0.8 * size, look: Look.Water, color: [1.2, 1.3, 1.45], alpha: 0.6 });
  }

  /** `size` 1 is a fuel tank, 2.4 a tanker or a filling station. */
  blast(x: number, y: number, z: number, size: number, wall: readonly [number, number, number] | null = [0, 1, 0]): void {
    this.lastBlast = performance.now();
    note(`explosion ${size.toFixed(1)} at ${Math.round(this.far(x, y, z))} m`);
    const p = this.particles;
    const d = this.far(x, y, z);
    const ground = this.world?.terrain(x, z) ?? 0;
    this.debris?.blast(x, y, z, size);
    this.lights.flash(x, y + 1.5 * size, z, 0xff9a48, 6500 * size, 70 + 50 * size, 0.35 + size * 0.22);
    p.add({ x, y: y + 0.4 * size, z, life: 0.16 + size * 0.04, size: 4 * size, grow: 9 * size, look: Look.Flash, color: [6, 3.6, 1.7] });
    for (let i = this.count(12 + size * 12, d); i > 0; i--) {
      const a = Math.random() * 6.28;
      const out = rand(1, 9) * size ** 0.6;
      p.add({ x: x + Math.cos(a) * 0.5 * size, y: y + rand(0, 0.8) * size, z: z + Math.sin(a) * 0.5 * size, vx: Math.cos(a) * out, vy: rand(2, 11) * size ** 0.5, vz: Math.sin(a) * out, drag: 2.6, fall: -1.4, life: rand(0.4, 0.75) + size * 0.32, size: 0.9 * size, grow: rand(2.2, 4.2) * size, look: Look.Fire, color: [1.9, 1.5, 1.2] });
    }
    for (let i = this.count(14 + size * 12, d); i > 0; i--) {
      const a = Math.random() * 6.28;
      const out = rand(0.5, 6) * size ** 0.6;
      p.add({ x: x + Math.cos(a) * size, y: y + rand(0.2, 1.2) * size, z: z + Math.sin(a) * size, vx: Math.cos(a) * out, vy: rand(1.5, 8) * size ** 0.5, vz: Math.sin(a) * out, drag: 1.5, fall: -0.8, life: rand(2.4, 5) + size * 1.6, size: 1.1 * size, grow: rand(3.4, 6.2) * size, look: Look.Smoke, color: DARK_SMOKE, alpha: 0.72, glow: 1.6, wait: rand(0.02, 0.16) });
    }
    for (let i = this.count(40 + size * 30, d); i > 0; i--) p.add({ x, y: y + 0.3, z, vx: spread(26 * size ** 0.4), vy: rand(2, 24 * size ** 0.4), vz: spread(26 * size ** 0.4), drag: 0.8, fall: 11, life: rand(0.5, 1.9), size: 0.026, grow: 0.026, look: Look.Spark, color: HOT, floor: ground });
    // Dust races outwards along the ground.
    if (y - ground < 5) {
      for (let i = this.count(18 + size * 8, d); i > 0; i--) {
        const a = Math.random() * 6.28;
        const out = rand(9, 17) * size ** 0.5;
        p.add({ x: x + Math.cos(a) * 1.2, y: ground + 0.3, z: z + Math.sin(a) * 1.2, vx: Math.cos(a) * out, vy: rand(0.3, 1.8), vz: Math.sin(a) * out, drag: 2.2, life: rand(1.2, 2.8), size: 0.8, grow: rand(2.4, 4.6) * size ** 0.6, look: Look.Dust, color: DUST, alpha: 0.4, floor: ground - 0.3 });
      }
    }
    for (let i = this.count(10 + size * 12, d); i > 0; i--) this.stone(x, y + 0.4, z, spread(12 * size ** 0.5), rand(3, 13) * size ** 0.4, spread(12 * size ** 0.5), rand(0.1, 0.42), ground, rand(0, 1.4));
    if (wall) this.marks.spot(wall[1] > 0.7 ? Mark.Scorch : Mark.Hole, x, wall[1] > 0.7 ? ground : y, z, wall[0], wall[1], wall[2], 2.6 * size ** 0.6, 1);
  }

  /** One shell from the cannon of a plane: a short flash and a tall spout of earth. */
  cannonRound(x: number, y: number, z: number, water: boolean, wall: readonly [number, number, number] | null): void {
    if (water) return this.splash(x, y, z, 2.2);
    const p = this.particles;
    const d = this.far(x, y, z);
    const ground = this.world?.terrain(x, z) ?? 0;
    const dust: Rgb = env.sand.value ? [0.9, 0.72, 0.5] : [0.34, 0.31, 0.28];
    this.lights.flash(x, y + 0.6, z, 0xffb060, 900, 26, 0.09);
    p.add({ x, y: y + 0.3, z, life: 0.09, size: 1.3, grow: 3, look: Look.Flash, color: [6, 4, 2] });
    for (let i = this.count(7, d); i > 0; i--) p.add({ x, y: y + 0.2, z, vx: spread(2.2), vy: rand(5, 15), vz: spread(2.2), drag: 1.9, fall: 3, life: rand(0.9, 2.2), size: 0.45, grow: rand(1.8, 3.4), look: Look.Dust, color: dust, alpha: 0.6, floor: ground - 0.3 });
    // A cloud that hangs over the strip for a while.
    for (let i = this.count(2, d); i > 0; i--) p.add({ x: x + spread(1.5), y: y + 0.8, z: z + spread(1.5), vx: spread(1.5), vy: rand(1, 3), vz: spread(1.5), drag: 0.9, life: rand(3.5, 6.5), size: 1.4, grow: rand(4, 6.5), look: Look.Dust, color: dust, alpha: 0.42, floor: ground - 0.3 });
    for (let i = this.count(8, d); i > 0; i--) p.add({ x, y: y + 0.2, z, vx: spread(16), vy: rand(2, 12), vz: spread(16), drag: 1, fall: 11, life: rand(0.25, 0.9), size: 0.022, grow: 0.022, look: Look.Spark, color: HOT, floor: ground });
    if (Math.random() < 0.6) this.stone(x, y + 0.3, z, spread(6), rand(3, 9), spread(6), rand(0.08, 0.24), ground, 0);
    if (wall && wall[1] < 0.7) this.marks.spot(Mark.Hole, x, y, z, wall[0], wall[1], wall[2], 1.1, 1);
    else this.marks.spot(Mark.Scorch, x, wall ? y : ground, z, 0, 1, 0, 1.5, 1);
  }

  /** Glass that bursts out of a window. */
  glass(w: Broken): void {
    const d = this.far(w.x, w.y, w.z);
    const ground = this.world?.terrain(w.x, w.z) ?? 0;
    for (let i = this.count(26, d); i > 0; i--) {
      const u = spread(w.hw);
      const out = rand(0.5, 5);
      this.particles.add({ x: w.x + w.nz * u + w.nx * 0.12, y: w.y + spread(w.hh), z: w.z - w.nx * u + w.nz * 0.12, vx: w.nx * out + spread(1.2), vy: rand(-0.5, 2.2), vz: w.nz * out + spread(1.2), fall: 10, drag: 0.5, life: rand(0.7, 2), size: rand(0.012, 0.03), grow: 0.004, look: Look.Spark, color: [0.55, 0.68, 0.8], floor: ground });
    }
  }

  // ---- destruction ----

  /** Dust and bits from something a tank or shell just broke. */
  breakage(kind: number, x: number, y: number, z: number, wide: number, dx: number, dz: number, speed: number): void {
    const p = this.particles;
    const d = this.far(x, y, z);
    if (d > 160) return;
    const ground = this.world?.terrain(x, z) ?? 0;
    const map = this.world?.map;
    const wooden = WOODEN.has(kind) || ((map === MapId.Village || map === MapId.Rothenburg) && VILLAGE_WOOD.has(kind)) || (map === MapId.Desert && DESERT_WOOD.has(kind));
    const wall = kind === Kind.Brick || kind === Kind.Column || kind === Kind.Sandbag || (kind === Kind.Barrier && map !== MapId.Village && map !== MapId.Rothenburg) || (kind === Kind.Container && map === MapId.Rothenburg);
    if (wooden) {
      // Splinters, chaff and a little dust.
      const hay = kind === Kind.Hay;
      if (!hay) this.parts('board', kind === Kind.Plank ? 9 : 5, x, y, z, wide, dx, dz, Math.min(speed, 9), 3);
      for (let i = this.count(hay ? 40 : 26, d); i > 0; i--) p.add({ x: x + spread(wide), y: y + rand(-0.6, 1.6), z: z + spread(wide), vx: dx * rand(1, 8) + spread(3), vy: rand(0.6, 5), vz: dz * rand(1, 8) + spread(3), fall: hay ? 3 : 9, drag: hay ? 2.2 : 0.9, life: rand(0.8, 2.2), size: rand(0.02, 0.05), grow: 0.01, look: Look.Dust, color: hay ? [0.5, 0.4, 0.17] : [0.22, 0.17, 0.11], alpha: 0.95, floor: ground });
      for (let i = this.count(hay ? 9 : 6, d); i > 0; i--) p.add({ x: x + spread(wide), y: y + rand(-0.8, 1), z: z + spread(wide), vx: dx * rand(1, 4) + spread(1.4), vy: rand(0, 1.6), vz: dz * rand(1, 4) + spread(1.4), drag: 1.8, life: rand(1, 2.4), size: 0.5, grow: rand(1.4, 2.6), look: Look.Dust, color: DUST, alpha: 0.32, floor: ground - 0.4 });
      return;
    }
    if (wall) {
      if (kind === Kind.Brick) this.parts('brick', 24, x, y, z, wide, dx, dz, Math.min(speed, 9), 2.4);
      for (let i = this.count(16, d); i > 0; i--) p.add({ x: x + spread(wide), y: y + rand(-1.5, 1.8), z: z + spread(wide), vx: dx * rand(1, 6) + spread(1.6), vy: rand(-0.5, 2), vz: dz * rand(1, 6) + spread(1.6), drag: 1.7, fall: 0.3, life: rand(1.6, 4), size: 0.7, grow: rand(2.4, 4.2), look: Look.Dust, color: DUST, alpha: 0.55, floor: ground - 0.4 });
      for (let i = this.count(12, d); i > 0; i--) this.stone(x + spread(wide), y + rand(-1, 2), z + spread(wide), dx * speed * rand(0.4, 1.2) + spread(2), rand(0.5, 4), dz * speed * rand(0.4, 1.2) + spread(2), rand(0.1, 0.36), ground, 0);
    } else if (kind === Kind.Glass || kind === Kind.Shelter) {
      for (let i = this.count(40, d); i > 0; i--) p.add({ x: x + spread(wide), y: y + rand(-1, 1.8), z: z + spread(wide), vx: dx * rand(1, 8) + spread(2), vy: rand(0, 3), vz: dz * rand(1, 8) + spread(2), fall: 10, drag: 0.7, life: rand(0.5, 1.4), size: 0.012, grow: 0.012, look: Look.Spark, color: [0.5, 0.62, 0.75], floor: ground });
    } else {
      if (VEHICLES.has(kind)) {
        this.parts('wheel', kind === Kind.Tram ? 5 : kind === Kind.Bus || kind === Kind.Tanker ? 3 : 2, x, y - 0.3, z, wide * 0.7, dx, dz, Math.min(speed, 10), 3.5);
        this.parts('sheet', kind === Kind.Tram ? 18 : 7, x, y, z, wide * 0.7, dx, dz, Math.min(speed, 10), 4);
      } else if (kind === Kind.Metal) this.parts('sheet', 5, x, y, z, wide, dx, dz, Math.min(speed, 9), 2.5);
      for (let i = this.count(18, d); i > 0; i--) p.add({ x: x + spread(0.6), y: y + rand(-0.4, 0.6), z: z + spread(0.6), vx: dx * rand(1, 8) + spread(4), vy: rand(1, 6), vz: dz * rand(1, 8) + spread(4), fall: 11, drag: 0.9, life: rand(0.3, 1), size: 0.018, grow: 0.02, look: Look.Spark, color: HOT, floor: ground });
      for (let i = 0; i < 4; i++) p.add({ x: x + spread(0.8), y, z: z + spread(0.8), vx: spread(2), vy: rand(0.5, 2), vz: spread(2), drag: 2, life: rand(0.8, 1.8), size: 0.4, grow: 1.6, look: Look.Dust, color: DUST, alpha: 0.32, floor: ground - 0.3 });
    }
  }

  /** Clouds that roll out while a building comes down. `stage` 3 is the whole of it. */
  collapse(b: Building, stage: number): void {
    note(`collapse stage ${stage}`);
    const p = this.particles;
    const area = (b.hx + b.hz) / 2;
    const tower = topples(b.style) && stage >= 3;
    const n = stage >= 3 ? 70 : 16;
    const over = stage >= 3 ? 3.2 : 0.8;
    const d = this.far(b.x, b.y, b.z);
    for (let i = this.count(n, d); i > 0; i--) {
      const side = Math.random() < b.hx / (b.hx + b.hz);
      const s = Math.random() < 0.5 ? -1 : 1;
      let u = side ? spread(b.hx) : s * (b.hx + 0.6);
      let v = side ? s * (b.hz + 0.6) : spread(b.hz);
      const out = rand(2, stage >= 3 ? 13 : 5);
      let wait = Math.random() * over;
      if (tower && i % 4) {
        // Most of the dust rises where the shaft lands.
        v = rand(b.hz, b.h * 0.85);
        u = spread(b.hx + 1);
        wait = 3 + Math.random() * 0.9;
      }
      const x = b.x + u * b.cos + v * b.sin;
      const z = b.z - u * b.sin + v * b.cos;
      const vu = side ? spread(3) : s * out;
      const vv = side ? s * out : spread(3);
      p.add({ x, y: b.y + rand(0.3, stage >= 3 ? b.h * 0.4 : b.h * 0.8), z, vx: vu * b.cos + vv * b.sin, vy: rand(-0.4, 3.4), vz: vv * b.cos - vu * b.sin, drag: 0.8, fall: 0.05, life: rand(4, 9.5), size: 1.6 + area * 0.09, grow: rand(5, 10) * (stage >= 3 ? 1 : 0.5), look: Look.Dust, color: DUST, alpha: 0.62, floor: b.y - 0.6, wait });
    }
    if (stage < 3 || tower) return;
    for (let i = this.count(40, d); i > 0; i--) this.stone(b.x + spread(b.hx), b.y + rand(1, b.h * 0.7), b.z + spread(b.hz), spread(9), rand(-2, 4), spread(9), rand(0.2, 0.9), b.y, 0);
  }

  /** Track links, road wheels and torn plates of a tank that blew up. */
  scrap(x: number, y: number, z: number, big: boolean): void {
    const k = big ? 1.6 : 1;
    this.parts('link', 8 * k, x, y - 0.6, z, 1.6, 0, 0, 0, 8 * k, 0.5);
    this.parts('wheel', 3 * k, x, y - 0.5, z, 1.6, 0, 0, 0, 7 * k, 0.3);
    this.parts('sheet', 8 * k, x, y, z, 1.2, 0, 0, 0, 9 * k, 1.2);
  }

  /** Sparks from torn cables, in a few bursts. */
  shortCircuit(x: number, y: number, z: number): void {
    for (let burst = 0; burst < 4; burst++) {
      const wait = burst * rand(0.25, 0.6);
      for (let i = this.count(12, 20); i > 0; i--) this.particles.add({ x: x + spread(1.4), y: y + spread(0.6), z: z + spread(1.4), vx: spread(3), vy: rand(-1, 3), vz: spread(3), drag: 0.6, fall: 9, life: rand(0.4, 1.1), size: 0.012, grow: 0.03, look: Look.Spark, color: [5, 7, 10], alpha: 1, floor: (this.world?.terrain(x, z) ?? 0) + 0.02, wait });
    }
  }

  // ---- lasting things ----

  /** Starts a fire. Ends at `until` in effect time. */
  fire(x: number, y: number, z: number, size: number, until: number): Fire {
    const light = this.lights.add(x, y + 1.2 * size, z, 0xff7a2c, 0, 26 + 8 * size);
    const f: Fire = { x, y, z, size, until, light, owed: 0, phase: Math.random() * 100, open: false, checked: -Math.random() };
    this.fires.add(f);
    return f;
  }

  /** Takes a fire along with the thing that burns. */
  carry(f: Fire, x: number, y: number, z: number): void {
    f.light.x += x - f.x;
    f.light.y += y - f.y;
    f.light.z += z - f.z;
    f.x = x;
    f.y = y;
    f.z = z;
  }

  nearestFire(x: number, y: number, z: number): { x: number; y: number; z: number; d: number } | null {
    let best = null;
    let d = 70;
    for (const f of this.fires) {
      const e = Math.hypot(f.x - x, f.y - y, f.z - z) / Math.sqrt(f.size);
      if (e < d) {
        d = e;
        best = f;
      }
    }
    return best && { x: best.x, y: best.y, z: best.z, d };
  }

  /** Tells the screen where the air shimmers: over the nearest fires that the camera can see. */
  shimmer(camera: THREE.PerspectiveCamera, slots: readonly { value: THREE.Vector4 }[]): void {
    const eye = camera.position;
    const now = env.time.value;
    const near: { f: Fire; d: number }[] = [];
    for (const f of this.fires) {
      const d = Math.hypot(f.x - eye.x, f.y - eye.y, f.z - eye.z);
      if (d < 60 && d > 2) near.push({ f, d });
    }
    near.sort((a, b) => a.d - b.d);
    const half = Math.tan((camera.fov * Math.PI) / 360);
    slots.forEach((slot, i) => {
      const v = slot.value;
      v.w = 0;
      const n = near[i];
      if (!n) return;
      const { f, d } = n;
      if (now - f.checked > 0.4) {
        f.checked = now;
        f.open = this.world!.clear(eye.x, eye.y, eye.z, f.x, f.y + 1.6 * f.size, f.z);
      }
      if (!f.open) return;
      const s = this.point.set(f.x, f.y + 2.1 * f.size, f.z).project(camera);
      if (s.z > 1 || Math.abs(s.x) > 1.5 || Math.abs(s.y) > 1.5) return;
      const reach = (3 * f.size) / (d * half * 2);
      v.set(s.x * 0.5 * camera.aspect, -s.y * 0.5, reach, Math.min(1, f.light.power / 60) * Math.min(1, reach * 14));
    });
  }

  /** One lick of flame, for engines on fire. */
  flames(x: number, y: number, z: number, s: number): void {
    this.particles.add({ x: x + spread(0.4 * s), y, z: z + spread(0.4 * s), vx: spread(0.4), vy: rand(1.1, 2.4), vz: spread(0.4), fall: -1.2, drag: 0.7, life: rand(0.35, 0.8), size: 0.5 * s, grow: 0.15 * s, look: Look.Fire, color: [1.25, 1, 0.9] });
    if (Math.random() < 0.5) this.particles.add({ x, y: y + 0.6, z, vx: spread(0.6), vy: rand(1.2, 2.6), vz: spread(0.6), fall: -0.2, drag: 0.4, life: rand(1.6, 3.2), size: 0.4 * s, grow: 2 * s, look: Look.Smoke, color: DARK_SMOKE, alpha: 0.5, glow: 0.7 });
  }

  /** Puts out fires near a point, for example when a wreck is removed. */
  douse(x: number, z: number, r: number): void {
    for (const f of this.fires) if (f.until !== Infinity && Math.hypot(f.x - x, f.z - z) < r) f.until = env.time.value;
  }

  private burn(dt: number): void {
    const now = env.time.value;
    const p = this.particles;
    for (const f of this.fires) {
      if (now > f.until) {
        this.lights.sources.delete(f.light);
        this.fires.delete(f);
        continue;
      }
      const dying = f.until === Infinity ? 1 : Math.min(1, (f.until - now) / 8);
      const s = f.size * dying;
      const t = now * 9 + f.phase;
      f.light.power = (env.day.value ? 45 : 150) * s * (1 + 0.22 * Math.sin(t) + 0.16 * Math.sin(t * 2.7) + 0.1 * Math.sin(t * 6.1));
      const d = this.far(f.x, f.y, f.z);
      if (f.size > 3) {
        this.jet(f, dt, d);
        continue;
      }
      if (d > 210) continue;
      f.owed += dt * (d > 90 ? 10 : 24) * this.amount;
      for (; f.owed > 1; f.owed--) {
        const x = f.x + spread(0.75 * s);
        const z = f.z + spread(0.75 * s);
        p.add({ x, y: f.y, z, vx: spread(0.4), vy: rand(1.1, 2.6), vz: spread(0.4), fall: -1.2, drag: 0.7, life: rand(0.45, 1.05) * (0.7 + s * 0.35), size: 0.55 * s, grow: 0.2 * s, look: Look.Fire, color: [1.25, 1, 0.9] });
        if (Math.random() < 0.3) p.add({ x, y: f.y + 1.3 * s, z, vx: spread(0.5), vy: rand(1.6, 3), vz: spread(0.5), fall: -0.16, drag: 0.3, life: rand(4, 7.5), size: 0.5 * s, grow: rand(2.6, 4.4) * s, look: Look.Smoke, color: DARK_SMOKE, alpha: 0.5, glow: 0.8 });
        if (Math.random() < 0.28) p.add({ x, y: f.y + 0.5, z, vx: spread(0.9), vy: rand(1.4, 4), vz: spread(0.9), drag: 0.35, fall: -0.2, life: rand(1.4, 3.6), size: 0.022, grow: 0.018, look: Look.Ember, color: [4.5, 1.5, 0.35] });
      }
    }
  }

  /** A burning well: a roaring torch. Its smoke is part of the map. */
  private jet(f: { x: number; y: number; z: number; owed: number }, dt: number, d: number): void {
    if (d > 520) return;
    f.owed += dt * (d > 150 ? 12 : 34) * this.amount;
    for (; f.owed > 1; f.owed--) {
      this.particles.add({ x: f.x + spread(0.35), y: f.y + 1.2, z: f.z + spread(0.35), vx: spread(0.9), vy: rand(11, 17), vz: spread(0.9), fall: 3, drag: 0.55, life: rand(0.6, 1.15), size: 0.6, grow: rand(1.9, 3), look: Look.Fire, color: [1.35, 1, 0.85] });
      if (Math.random() < 0.12) this.particles.add({ x: f.x, y: f.y + 3, z: f.z, vx: spread(3), vy: rand(6, 14), vz: spread(3), drag: 0.35, fall: 1.5, life: rand(1.4, 3), size: 0.03, grow: 0.02, look: Look.Ember, color: [4.5, 1.5, 0.35] });
    }
  }

  /** The cloud of a smoke launcher. Drawn in full on every machine, because it hides tanks. */
  smokeScreen(c: SmokeInfo): void {
    const n = 46;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 * 5;
      const r = Math.sqrt((i + 0.5) / n) * c.r;
      const x = c.x + Math.cos(a) * r;
      const z = c.z + Math.sin(a) * r;
      const ground = this.world?.terrain(x, z) ?? 0;
      this.particles.add({ x, y: ground + rand(0.8, 3), z, vx: spread(0.5), vy: rand(0.05, 0.4), vz: spread(0.5), drag: 0.5, fall: 0.02, life: rand(13, 17), size: 1.2, grow: rand(4.2, 5.6), look: Look.Smoke, color: [1.25, 1.27, 1.3], alpha: 0.95, floor: ground - 1.5, wait: rand(0, 0.7) });
    }
    for (let i = 0; i < 24; i++) this.particles.add({ x: c.x + spread(c.r * 0.6), y: c.y + 1.5, z: c.z + spread(c.r * 0.6), vx: spread(10), vy: rand(2, 9), vz: spread(10), fall: 10, drag: 0.8, life: rand(0.4, 1.2), size: 0.03, grow: 0.03, look: Look.Spark, color: [5, 4.4, 3.4], floor: c.y });
  }

  exhaust(x: number, y: number, z: number, vx: number, vz: number, load: number): void {
    this.particles.add({ x, y, z, vx: vx + spread(0.4), vy: rand(0.6, 1.5), vz: vz + spread(0.4), drag: 1.2, fall: -0.3, life: rand(0.8, 1.9), size: 0.14, grow: rand(0.9, 1.7), look: Look.Smoke, color: load > 0.8 ? DARK_SMOKE : SMOKE, alpha: 0.12 + load * 0.26 });
  }

  /** A dead hull that is dragged over the ground: a few sparks and what lies on the street. */
  drag(x: number, y: number, z: number, wide: number): void {
    const d = this.far(x, y, z);
    if (d > 160) return;
    const p = this.particles;
    const dust: Rgb = env.sand.value ? [0.9, 0.72, 0.5] : env.snow.value ? [0.8, 0.84, 0.9] : [0.34, 0.31, 0.28];
    for (let i = this.count(3, d); i > 0; i--) p.add({ x: x + spread(wide), y: y + 0.2, z: z + spread(wide), vx: spread(1.2), vy: rand(0.3, 1.1), vz: spread(1.2), drag: 1.2, life: rand(0.8, 1.8), size: 0.5, grow: rand(0.9, 1.8), look: Look.Dust, color: dust, alpha: env.wet.value > 0.5 ? 0.12 : 0.34, floor: y - 0.3 });
    if (!env.sand.value && !env.snow.value) for (let i = this.count(5, d); i > 0; i--) p.add({ x: x + spread(wide), y: y + 0.12, z: z + spread(wide), vx: spread(4), vy: rand(0.5, 2.6), vz: spread(4), drag: 1.5, fall: 12, life: rand(0.15, 0.45), size: 0.012, grow: 0.018, look: Look.Spark, color: HOT, floor: y });
  }

  /** Water, mud or dust thrown up behind a track. */
  spray(x: number, y: number, z: number, vx: number, vz: number, wet: number, speed: number): void {
    const water = wet > 0.5;
    this.particles.add({ x: x + spread(0.3), y: y + 0.12, z: z + spread(0.3), vx: vx * 0.3 + spread(1.2), vy: rand(0.6, 1.4 + speed * 0.16), vz: vz * 0.3 + spread(1.2), fall: water ? 7 : 1, drag: 0.8, life: water ? rand(0.4, 0.8) : rand(0.8, 1.9), size: 0.16, grow: water ? 0.7 : rand(1, 2), look: water ? Look.Water : Look.Dust, color: water ? [1.15, 1.2, 1.3] : env.snow.value ? [1, 1.05, 1.15] : env.sand.value || (env.day.value && !env.wet.value) ? [0.95, 0.76, 0.52] : [0.35, 0.29, 0.22], alpha: water ? 0.5 : 0.35, floor: y - 0.2 });
  }

  /** Drops that burst on the ground and on armour near the camera. */
  drops(x: number, z: number, y: number): void {
    this.particles.add({ x, y: y + 0.03, z, vy: 0.5, fall: 3, life: 0.2, size: 0.03, grow: 0.11, look: Look.Water, color: [1.6, 1.7, 1.9], alpha: 0.55 });
  }

  update(dt: number, camera: THREE.Camera, hit: (s: FlyingShell, len: number) => boolean): void {
    this.eye.copy(camera.position);
    this.fly(dt, hit);
    this.burn(dt);
    this.debris?.update(dt);
    this.loose.update(this.debris);
    this.particles.flush();
  }
}

