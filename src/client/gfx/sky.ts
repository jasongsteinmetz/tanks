// Night sky, storm clouds, the burning horizon and fog.

import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, dot, exp, float, floor, fog, fract, Fn, length, max, mix, normalize, positionLocal, positionWorld, pow, saturate, sin, smoothstep, step, texture, uniform, varying, vec2, vec3,
} from 'three/tsl';
import { MapId } from '../../shared/config.ts';
import { Rng } from '../../shared/math.ts';
import type { Plan } from '../../shared/layout.ts';
import { isPlace } from '../../shared/place.ts';
import { HALF } from '../../shared/world.ts';
import { env } from './env.ts';
import { either } from './photos.ts';
import type { Surfaces } from './textures.ts';

type Vec3 = THREE.Node<'vec3'>;

/** Light in the air in a given direction, which both the sky and the fog use. */
const airLight = Fn(([dir]: [Vec3]) => {
  const low = pow(saturate(float(1).sub(dir.y.abs())), 5);
  // Fires glow behind the skyline to the east and south.
  const glow = pow(saturate(dir.x.mul(0.8).add(dir.z.mul(0.45)).add(0.15)), 3);
  const base = env.fogColor.mul(low.mul(1.2).add(0.55)).add(vec3(0.05, 0.017, 0.004).mul(glow).mul(low));
  const toFlash = pow(saturate(dir.dot(env.flashDir).mul(0.5).add(0.5)), 4);
  // The last light after sunset, brighter near the ground.
  const evening = env.fogColor.mul(low.mul(0.75).add(0.8));
  const night = mix(base, evening, env.dusk);
  const flash = env.flashColor.mul(env.flash).mul(toFlash.mul(0.16).add(0.025));
  // By day dust glows around the sun, and smoke of burning wells darkens the east.
  const toSun = saturate(dir.dot(env.sunDir));
  const smoky = pow(saturate(dir.x.mul(0.75).add(dir.z.mul(0.5)).add(0.1)), 2).mul(low);
  const day = env.fogColor.mul(float(1).add(pow(toSun, 6).mul(0.45).mul(env.cloud.oneMinus()))).mul(float(1).sub(smoky.mul(0.42)));
  return mix(night, day, env.day).add(flash);
});

export class Sky {
  readonly group = new THREE.Group();
  private readonly dome: THREE.Mesh;
  private readonly made = new Map<Plan, THREE.Mesh>();
  private horizon: THREE.Mesh | null = null;
  /** The sky alone, above the colour of the ground, for whatever mirrors it. */
  private readonly alone = new THREE.Scene();
  /** Colour of the ground as light from below, and how high the things around reach up into the sky. */
  private readonly soil = uniform(new THREE.Color(0.2, 0.18, 0.15));
  private readonly rim = uniform(0.3);

  constructor(scene: THREE.Scene, s: Surfaces) {
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
    const dir = normalize(positionLocal);
    const plane = dir.xz.div(max(dir.y, 0).add(0.16));
    const drift = vec2(env.time.mul(0.0035), env.time.mul(0.0016));
    const a = texture(s.noise, plane.mul(0.085).add(drift)).r;
    const b = texture(s.noise, plane.mul(0.21).sub(drift.mul(1.7))).g;
    const cloud = smoothstep(0.32, 0.8, a.mul(0.68).add(b.mul(0.36)));
    const up = smoothstep(-0.02, 0.35, dir.y);
    const air = airLight(dir as Vec3);
    const toFlash = pow(saturate(dir.dot(env.flashDir)), 7);
    const lit = env.flashColor.mul(env.flash).mul(toFlash.mul(1.4).add(0.07)).mul(cloud.mul(0.85).add(0.15));
    // A clear night has stars and a moon.
    const star = dir.mul(170);
    const spark = fract(sin(dot(floor(star), vec3(127.1, 311.7, 74.7))).mul(43758.5453));
    const stars = step(0.9955, spark).mul(smoothstep(0.42, 0.05, length(fract(star).sub(0.5)))).mul(fract(spark.mul(7919)).mul(0.7).add(0.12)).mul(smoothstep(0.03, 0.3, dir.y));
    const toMoon = saturate(dir.dot(env.sunDir));
    const moon = smoothstep(0.99978, 0.99986, toMoon).mul(a.mul(0.5).add(0.55)).add(pow(toMoon, 900).mul(0.06)).add(pow(toMoon, 40).mul(0.007));
    const open = mix(vec3(0.007, 0.012, 0.025), vec3(0.0025, 0.0045, 0.012), up).add(vec3(0.75, 0.85, 1).mul(stars)).add(vec3(0.85, 0.93, 1).mul(moon));
    const veil = mix(vec3(0.004, 0.0055, 0.0085), vec3(0.02, 0.022, 0.027), cloud);
    const late = mix(mix(vec3(0.05, 0.095, 0.2), vec3(0.12, 0.165, 0.255), cloud), env.fogColor.mul(cloud.mul(0.55).add(0.6)), env.cloud);
    const cover = mix(mix(open, veil, env.cloud.max(cloud.mul(0.22))), late, env.dusk);
    // Pale blue above the dust, thin high cloud, and black smoke that drifts over from the wells.
    const rising = smoothstep(0, 0.6, dir.y);
    const thin = smoothstep(0.5, 0.95, a.mul(0.5).add(b.mul(0.55)));
    const blue = mix(vec3(0.94, 1.02, 1.16).mul(env.fogColor), vec3(0.15, 0.29, 0.52), rising.pow(0.7));
    const reek = smoothstep(0.42, 0.78, texture(s.noise, plane.mul(vec2(0.05, 0.11)).add(drift.mul(4))).r).mul(smoothstep(0.03, 0.2, dir.y)).mul(smoothstep(-0.35, 0.75, dir.x.mul(0.75).add(dir.z.mul(0.5)))).mul(0.72);
    const disc = pow(saturate(dir.dot(env.sunDir)), 1400).mul(9).add(pow(saturate(dir.dot(env.sunDir)), 24).mul(0.35));
    const plainBlue = mix(blue, vec3(0.72, 0.7, 0.66), thin.mul(0.35));
    const clear = mix(plainBlue.add(vec3(1, 0.9, 0.7).mul(disc)), vec3(0.075, 0.068, 0.062), reek);
    const grey = mix(vec3(0.68, 0.7, 0.74), vec3(1.16, 1.15, 1.13), cloud).mul(env.fogColor).add(lit);
    // On better graphics clouds have a bright side towards the sun and a grey one below.
    const heaped = (): Vec3 => {
      const flow = dir.xz.div(max(dir.y, 0).add(0.2)).add(drift.mul(6));
      const puff = (at: typeof flow) => texture(s.noise, at.mul(0.036)).r.mul(0.5).add(texture(s.noise, at.mul(0.095).add(0.31)).r.mul(0.28)).add(texture(s.noise, at.mul(0.29)).g.mul(0.14)).add(texture(s.noise, at.mul(0.87)).g.mul(0.08));
      const here = puff(flow);
      const beside = puff(flow.add(normalize(env.sunDir.xz).mul(0.55)) as typeof flow);
      const thick = smoothstep(0.5, 0.7, here);
      const sunny = saturate(here.sub(beside).mul(3.4).add(0.62)).mul(thick.mul(-0.3).add(1));
      const edge = pow(toMoon, 12).mul(thick.oneMinus()).mul(0.9);
      const white = mix(vec3(0.44, 0.5, 0.6), vec3(1.12, 1.08, 1.0), sunny).add(vec3(1, 0.9, 0.7).mul(edge));
      const deep = mix(blue, vec3(0.1, 0.235, 0.5), rising.mul(0.6));
      const veil = mix(deep, vec3(0.72, 0.74, 0.76), thin.mul(0.16)).add(vec3(1, 0.9, 0.7).mul(disc.mul(thick.mul(-0.85).add(1))));
      return mix(mix(veil, white, thick.mul(smoothstep(0, 0.12, dir.y)).mul(0.94)), vec3(0.075, 0.068, 0.062), reek.mul(0.8)) as Vec3;
    };
    const whole = (open: Vec3): Vec3 => {
      const above = mix(mix(air, cover.add(lit), up), mix(air, mix(open, grey, env.cloud), smoothstep(-0.02, 0.2, dir.y)), env.day);
      return mix(above, air, env.thick.mul(smoothstep(1, 0.5, dir.y).mul(0.4).add(0.6))) as Vec3;
    };
    mat.colorNode = whole(either('vec3', heaped, clear));
    // The sun gives its own light and highlights, so the mirrored sky does without its disc. Houses, trees and
    // hills stand in front of the horizon.
    const mirrored = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false });
    const soil = vec3(1).mul(this.soil as never).mul(env.ambient as never) as Vec3;
    const veiled = mix(whole(mix(plainBlue, vec3(0.075, 0.068, 0.062), reek) as Vec3), soil.mul(1.1), smoothstep(this.rim, 0, dir.y).mul(0.75).mul(env.thick.oneMinus()));
    mirrored.colorNode = mix(soil, veiled, smoothstep(-0.03, 0.03, dir.y));
    this.alone.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), mirrored));
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1750, 48, 24), mat);
    this.dome.frustumCulled = false;
    // Behind everything, and drawn last, so that only the part that shows costs time.
    this.dome.renderOrder = 0.7;
    this.group.add(this.dome);
    scene.add(this.group);

    // Fog is thicker near the ground and picks up the colour of the air behind it.
    const toEye = positionWorld.sub(cameraPosition);
    const dist = length(toEye);
    const height = exp(max(positionWorld.y, 0).mul(-0.028));
    const patch = texture(s.noise, positionWorld.xz.mul(0.006).add(drift.mul(3))).r;
    const amount = float(1).sub(exp(dist.mul(env.fogDensity).mul(height.mul(0.8).add(0.2)).mul(patch.mul(0.7).add(0.65)).negate()));
    scene.fogNode = fog(airLight(normalize(toEye) as Vec3), amount);
  }

  /** What shiny things mirror on a map. */
  around(plan: Plan): THREE.Scene {
    const open = plan.id === MapId.Desert;
    if (env.snow.value) this.soil.value.setRGB(0.8, 0.84, 0.9);
    else if (open) this.soil.value.setRGB(0.62, 0.48, 0.31);
    else this.soil.value.setRGB(0.24, 0.22, 0.18);
    this.rim.value = open ? 0.08 : plan.id === MapId.Village ? 0.24 : 0.42;
    return this.alone;
  }

  /** Shows what lies beyond the edge of a map. */
  surround(plan: Plan): void {
    const map = plan.id;
    this.horizon?.removeFromParent();
    // There are a hundred mazes, too many to keep what lies around each.
    for (const [old, mesh] of this.made) if (old.id === MapId.Maze && old !== plan) {
      mesh.geometry.dispose();
      this.made.delete(old);
    }
    this.horizon = this.made.get(plan) ?? (map === MapId.Village || map === MapId.Rothenburg ? this.hills(Math.max(1, (plan.half * 1.42 + 40) / 470)) : map === MapId.Desert ? this.dunes() : this.beyond(plan));
    this.made.set(plan, this.horizon);
    this.group.add(this.horizon);
  }

  /** Real places lie among towers, unless they are open ground. */
  private beyond(plan: Plan): THREE.Mesh {
    const land = isPlace(plan) ? plan.land() : null;
    if (!land?.data.banks) return this.skyline(plan);
    // Behind the corners of the ground, and closer than the sky.
    const near = Math.min(1150, land.reach * 1.42 + 30);
    const rows = [near, (near + 1360) / 2, 1360] as const;
    return land.data.dry ? this.dunes(rows) : this.hills(1, rows);
  }

  /** Wooded hills in three rows. */
  private hills(scale: number, rows?: readonly [number, number, number]): THREE.Mesh {
    const pos: number[] = [];
    const rng = new Rng(4343);
    for (const [near, low, high, tree, step] of rows ? [[rows[0], 10, 30, 7, 5], [rows[1], 24, 62, 7, 6], [rows[2], 48, 118, 8, 7]] as const : [[470, 16, 38, 7, 2.6], [660, 34, 74, 7, 4], [960, 60, 128, 8, 6]] as const) {
      const r = near * scale;
      const n = Math.round((Math.PI * 2 * r) / step);
      const shift = rng.range(0, 6);
      const top = (i: number): number => {
        const a = ((i % n) / n) * Math.PI * 2;
        const roll = Math.sin(a * 3 + shift) * 0.4 + Math.sin(a * 7 + shift * 2.3) * 0.3 + Math.sin(a * 13 + shift * 5.1) * 0.18 + Math.sin(a * 29 + shift) * 0.08;
        return low + (high - low) * (roll * 0.5 + 0.5);
      };
      const at = (i: number, y: number): [number, number, number] => [Math.sin((i / n) * Math.PI * 2) * r, y, Math.cos((i / n) * Math.PI * 2) * r];
      for (let i = 0; i < n; i++) {
        const [a, b] = [top(i), top(i + 1)];
        pos.push(...at(i, -20), ...at(i + 1, -20), ...at(i + 1, b), ...at(i, -20), ...at(i + 1, b), ...at(i, a));
        // Tops of single trees against the sky.
        pos.push(...at(i, a - 1), ...at(i + 1, b - 1), ...at(i + rng.range(0.3, 0.7), Math.max(a, b) + tree * rng.range(0.25, 1)));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
    const dir = normalize(positionWorld.sub(cameraPosition)) as Vec3;
    const dist = length(positionWorld.sub(cameraPosition));
    // Even haze from foot to top, or the tops would seem to float.
    mat.colorNode = airLight(dir).mul(float(1).sub(exp(dist.mul(env.fogDensity).mul(-0.42)).mul(0.95)));
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -9;
    return mesh;
  }

  /** Low ridges of sand, with the stacks and tanks of a refinery far away. Bare and higher ones at given distances. */
  private dunes(rows?: readonly [number, number, number]): THREE.Mesh {
    const pos: number[] = [];
    const rng = new Rng(4444);
    const quad = (a: number, b: number, r: number, y0: number, ya: number, yb: number): void => {
      const at = (t: number, y: number): [number, number, number] => [Math.sin(t) * r, y, Math.cos(t) * r];
      pos.push(...at(a, y0), ...at(b, y0), ...at(b, yb), ...at(a, y0), ...at(b, yb), ...at(a, ya));
    };
    for (const [r, low, high] of rows ? [[rows[0], 8, 26], [rows[1], 20, 58], [rows[2], 40, 120]] as const : [[480, 7, 17], [700, 12, 27], [1050, 18, 44]] as const) {
      const n = 220;
      const shift = rng.range(0, 6);
      const top = (i: number): number => {
        const a = ((i % n) / n) * Math.PI * 2;
        return low + (high - low) * (0.5 + 0.3 * Math.sin(a * 5 + shift) + 0.2 * Math.abs(Math.sin(a * 11 + shift * 2)));
      };
      for (let i = 0; i < n; i++) quad((i / n) * Math.PI * 2, ((i + 1) / n) * Math.PI * 2, r, -20, top(i), top(i + 1));
      if (r !== 700 || rows) continue;
      for (const middle of [0.9, 3.7]) for (let i = 0; i < 26; i++) {
        const a = middle + rng.range(-0.22, 0.22);
        const tall = rng.chance(0.45);
        const w = tall ? rng.range(0.0016, 0.003) : rng.range(0.008, 0.017);
        const h = tall ? rng.range(48, 88) : rng.range(28, 42);
        quad(a - w, a + w, 690, 0, h, h);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
    const dir = normalize(positionWorld.sub(cameraPosition)) as Vec3;
    const dist = length(positionWorld.sub(cameraPosition));
    mat.colorNode = mix(vec3(0.5, 0.427, 0.33).mul(env.ambient), airLight(dir), float(1).sub(exp(dist.mul(env.fogDensity).mul(-1.21))));
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -9;
    return mesh;
  }

  /** Ruined towers beyond the edge of the map, which stand out against flashes. */
  private skyline(plan: Plan): THREE.Mesh {
    // Real places go on beyond their limit, so the towers stand further away.
    const far = isPlace(plan) ? plan.land().reach + 30 : HALF + 55;
    const rng = new Rng(4242);
    const pos: number[] = [];
    // Metres along the wall and up, and a number for each tower. Roofs have a negative one.
    const face: number[] = [];
    const box = (x: number, z: number, w: number, d: number, y0: number, y1: number, tower: number): void => {
      const c: [number, number][] = [[x - w, z - d], [x + w, z - d], [x + w, z + d], [x - w, z + d]];
      for (let i = 0; i < 4; i++) {
        const [px, pz] = c[i]!;
        const [qx, qz] = c[(i + 1) % 4]!;
        const long = i % 2 ? d * 2 : w * 2;
        pos.push(px, y0, pz, qx, y0, qz, qx, y1, qz, px, y0, pz, qx, y1, qz, px, y1, pz);
        face.push(0, y0, tower + i, long, y0, tower + i, long, y1, tower + i, 0, y0, tower + i, long, y1, tower + i, 0, y1, tower + i);
      }
      for (const i of [0, 1, 2, 0, 2, 3]) {
        pos.push(c[i]![0], y1, c[i]![1]);
        face.push(0, 0, -1);
      }
    };
    for (let i = 0; i < 240; i++) {
      const a = (i / 240) * Math.PI * 2 + rng.range(-0.02, 0.02);
      // The map is a square, so its corners reach further out than its sides.
      const r = Math.max(rng.range(410, 720), (far + rng.range(0, 120)) / Math.max(Math.abs(Math.sin(a)), Math.abs(Math.cos(a))));
      // Around a real town the houses are lower than its middle.
      const h = (rng.chance(0.16) ? rng.range(80, 170) : rng.range(18, 70)) * (far > HALF + 55 ? 0.42 : 1);
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r;
      const w = rng.range(7, 19);
      const d = rng.range(7, 19);
      const id = 10 + i * 8;
      if (rng.chance(0.42)) {
        // Torn open by the war: every part of the block ends at another height.
        const cut = rng.range(0.25, 0.6);
        const lean = rng.range(-1, 1);
        for (let k = 0; k < 4; k++) {
          const part = (k + 0.5) / 4;
          const top = h * (1 - cut * Math.min(1, Math.max(0, 0.5 + (part - 0.5) * lean * 1.6 + rng.range(-0.3, 0.3))));
          box(x - w + part * 2 * w, z, w / 4, d, -8, top, id);
          if (rng.chance(0.6)) box(x - w + part * 2 * w + rng.range(-1, 1), z + rng.range(-d, d) * 0.7, w / 9, d / 6, top, top + rng.range(2, 8), id);
        }
      } else {
        const step = h > 50 ? rng.range(0.55, 0.85) : 1;
        box(x, z, w, d, -8, h * step, id);
        if (step < 1) box(x + rng.range(-1, 1), z, w * rng.range(0.55, 0.8), d * rng.range(0.55, 0.8), h * step, h, id);
        box(x + rng.range(-0.4, 0.4) * w, z + rng.range(-0.4, 0.4) * d, w * 0.22, d * 0.22, h, h + rng.range(2, 5), id);
        if (h > 75) box(x, z, 0.5, 0.5, h, h + rng.range(12, 30), -1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('face', new THREE.Float32BufferAttribute(face, 3));
    // The pass that darkens corners reads these. Without them it turns the towers black.
    g.computeVertexNormals();
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide, fog: false });
    const dir = normalize(positionWorld.sub(cameraPosition)) as Vec3;
    // The same haze as in the city, or a far tower would look closer than the house in front of it.
    const dist = length(positionWorld.sub(cameraPosition));
    const low = exp(max(positionWorld.y, 0).mul(-0.028));
    // Here and there somebody still has light. Some windows burn.
    const f = varying(attribute<'vec3'>('face', 'vec3'));
    const tower = floor(f.z.add(0.5));
    const cell = floor(f.xy.div(vec2(3.4, 3.6)));
    const h = fract(sin(vec3(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)), dot(cell, vec2(419.2, 371.9))).add(tower.mul(7.3))).mul(43758.5453));
    const inside = abs(fract(f.xy.div(vec2(3.4, 3.6))).sub(0.5));
    const pane = step(inside.x, 0.3).mul(step(inside.y, 0.28));
    const wall = airLight(dir).mul(float(1).sub(exp(dist.mul(env.fogDensity).mul(low.mul(0.8).add(0.2)).mul(-0.62)).mul(0.95))).add(vec3(0.2, 0.19, 0.175).mul(env.ambient).mul(env.day).mul(pane.mul(step(0, f.z)).mul(-0.5).add(1)).mul(exp(dist.mul(env.fogDensity).mul(-0.62))));
    const lived = fract(sin(tower.mul(12.9898)).mul(43758.5453));
    const lit = step(h.x, lived.mul(lived).mul(0.085)).mul(step(0, f.z)).mul(mix(float(1), float(0.15), env.dark));
    const burning = step(0.93, lived).mul(step(h.y, 0.3)).mul(smoothstep(0.5, 0.9, h.z)).mul(sin(env.time.mul(h.z.mul(5).add(4)).add(h.x.mul(40))).mul(0.3).add(0.7));
    const lamp = mix(vec3(1, 0.62, 0.3), vec3(0.6, 0.8, 1), step(0.8, h.y)).mul(lit).add(vec3(1.3, 0.42, 0.1).mul(burning).mul(step(0, f.z)));
    mat.colorNode = wall.add(lamp.mul(pane).mul(env.day.mul(-0.92).add(1)).mul(env.thick.oneMinus()).mul(exp(dist.mul(-0.0021))).mul(0.85));
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    return mesh;
  }

  update(camera: THREE.Camera): void {
    this.dome.position.copy(camera.position);
  }
}
