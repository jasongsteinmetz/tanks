// Cobbles, muddy lanes, meadows, ploughed fields, shell holes and the stream of the village.

import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, cameraViewMatrix, clamp as tslClamp, cos, float, floor, fract, fwidth, length, max, mix, normalWorldGeometry, positionWorld, sin, smoothstep, texture, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { hashInt, noise2, saturate } from '../../shared/math.ts';
import type { World } from '../../shared/world.ts';
import { MapId } from '../../shared/config.ts';
import { vergeAt } from '../../shared/rothenburg.ts';
import { STREAM, STREAM_LINE } from '../../shared/village.ts';
import { env } from './env.ts';
import { snowed } from './cover.ts';
import { either, later, laid } from './photos.ts';
import { Ground, rainRipples, triSample, type Vec2 } from './ground.ts';
import type { Surfaces } from './textures.ts';
import { type Growth, meadowColour } from './turf.ts';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;

export class VillageGround extends Ground {
  /** Ploughed land and stubble. */
  private field = new Uint8Array(0);

  private pixel(v: number): number {
    return Math.round((v + this.size / 2) * (this.pixels / this.size));
  }

  private middle(i: number): number {
    return (i + 0.5) * (this.size / this.pixels) - this.size / 2;
  }

  constructor(world: World, s: Surfaces) {
    super(world);
    const fields = this.fields();
    this.lay(this.material(this.mask(), fields, s));
    this.group.add(this.water());
  }

  /** A paved town without a stream. */
  private get town(): boolean {
    return this.world.map === MapId.Rothenburg;
  }

  override wetness(x: number, z: number): number {
    return Math.max(this.at(x, z, 0), this.at(x, z, 1) * 0.9);
  }

  override softness(x: number, z: number): number {
    return 1 - Math.min(1, this.at(x, z, 0) + this.at(x, z, 1) * 0.35 + this.at(x, z, 2) * 0.6);
  }

  override get lawn(): number {
    return 0;
  }

  override grows(x: number, z: number): Growth | null {
    if (this.at(x, z, 0) > 0.4 || this.at(x, z, 2) > 0.4) return null;
    const y = this.world.plan.height(x, z);
    if (this.world.plan.wet(x, y - 0.15, z)) return null;
    const worn = this.at(x, z, 1);
    const o = this.spot(x, z);
    if (this.field[o]! > 128) return null;
    // Thin on the crown of a lane and at its edges, none in the ruts.
    if (worn > 0.3) {
      const across = Math.abs((this.cover[o + 3]! / 255 - 0.502) * 12);
      return across < 0.5 && noise2(x / 1.4, z / 1.4, 82) > 0.45 ? [0.07, 0] : null;
    }
    return this.field[o + 1]! > 128 ? [0.17, 1] : [0.27, 0];
  }

  private spot(x: number, z: number): number {
    const clip = (v: number): number => Math.min(this.pixels - 1, Math.max(0, this.pixel(v)));
    return (clip(z) * this.pixels + clip(x)) * 4;
  }

  /** Calls back for every pixel near a place. */
  private around(x: number, z: number, reach: number, fn: (o: number, x: number, z: number) => void): void {
    const i1 = Math.min(this.pixels - 1, this.pixel(x + reach));
    const j1 = Math.min(this.pixels - 1, this.pixel(z + reach));
    for (let j = Math.max(0, this.pixel(z - reach)); j <= j1; j++) for (let i = Math.max(0, this.pixel(x - reach)); i <= i1; i++) fn((j * this.pixels + i) * 4, this.middle(i), this.middle(j));
  }

  /** Cobbles, bare earth, rubble, and the place across the nearest way, in four channels. */
  private mask(): THREE.DataTexture {
    const data = this.cover;
    const { world } = this;
    for (let i = 3; i < data.length; i += 4) data[i] = 128;
    for (const p of world.patches) {
      const channel = p.cover === 'square' ? 0 : p.cover === 'yard' ? 1 : -1;
      if (channel < 0) continue;
      this.around(p.x, p.z, p.hx + p.hz + 4, (o, x, z) => {
        // Nothing in a village ends in a straight line.
        const frayed = (noise2(x / 5, z / 5, 71) - 0.5) * 5 + (noise2(x / 1.6, z / 1.6, 72) - 0.5) * 1.6;
        const a = Math.abs((x - p.x) * p.cos - (z - p.z) * p.sin) - p.hx;
        const b = Math.abs((x - p.x) * p.sin + (z - p.z) * p.cos) - p.hz;
        if (Math.max(a, b) < frayed) data[o + channel] = 255;
      });
    }
    // Lanes first, so that cobbled streets run through where they cross.
    for (const surface of ['rail', 'dirt', 'cobble'] as const) {
      for (const path of world.paths) {
        if (path.surface !== surface) continue;
        const half = path.half + (surface === 'cobble' ? 0.15 : 0.3);
        for (let k = 1; k < path.points.length; k++) {
          const [ax, az] = path.points[k - 1]!;
          const dx = path.points[k]![0] - ax;
          const dz = path.points[k]![1] - az;
          const len = Math.hypot(dx, dz);
          this.around(ax + dx / 2, az + dz / 2, half + len / 2 + 0.8, (o, x, z) => {
            const t = saturate(((x - ax) * dx + (z - az) * dz) / (len * len));
            const across = ((x - ax) * dz - (z - az) * dx) / len;
            if (Math.hypot(x - ax - dx * t, z - az - dz * t) > half + (noise2(x / 2.2, z / 2.2, 73) - 0.5) * 1.5) return;
            if (surface === 'cobble') {
              data[o] = 255;
              data[o + 1] = 0;
            } else data[o + (surface === 'rail' ? 2 : 1)] = data[o]! ? 0 : 255;
            data[o + 3] = 128 + 127 * Math.max(-1, Math.min(1, across / 6));
          });
        }
      }
    }
    for (const h of world.holes) this.around(h.x, h.z, h.r * 1.3, (o, x, z) => {
      if (Math.hypot(x - h.x, z - h.z) < h.r * 1.2) data[o + 1] = Math.max(data[o + 1]!, 255);
    });
    for (const m of world.mounds) {
      if (m.building >= 0) continue;
      this.around(m.x, m.z, m.hx + m.hz, (o, x, z) => {
        const a = Math.abs((x - m.x) * m.cos - (z - m.z) * m.sin) / (m.hx + 0.8);
        const b = Math.abs((x - m.x) * m.sin + (z - m.z) * m.cos) / (m.hz + 0.8);
        if (a < 1 && b < 1) data[o + 2] = 255;
      });
    }
    // Earth is trodden bare around the houses.
    for (const b of world.buildings) {
      this.around(b.x, b.z, b.hx + b.hz + 2, (o, x, z) => {
        const d = Math.max(Math.abs((x - b.x) * b.cos - (z - b.z) * b.sin) - b.hx, Math.abs((x - b.x) * b.sin + (z - b.z) * b.cos) - b.hz);
        // In the town the paving runs up to the houses.
        if (this.town && d < 1.5 && d > -0.5 && vergeAt(x, z) < 3) data[o] = 255;
        if (d < 1.4 && !data[o]) data[o + 1] = Math.max(data[o + 1]!, d < 0 ? 255 : 190 * (1 - d / 1.4));
        if (d < 0 && b.wear === 2) data[o + 2] = 210;
      });
    }
    for (const d of world.decks) this.around(0, (d.z0 + d.z1) / 2, d.x1 + (d.z1 - d.z0) / 2, (o, x, z) => {
      if (x > d.x0 && x < d.x1 && z > d.z0 && z < d.z1) data[o] = 255;
    });
    return this.picture(data);
  }

  /** Ploughed land and stubble, with the direction in which they were worked. */
  private fields(): THREE.DataTexture {
    const data = (this.field = new Uint8Array(this.pixels * this.pixels * 4));
    for (let i = 0; i < data.length; i += 4) {
      data[i + 2] = 255;
      data[i + 3] = 128;
    }
    for (const p of this.world.patches) {
      const channel = p.cover === 'plough' ? 0 : p.cover === 'stubble' ? 1 : -1;
      if (channel < 0) continue;
      this.around(p.x, p.z, p.hx + p.hz, (o, x, z) => {
        const a = Math.abs((x - p.x) * p.cos - (z - p.z) * p.sin) - p.hx;
        const b = Math.abs((x - p.x) * p.sin + (z - p.z) * p.cos) - p.hz;
        const d = Math.max(a, b);
        if (d > 3) return;
        data[o + 2] = 128 + 127 * p.cos;
        data[o + 3] = 128 + 127 * p.sin;
        if (d < 0) data[o + channel] = 255;
      });
    }
    if (this.town) {
      // Setts lie in rows across a street, so streets that run east and west need them turned.
      for (const path of this.world.paths) {
        for (let k = 1; k < path.points.length; k++) {
          const [[ax, az], [bx, bz]] = [path.points[k - 1]!, path.points[k]!];
          if (Math.abs(bx - ax) < Math.abs(bz - az)) continue;
          const len = Math.hypot(bx - ax, bz - az);
          this.around((ax + bx) / 2, (az + bz) / 2, len / 2 + path.half + 1, (o, x, z) => {
            const t = saturate(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (len * len));
            if (Math.hypot(x - ax - (bx - ax) * t, z - az - (bz - az) * t) < path.half) data[o + 3] = 255;
          });
        }
      }
      // Slabs along the houses.
      for (const b of this.world.buildings) this.around(b.x, b.z, b.hx + b.hz + 2, (o, x, z) => {
        const d = Math.max(Math.abs((x - b.x) * b.cos - (z - b.z) * b.sin) - b.hx, Math.abs((x - b.x) * b.sin + (z - b.z) * b.cos) - b.hz);
        if (d < 1.35) data[o + 1] = 255;
      });
    }
    return this.picture(data);
  }

  private material(maskTex: THREE.DataTexture, fieldTex: THREE.DataTexture, s: Surfaces): THREE.MeshStandardNodeMaterial {
    const mat = new THREE.MeshStandardNodeMaterial();
    const wp = positionWorld.xz;
    const broad = texture(s.noise, wp.mul(1 / 46));
    const mid = texture(s.noise, wp.mul(1 / 11));
    const fine = texture(s.noise, wp.mul(0.43));
    const close = texture(s.noise, wp.mul(1.7));
    const mask = texture(maskTex, wp.div(this.size).add(0.5));
    const field = texture(fieldTex, wp.div(this.size).add(0.5));
    const dist = length(positionWorld.sub(cameraPosition));
    const near = smoothstep(75, 12, dist);
    const ragged = mid.g.sub(0.5).mul(0.5).add(fine.g.sub(0.5).mul(0.35));
    const steep = smoothstep(0.95, 0.8, normalWorldGeometry.y);
    // Banks of the stream and the bottoms of shell holes.
    const bank = this.town ? float(0) : smoothstep(-0.25, -1.1, positionWorld.y.add(ragged.mul(0.5)));
    const stone = smoothstep(0.4, 0.6, mask.r.add(ragged.mul(0.16)));
    const rubble = smoothstep(0.3, 0.7, mask.b.add(ragged.mul(0.4)));
    const lane = smoothstep(0.35, 0.65, mask.g.add(ragged.mul(0.62))).max(bank).max(steep.mul(0.75)).mul(float(1).sub(stone));
    const plough = smoothstep(0.35, 0.65, field.r.add(ragged.mul(0.4))).mul(float(1).sub(lane)).mul(float(1).sub(stone));
    const stubble = this.town ? float(0) : smoothstep(0.35, 0.65, field.g.add(ragged.mul(0.5))).mul(float(1).sub(lane)).mul(float(1).sub(stone));
    const across = mask.a.sub(0.502).mul(12);

    // Rounded setts, laid in rows that are never quite straight.
    const { town } = this;
    const warp = vec2(mid.r, mid.g).sub(0.5).mul(town ? 0.08 : 0.5);
    const turned = town ? mix(wp, wp.yx, smoothstep(0.7, 0.75, field.a)) : wp;
    const slab = town ? smoothstep(0.45, 0.55, field.g).mul(stone) : float(0);
    const cp = turned.add(warp).div(town ? mix(vec2(0.25, 0.165), vec2(0.4, 0.27), smoothstep(0.45, 0.55, field.g)) : vec2(0.21, 0.17));
    const crow = floor(cp.y);
    const cu = vec2(cp.x.add(fract(crow.mul(0.5))).add(fract(sin(crow.mul(12.9)).mul(43.7)).mul(0.3)), cp.y);
    const cell = floor(cu);
    const cf = fract(cu).sub(0.5);
    const sett = fract(sin(cell.dot(vec2(12.98, 78.23))).mul(43758.54));
    const sharp = smoothstep(0.6, 0.15, max(fwidth(cp.x), fwidth(cp.y)));
    const box = max(cf.x.abs(), cf.y.abs());
    const gap = town ? smoothstep(mix(float(0.38), float(0.455), slab), mix(float(0.48), float(0.49), slab), box) : smoothstep(0.36, 0.48, box);
    const cobble = mix(mix(vec3(0.082, 0.08, 0.076), vec3(0.125, 0.113, 0.098), sett), mix(vec3(0.15, 0.143, 0.128), vec3(0.19, 0.178, 0.155), sett), slab).mul(broad.g.mul(0.5).add(0.68)).mul(mix(float(0.78), gap.mul(-0.72).add(1), sharp));
    const muddied = smoothstep(0.52, 0.72, mid.r.mul(0.6).add(broad.g.mul(0.5)));

    const mud = mix(vec3(0.058, 0.042, 0.028), vec3(0.036, 0.027, 0.019), mid.r).mul(fine.g.mul(0.6).add(0.62));
    const green = smoothstep(0.3, 0.62, mid.r.add(fine.g.mul(0.35)).sub(0.12));
    const grass = mix(vec3(0.046, 0.039, 0.02), mix(vec3(0.026, 0.037, 0.013), vec3(0.036, 0.046, 0.016), broad.g), green).mul(close.g.mul(0.65).add(0.55)).mul(fine.g.mul(0.4).add(0.75));

    // Wheels and tracks have cut two pairs of ruts into every lane.
    const wander = mid.g.sub(0.5).mul(0.7);
    const rutAt = across.abs().add(wander);
    const rut = (at: number, w: number): Float => smoothstep(w, w * 0.35, rutAt.sub(at).abs()) as Float;
    const drivenOn = mask.g.mul(float(1).sub(stone));
    const ruts = max(rut(1.05, 0.34), rut(2.5, 0.42).mul(0.8)).mul(drivenOn);
    const crown = smoothstep(0.75, 0.2, rutAt).mul(drivenOn).mul(green);

    const dir = field.ba.sub(0.502).mul(2.01);
    const row = wp.x.mul(dir.x).sub(wp.y.mul(dir.y)).add(mid.g.mul(0.35));
    const wave = row.mul((Math.PI * 2) / 0.78);
    const clear = smoothstep(120, 20, dist);
    const furrow = sin(wave);
    const earth = vec3(0.05, 0.034, 0.022).mul(furrow.mul(0.42).mul(clear).add(0.8)).mul(fine.g.mul(0.8).add(0.55)).mul(close.g.mul(0.5).add(0.72));
    const straw = smoothstep(0.35, 0.9, sin(row.mul((Math.PI * 2) / 0.32))).mul(close.b.oneMinus()).mul(clear).add(clear.oneMinus().mul(0.35));
    const reaped = mix(vec3(0.05, 0.039, 0.023), vec3(0.17, 0.132, 0.062), straw.mul(0.8).add(close.g.mul(0.2))).mul(fine.g.mul(0.5).add(0.65));

    const debris = mix(vec3(0.09, 0.08, 0.066), vec3(0.1, 0.048, 0.034), smoothstep(0.5, 0.7, close.r)).mul(fine.g.mul(0.9).add(0.42)).mul(close.b.mul(-0.4).add(1));
    let color: Vec3 = mix(grass, earth, plough) as Vec3;
    color = mix(color, reaped, stubble) as Vec3;
    color = mix(color, mix(mix(mud, grass, crown.mul(0.85)), mud.mul(0.55), ruts), lane) as Vec3;
    color = mix(color, mix(cobble, mud, muddied.mul(town ? 0.18 : 0.7)), stone) as Vec3;
    color = mix(color, debris, rubble) as Vec3;

    const low = broad.r.mul(0.55).add(mid.r.mul(0.35)).add(0.05);
    const flat = smoothstep(0.985, 0.998, normalWorldGeometry.y);
    const dips = low.sub(ruts.mul(0.13)).sub(gap.mul(sharp).mul(stone).mul(0.05)).add(furrow.mul(0.1).add(0.03).mul(plough)).add(stubble.mul(0.06)).add(float(1).sub(lane).sub(stone).clamp(0, 1).mul(0.12)).add(rubble.mul(0.3)).add(crown.mul(0.1));
    const puddle = smoothstep(0.425, 0.38, dips).mul(flat).mul(env.snow.oneMinus()).mul(town ? env.film.mul(stone).mul(-0.94).add(1) : 1);
    const damp = smoothstep(0.66, 0.42, dips);

    const lumps = texture(s.concrete, wp.mul(0.4));
    const clods = texture(s.asphalt, wp.mul(0.11));
    const sides = vec2(dir.x, dir.y.negate()).mul(cos(wave)).mul(plough).mul(clear).mul(-0.55);
    const dome = cf.mul(smoothstep(0.1, 0.5, box)).mul(1.7).mul(sharp).add(vec2(sett.sub(0.5), fract(sett.mul(7.7)).sub(0.5)).mul(0.22)).mul(stone).mul(muddied.mul(-0.6).add(1));
    const soft = lumps.xy.mul(2).sub(1).mul(0.8).add(clods.xy.mul(2).sub(1).mul(0.9)).mul(mix(float(1), mix(float(0.35), float(0.1), env.film), stone)).mul(rubble.mul(0.7).add(1));
    const rain = rainRipples(wp as Vec2).mul(env.rain.mul(1.4).min(1));
    // After the rain a thin film of water lies on the stones and carries the light of the lamps.
    const film = env.film.mul(env.day.mul(-0.35).add(1)).mul(stone).mul(float(1).sub(rubble));
    const slope = soft.add(dome).add(sides).mul(float(1).sub(puddle)).mul(env.snow.mul(-0.6).add(1)).add(rain.mul(puddle.mul(0.55).add(0.04)).mul(near));
    // Far away a wet street is as smooth as a mirror that has gone blind.
    const calm = mix(float(1), smoothstep(60, 14, dist).mul(0.6).add(0.4), film);
    const n = normalWorldGeometry.add(vec3(slope.x, 0, slope.y).mul(calm)).normalize();
    const wetStone = mix(vec3(1), mix(vec3(0.25, 0.28, 0.32), vec3(0.46, 0.47, 0.48), slab), film);
    const dryish = mix(mix(float(0.95), float(0.68), lane), float(0.5), stone).add(rubble.mul(0.3));
    const worn = dryish.sub(damp.mul(0.24)).add(fine.a.sub(0.5).mul(0.16));
    const glossy = mix(float(0.27), mix(float(0.2), float(0.34), sett), sharp).add(gap.mul(sharp).mul(0.3)).add(slab.mul(0.06));

    // With photos: the same places and colours, but every surface has the grain of a real one.
    const real = later(() => {
      const open = float(1).sub(stone).mul(float(1).sub(rubble));
      const field = open.mul(float(1).sub(lane));
      const soil = mix(vec3(0.078, 0.057, 0.038), vec3(0.05, 0.038, 0.027), mid.r).mul(fine.g.mul(0.3).add(0.82));
      const turf = meadowColour(s, wp as Vec2, 0);
      const turned = vec3(0.07, 0.049, 0.032).mul(furrow.mul(0.36).mul(clear).add(0.86)).mul(mid.g.mul(0.4).add(0.8));
      const cut = mix(vec3(0.075, 0.058, 0.034), vec3(0.2, 0.158, 0.076), straw.mul(0.8).add(close.g.mul(0.2)));
      const grassy = crown.mul(0.85).mul(lane);
      const skin = laid(wp as Vec2, mid.g as Float, [
        { photo: 'meadow', metres: 2.7, share: field.mul(float(1).sub(plough)).mul(float(1).sub(stubble)).add(grassy.mul(open)) as Float, colour: turf as Vec3, own: 0.5, bump: 1.2 },
        { photo: 'mud', metres: 2.3, share: open.mul(lane.sub(grassy).max(plough)) as Float, colour: mix(soil.mul(mix(float(1), float(0.72), ruts)), turned, plough) as Vec3, bump: 1.25, rough: mix(float(0.78), float(0.93), plough) as Float },
        { photo: 'stony', metres: 3.1, share: field.mul(stubble) as Float, colour: cut as Vec3, bump: 0.9, rough: 0.95 },
        { photo: town ? 'concrete' : 'cobble', metres: town ? 1.7 : 2.1, share: stone.mul(float(1).sub(rubble)) as Float, colour: (town ? cobble.mul(1.12) : mix(vec3(0.118, 0.112, 0.102), vec3(0.098, 0.08, 0.06), muddied).mul(broad.g.mul(0.4).add(0.8))) as Vec3, own: town ? 0 : 0.35, bump: town ? 1.5 : 1.35, rough: 0.62, rows: !town },
        { photo: 'gravel', metres: 1.9, share: rubble as Float, colour: debris as Vec3, bump: 1.6, rough: 0.9 },
      ]);
      // Water fills the gaps first, and less of it stands about on dry days.
      const deep = town ? dips : dips.add(skin.height.sub(0.5).mul(0.09)).add(env.wet.oneMinus().mul(mix(float(0.09), float(0.045), stone)));
      const pool = smoothstep(0.425, 0.39, deep).mul(flat).mul(env.snow.oneMinus()).mul(town ? env.film.mul(stone).mul(-0.94).add(1) : 1);
      const moist = smoothstep(0.62, 0.42, deep);
      const lean = skin.slope.mul(rubble.mul(0.5).add(1)).add(town ? dome : dome.mul(0)).add(sides).add(clods.xy.mul(2).sub(1).mul(0.35).mul(open)).mul(float(1).sub(pool)).mul(env.snow.mul(-0.6).add(1)).add(rain.mul(pool.mul(0.55).add(0.04)).mul(near));
      const bent = normalWorldGeometry.add(vec3(lean.x, 0, lean.y).mul(calm)).normalize();
      return {
        normal: cameraViewMatrix.mul(vec4(bent, 0)).xyz.normalize(),
        colour: skin.colour.mul(wetStone).mul(mix(float(1), float(0.62), moist)).mul(mix(float(1), float(0.42), pool)).mul(skin.height.mul(0.5).add(0.72)),
        rough: tslClamp(mix(mix(skin.rough.sub(moist.mul(0.2)), glossy, film), float(0.035), pool), 0.03, 1),
      };
    });
    mat.normalNode = either('vec3', () => real().normal, cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize());
    mat.colorNode = either('vec3', () => real().colour, color.mul(wetStone).mul(mix(float(1), float(0.6), damp)).mul(mix(float(1), float(0.42), puddle)).mul(lumps.w.mul(0.45).add(0.66)));
    mat.roughnessNode = either('float', () => real().rough, tslClamp(mix(mix(worn, glossy, film), float(0.035), puddle), 0.03, 1));
    mat.metalnessNode = float(0);
    snowed(mat, normalWorldGeometry.y, fine.g, mix(float(1), smoothstep(0.3, 0.62, mid.r.mul(0.75).add(fine.g.mul(0.25))).mul(0.5).add(0.4), max(stone, ruts)));
    return mat;
  }

  /** The stream, and the water that stands in some shell holes. */
  private water(): THREE.Mesh {
    const pos: number[] = [];
    const flow: number[] = [];
    const n = this.town ? 0 : STREAM_LINE.length;
    const side = (i: number): [number, number] => {
      const [ax, az] = STREAM_LINE[Math.max(0, i - 1)]!;
      const [bx, bz] = STREAM_LINE[Math.min(n - 1, i + 1)]!;
      const len = Math.hypot(bx - ax, bz - az);
      return [(bz - az) / len, -(bx - ax) / len];
    };
    const wide = 8.5;
    for (let i = 1; i < n; i++) {
      const [a, b] = [STREAM_LINE[i - 1]!, STREAM_LINE[i]!];
      const [p, q] = [side(i - 1), side(i)];
      const corner = (c: readonly [number, number], s: [number, number], k: number, along: number): void => {
        pos.push(c[0] + s[0] * k * wide, STREAM.water, c[1] + s[1] * k * wide);
        flow.push(k * wide, along * 3, 1);
      };
      for (const [c, s, k, l] of [[a, p, -1, i - 1], [b, q, 1, i], [a, p, 1, i - 1], [a, p, -1, i - 1], [b, q, -1, i], [b, q, 1, i]] as const) corner(c, s, k, l);
    }
    for (const h of this.world.holes) {
      if (hashInt(Math.round(h.x), Math.round(h.z), 5) % 10 > 5) continue;
      const y = this.world.plan.height(h.x, h.z) + h.r * 0.075;
      for (let i = 0; i < 14; i++) {
        const [a, b] = [(i / 14) * Math.PI * 2, ((i + 1) / 14) * Math.PI * 2];
        pos.push(h.x, y, h.z, h.x + Math.sin(a) * h.r * 0.75, y, h.z + Math.cos(a) * h.r * 0.75, h.x + Math.sin(b) * h.r * 0.75, y, h.z + Math.cos(b) * h.r * 0.75);
        for (let k = 0; k < 3; k++) flow.push(0, 0, 0);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('stream', new THREE.Float32BufferAttribute(flow, 3));
    const up = new Float32Array(pos.length);
    for (let i = 1; i < up.length; i += 3) up[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(up, 3));
    const mat = new THREE.MeshStandardNodeMaterial();
    const f = varying(attribute<'vec3'>('stream', 'vec3'));
    const wp = positionWorld.xz;
    const run = vec2(f.x, f.y.sub(env.time.mul(0.9)));
    const wave = (at: Vec2, scale: number): Vec2 => {
      const e = 0.3;
      const h = (dx: number, dz: number) => triSample(at.add(vec2(dx, dz)).mul(scale) as Vec2);
      return vec2(h(-e, 0).sub(h(e, 0)), h(0, -e).sub(h(0, e))) as Vec2;
    };
    const moving = wave(run as Vec2, 0.21).mul(0.13).add(wave(run.mul(vec2(1, 0.7)) as Vec2, 0.74).mul(0.09)).mul(f.z);
    const rain = rainRipples(wp as Vec2).mul(env.rain.mul(1.4).min(1)).mul(0.24);
    const slope = moving.add(rain).mul(smoothstep(110, 15, length(positionWorld.sub(cameraPosition))));
    mat.colorNode = mix(vec3(0.012, 0.011, 0.008), vec3(0.006, 0.01, 0.009), f.z);
    mat.roughnessNode = float(0.06);
    mat.normalNode = cameraViewMatrix.mul(vec4(vec3(slope.x, 1, slope.y).normalize(), 0)).xyz.normalize();
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    return mesh;
  }
}
