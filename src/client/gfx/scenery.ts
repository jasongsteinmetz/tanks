// What every map on screen shares: the pieces that can break, lamps with their halos and
// light cones, grass, and the look of props. Each map adds its own buildings and things.

import * as THREE from 'three/webgpu';
import type { Plan } from '../../shared/layout.ts';
import {
  abs, attribute, cameraProjectionMatrix, cameraViewMatrix, float, floor, Fn, int, ivec2, length, max, mix, normalLocal, normalWorld, positionLocal, positionView, positionWorld, pow, saturate, sin, smoothstep, step, texture, textureLoad, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { MapId } from '../../shared/config.ts';
import type { Rng } from '../../shared/math.ts';
import { Kind, type Solid, topples, within, type World } from '../../shared/world.ts';
import { blinkNode, blinkValue } from './blink.ts';
import { env } from './env.ts';
import { closer, Faraway, lite, reach } from './lite.ts';
import { snowed } from './cover.ts';
import { Blink, Skin } from './geo.ts';
import type { Ground } from './ground.ts';
import type { Lights, LightSource } from './lights.ts';
import { overlay } from './overlay.ts';
import type { Broken, Panes } from './panes.ts';
import { either, laid, later } from './photos.ts';
import { movingPieces, Move, StateStore, type Template, unpackColour } from './pieces.ts';
import { STILL } from './shadows.ts';
import type { Surfaces } from './textures.ts';
import { Turf } from './turf.ts';

type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

/** A lamp with its real light, tied to the thing that carries it. */
interface Lamp {
  solid: number;
  /** Building that it hangs in, or -1. */
  building: number;
  source: LightSource;
  code: number;
  rnd: number;
  power: number;
  /** Shines through a window. */
  behind?: boolean;
  /** Went out with that window. */
  out?: boolean;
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

export abstract class Scenery {
  readonly group = new THREE.Group();
  abstract readonly ground: Ground;
  readonly state: StateStore;
  /** The windows that can be shot out. */
  protected abstract readonly panes: Panes;
  protected world: World;
  protected readonly surfaces: Surfaces;
  protected readonly lights: Lights;
  protected readonly tiles: { mesh: THREE.Object3D; x: number; z: number; r: number; far: number }[] = [];
  private faraway: Faraway | null = null;
  private turf: Turf | null = null;
  /** How far around the camera thick grass grows. */
  private thick = 0;
  protected readonly lamps: Lamp[] = [];
  protected readonly halos: Halo[] = [];
  /** State entry shared by loose things that never move. */
  protected readonly rubbleEntry: number;
  private readonly templates = new Map<string, Template>();

  constructor(world: World, s: Surfaces, lights: Lights) {
    this.world = world;
    this.surfaces = s;
    this.lights = lights;
    this.state = new StateStore(world.solids.length + world.buildings.length + 1);
    this.rubbleEntry = world.solids.length + world.buildings.length;
    this.state.define(this.rubbleEntry, 0, Move.Still);
  }

  /** Puts finished meshes on screen, each up to its own distance. */
  protected show(list: THREE.Mesh[], far: number): void {
    for (const mesh of list) {
      const c = mesh.geometry.boundingSphere!;
      this.group.add(mesh);
      if (mesh.castShadow) mesh.layers.enable(STILL);
      this.tiles.push({ mesh, x: c.center.x, z: c.center.z, r: c.radius, far });
    }
  }

  /** Template with this name, made on first use. */
  protected template(key: string, make: () => Template): Template {
    let t = this.templates.get(key);
    if (!t) this.templates.set(key, (t = make()));
    return t;
  }

  protected lamp(s: Solid, x: number, y: number, z: number, color: number, power: number, range: number, code: number, rnd: number, halo: number, cone = 0): void {
    // Street lamps and shop lights are off by day.
    if (env.day.value && (code === Blink.Lamp || code === Blink.Neon)) return;
    const source = this.lights.add(x, y - 0.25, z, color, 0, range);
    // A traffic light does not redden a sunny street.
    this.lamps.push({ solid: s.id, building: -1, source, code, rnd, power: code === Blink.Signal && env.day.value ? power * 0.1 : power });
    if (halo > 0) this.halos.push({ x, y, z, size: halo, color, power: 1, code, rnd, id: s.id, cone });
  }

  /** Where the next poles of a line stand, seen from each pole. */
  protected wires(): Map<number, [number, number, number][]> {
    const poles = this.world.solids.filter((s) => s.kind === Kind.Signal);
    const out = new Map<number, [number, number, number][]>();
    for (const p of poles) {
      const list: [number, number, number][] = [];
      for (const s of [1, -1]) {
        let best: Solid | null = null;
        let far = 42;
        for (const o of poles) {
          const [dx, dz] = [o.x - p.x, o.z - p.z];
          const d = Math.hypot(dx, dz);
          if (o === p || d > far || (dx * p.sin + dz * p.cos) * s < d * 0.8) continue;
          best = o;
          far = d;
        }
        if (!best) continue;
        const [dx, dz] = [best.x - p.x, best.z - p.z];
        list.push([dx * p.cos - dz * p.sin, this.world.plan.height(best.x, best.z) - this.world.plan.height(p.x, p.z), dx * p.sin + dz * p.cos]);
      }
      out.set(p.id, list);
    }
    return out;
  }

  /** Soft discs around lamps, visible from far away. */
  protected glow(): THREE.Mesh {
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
        const dx = h.x - b.x;
        const dz = h.z - b.z;
        const d = Math.hypot(Math.max(0, Math.abs(dx * b.cos - dz * b.sin) - b.hx), Math.max(0, Math.abs(dx * b.sin + dz * b.cos) - b.hz));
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
  protected cones(s: Surfaces): THREE.Mesh {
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

  /** Weeds and long grass that bend in the wind and under the player's tracks. `dig` calls `plant` for each tuft. */
  protected grass(r: Rng, dig: (plant: (x: number, z: number, size: number) => void) => void): void {
    const { world, surfaces: s } = this;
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
    mat.colorNode = mix(mix(vec3(0.012, 0.018, 0.007), vec3(0.042, 0.036, 0.016), tone), mix(vec3(0.3, 0.25, 0.12), vec3(0.46, 0.36, 0.19), tone), env.sand).mul(varying(positionLocal.y).mul(0.9).add(0.35));
    mat.roughnessNode = float(0.55);
    // Lit like the ground it stands on, from whichever side one looks at it.
    mat.normalNode = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz;
    snowed(mat, varying(positionLocal.y) as Float, tone as Float, 0.75);

    const tiles = new Map<string, number[]>();
    const plant = (x: number, z: number, size: number): void => {
      const key = `${Math.floor(x / 50)},${Math.floor(z / 50)}`;
      const list = tiles.get(key) ?? [];
      tiles.set(key, list);
      list.push(x, world.terrain(x, z) - 0.02, z, size);
    };
    dig(plant);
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

  /** Makes everything whole again for a new match on the same map. */
  renew(world: World): void {
    const old = this.world;
    this.world = world;
    this.ground.renew(world);
    if (this.turf) this.turf.world = world;
    this.faraway?.dispose();
    this.faraway = null;
    for (const s of world.solids) this.state.mend(s.id);
    this.panes.mend();
    for (const l of this.lamps) l.out = false;
    for (const b of world.buildings) {
      this.state.mend(world.solids.length + b.id);
      if (old.buildingState[b.id] === 3) this.settle(b.id);
    }
  }

  /** Shapes the ground to the heap that a fallen building leaves. */
  private settle(id: number): void {
    const { mound } = this.world.buildings[id]!;
    const m = this.world.mounds[mound];
    if (!m) return;
    const r = Math.max(m.hx, m.hz) + 1.5;
    this.ground.refresh(m.x, m.z, r);
    this.turf?.renew(m.x, m.z, r);
  }

  /** Lets thick grass grow up to `far` metres around the camera, or none. */
  grassy(far: number): void {
    if (far === this.thick) return;
    this.thick = far;
    this.turf?.dispose();
    this.turf = null;
    const { ground } = this;
    if (!far || ground.lawn === null) return;
    this.turf = new Turf(this.world, this.surfaces, ground.lawn, far, (x, z) => ground.grows(x, z));
    this.group.add(this.turf.group);
  }

  /** Frees the graphics memory. */
  dispose(): void {
    this.group.removeFromParent();
    // Shapes shared with the next map, such as crates, are simply sent to the graphics card again.
    for (const o of [this.group, ...this.tiles.map((t) => t.mesh)]) o.traverse((m) => {
      if (!(m instanceof THREE.Mesh)) return;
      // The renderer keeps everything it has drawn until the object itself says it is gone.
      m.dispatchEvent({ type: 'dispose' } as never);
      m.geometry.dispose();
    });
    this.faraway?.dispose();
    this.turf?.dispose();
    this.ground.dispose();
    this.state.tex.dispose();
    this.panes.tex.dispose();
  }

  get plan(): Plan {
    return this.world.plan;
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

  /** Breaks the windows near a point, and puts out the lamps right behind them. */
  smash(x: number, y: number, z: number, r: number, near?: number): Broken[] {
    const list = this.panes.smash(x, y, z, r, near);
    for (const w of list) for (const l of this.lamps) if (l.behind && Math.hypot(l.source.x - w.x, l.source.y - w.y, l.source.z - w.z) < 1.6) l.out = true;
    return list;
  }

  /** Building damage in stages 1 and 2, then the collapse. */
  building(id: number, stage: number, dx = 0, dz = 0, late = false): void {
    const b = this.world.buildings[id]!;
    const at = late ? env.time.value - 1000 : env.time.value;
    const entry = this.world.solids.length + id;
    if (stage >= 3) {
      // Towers fall the way that the map gives them.
      if (topples(b.style)) this.state.break(entry, at, b.sin, b.cos, b.x * b.sin + b.z * b.cos);
      else this.state.break(entry, at, dx, dz, 1.5);
      if (b.hollow) for (let i = b.first; i < b.first + b.count; i++) this.state.break(i, at, dx, dz, 1.5);
      this.settle(id);
    } else if (!b.hollow) this.state.damage(entry, stage as 1 | 2, at);
  }

  /** The lightest graphics show less of what is small or far away. */
  private simple(camera: THREE.Camera): void {
    const { x, z } = camera.position;
    const k = closer(camera);
    if (!this.faraway) this.group.add((this.faraway = new Faraway(this.world, env.snow.value > 0)).group);
    this.faraway.group.visible = true;
    this.faraway.update(camera);
    this.ground.thin(x, z, k);
    const edge = this.world.half;
    for (const t of this.tiles) t.mesh.visible = (Math.hypot(t.x - x, t.z - z) - t.r) * k < reach(this.world, t.far, Math.max(Math.abs(t.x), Math.abs(t.z)) > edge);
  }

  /** `all` shows whatever throws a shadow, however far away, for the one frame that draws the wide shadows. */
  update(camera: THREE.Camera, all = false): void {
    const { x, z } = camera.position;
    if (lite.far) this.simple(camera);
    else {
      if (this.faraway) this.faraway.group.visible = false;
      this.ground.whole();
      this.turf?.update(camera);
      for (const t of this.tiles) t.mesh.visible = (all && t.mesh.castShadow) || Math.hypot(t.x - x, t.z - z) - t.r < t.far;
    }
    for (const l of this.lamps) l.source.power = l.out || (l.building >= 0 ? this.world.buildingState[l.building]! > 2 : this.world.state[l.solid]) ? 0 : l.power * blinkValue(l.code, l.rnd);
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
  // Panes that were shot out shrink to nothing.
  const pane = step(abs(code.sub(Skin.Glass)), 0.5).add(step(abs(code.sub(Blink.Neon)), 0.5)).mul(moved.unglazed);
  mat.positionNode = mix(moved.position, piv.xyz, pane).add(vec3(env.wind.x, 0, env.wind.y).mul(sway).mul(wave).mul(0.3));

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
  const straw = is(Skin.Straw);
  const wood = is(Skin.Wood).add(straw);
  const relief = brickN.xy.mul(brick).add(wallN.xy.mul(concrete.mul(0.7).add(wood.mul(0.4)))).add(ribN.xy.mul(metal)).add(vec2(0.5).mul(float(1).sub(brick).sub(concrete.mul(0.7)).sub(wood.mul(0.4)).sub(metal))).mul(2).sub(1);
  const rust = smoothstep(0.55, 0.78, tone.g.mul(0.6).add(fine.g.mul(0.45))).mul(metal.mul(0.8).add(surf.y.greaterThan(0.7).select(0.3, 0)));
  const burn = moved.burn;
  let color: Vec3 = varying(base) as Vec3;
  const side = n0.x.greaterThan(n0.z).select(vec3(0, 0, 1), vec3(1, 0, 0));
  // With photos: brick, concrete, steel, boards, straw and bark as they really look.
  const real = later(() => {
    const raw = varying(base) as Vec3;
    const lies = n0.y.greaterThan(max(n0.x, n0.z));
    const bark = is(Blink.Sway);
    const boards = is(Skin.Wood);
    const rest = float(1).sub(brick).sub(concrete).sub(boards).sub(straw).sub(bark).clamp(0, 1);
    const own = varying(surf.x);
    const skin = laid(lies.select(at.xz, vec2(n0.x.greaterThan(n0.z).select(at.z, at.x), at.y.negate())) as THREE.Node<'vec2'>, tone.g as Float, [
      { photo: 'brick', metres: 1.15, share: brick as Float, colour: raw.mul(0.8) as Vec3, own: 0.25, rows: true, rough: own as Float },
      { photo: 'concrete', metres: 2.4, share: concrete as Float, colour: raw.mul(0.85) as Vec3, own: 0, bump: 1.3, rough: own as Float },
      { photo: 'planks', metres: 2.1, share: boards as Float, colour: raw.mul(0.85) as Vec3, own: 0.15, rows: true, rough: own as Float },
      { photo: 'turf', metres: 0.9, share: straw as Float, colour: raw as Vec3, own: 0, bump: 2, rough: own as Float },
      { photo: 'bark', metres: 1.3, share: bark as Float, colour: raw.mul(1.25) as Vec3, own: 0.25, bump: 1.6, rough: own as Float },
      { photo: 'steel', metres: 1.6, share: rest as Float, colour: raw.mul(0.95) as Vec3, own: 0, bump: 0.6, rough: own as Float },
    ]);
    const push = lies.select(vec3(skin.slope.x, 0, skin.slope.y), side.mul(skin.slope.x).add(vec3(0, skin.slope.y.negate(), 0)));
    return { ...skin, push: push.add(vec3(0).add(side.mul(relief.x.mul(metal)))) as Vec3 };
  });
  color = color.mul(mix(float(1), brickN.w.mul(1.1).add(0.2), brick)) as Vec3;
  color = either('vec3', () => real().colour, color);
  color = mix(color, vec3(0.1, 0.045, 0.02), rust) as Vec3;
  color = color.mul(tone.r.mul(0.45).add(0.68)).mul(float(1).sub(runs.mul(0.25).mul(float(1).sub(n0.y)))).mul(mix(float(1), fine.g.mul(0.7).add(0.55), wood.add(concrete))) as Vec3;
  color = mix(color, vec3(0.012, 0.011, 0.01).add(fine.g.mul(0.018)), burn) as Vec3;
  const top = smoothstep(0.6, 0.95, normalWorld.y);
  // Sand settles on everything in the desert.
  mat.colorNode = mix(color, vec3(0.42, 0.32, 0.2), env.sand.mul(top.mul(0.4).add(0.12)).mul(float(1).sub(burn)).mul(tone.g));
  const wet = max(top.mul(0.55), smoothstep(0.5, 0.75, runs).mul(0.35)).mul(env.wet);
  mat.roughnessNode = mix(either('float', () => real().rough, varying(surf.x)).add(rust.mul(0.35)), float(0.13), wet.mul(float(1).sub(burn.mul(0.7)))).add(fine.a.sub(0.5).mul(0.08)).clamp(0.04, 1);
  mat.metalnessNode = varying(surf.y).mul(float(1).sub(rust)).mul(float(1).sub(burn.mul(0.8)));
  const shine = varying(glow.mul(blinkNode(code as Float, surf.w as Float)));
  const embers = smoothstep(0.62, 0.82, tone.g.mul(0.5).add(fine.g.mul(0.6))).mul(burn).mul(smoothstep(0, 0.6, sin(env.time.mul(0.9).add(at.x.mul(3))).mul(0.2).add(0.6)));
  mat.emissiveNode = varying(base).mul(shine).mul(env.day.mul(env.sand.oneMinus()).mul(-0.94).add(1)).mul(float(1).sub(burn)).add(vec3(1.3, 0.24, 0.03).mul(embers).mul(0.8));
  const bumps = either('vec3', () => real().push, side.mul(relief.x.mul(0.8)).add(vec3(0, 1, 0).mul(relief.y.mul(0.8)).mul(float(1).sub(n0.y))));
  const n = normalWorld.add(bumps).normalize();
  mat.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  snowed(mat, normalWorld.y as Float, fine.g as Float, float(1).sub(burn.mul(0.7)));
  return mat;
}

/** True under a roof that keeps the rain off. */
export function sheltered(world: World, x: number, y: number, z: number): boolean {
  return world.plan.covered(x, y, z) || world.buildings.some((b) => b.hollow && b.wear < 2 && world.buildingState[b.id]! < 3 && within(b, x, z) && y < b.y + b.h);
}
