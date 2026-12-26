// Sand with wind ripples, worn asphalt, the runway, salt pans and lakes of spilled oil.

import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, cameraViewMatrix, clamp as tslClamp, float, floor, fract, fwidth, length, max, min, mix, normalWorldGeometry, positionWorld, sin, smoothstep, texture, vec2, vec3, vec4,
} from 'three/tsl';
import { noise2, saturate } from '../../shared/math.ts';
import type { Patch, World } from '../../shared/world.ts';
import { env } from './env.ts';
import { Ground, MASK, SIZE, type Vec2 } from './ground.ts';
import { either, laid, later } from './photos.ts';
import type { Surfaces } from './textures.ts';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;

const K = MASK / SIZE;
const pixel = (v: number): number => Math.round((v + SIZE / 2) * K);
const middle = (i: number): number => (i + 0.5) / K - SIZE / 2;

export class DesertGround extends Ground {
  constructor(world: World, s: Surfaces) {
    super(world);
    this.lay(this.material(this.ways(), this.covers(), s, world.patches.find((p) => p.cover === 'runway')!));
  }

  /** Nothing here splashes. */
  override wetness(): number {
    return 0;
  }

  override softness(x: number, z: number): number {
    return 1 - Math.min(1, this.at(x, z, 0) * 0.8 + this.at(x, z, 2) * 0.5);
  }

  private around(x: number, z: number, reach: number, fn: (o: number, x: number, z: number) => void): void {
    const i1 = Math.min(MASK - 1, pixel(x + reach));
    const j1 = Math.min(MASK - 1, pixel(z + reach));
    for (let j = Math.max(0, pixel(z - reach)); j <= j1; j++) for (let i = Math.max(0, pixel(x - reach)); i <= i1; i++) fn((j * MASK + i) * 4, middle(i), middle(j));
  }

  /** Asphalt, tracks in the sand, rubble, and the place across the nearest way, in four channels. */
  private ways(): THREE.DataTexture {
    const data = this.cover;
    const { world } = this;
    for (let i = 3; i < data.length; i += 4) data[i] = 128;
    for (const surface of ['dirt', 'asphalt'] as const) for (const path of world.paths) {
      if (path.surface !== surface) continue;
      const half = path.half + (surface === 'asphalt' ? 0.2 : 0.4);
      for (let k = 1; k < path.points.length; k++) {
        const [ax, az] = path.points[k - 1]!;
        const dx = path.points[k]![0] - ax;
        const dz = path.points[k]![1] - az;
        const len = Math.hypot(dx, dz);
        this.around(ax + dx / 2, az + dz / 2, half + len / 2 + 1, (o, x, z) => {
          const t = saturate(((x - ax) * dx + (z - az) * dz) / (len * len));
          if (Math.hypot(x - ax - dx * t, z - az - dz * t) > half + (noise2(x / 2.2, z / 2.2, 73) - 0.5) * (surface === 'asphalt' ? 0.9 : 2)) return;
          if (surface === 'asphalt') data[o + 1] = 0;
          data[o + (surface === 'asphalt' ? 0 : 1)] = 255;
          data[o + 3] = 128 + 127 * Math.max(-1, Math.min(1, ((x - ax) * dz - (z - az) * dx) / len / 7));
        });
      }
    }
    for (const m of world.mounds) if (m.building < 0) this.around(m.x, m.z, m.hx + m.hz, (o, x, z) => {
      const a = Math.abs((x - m.x) * m.cos - (z - m.z) * m.sin) / (m.hx + 0.8);
      const b = Math.abs((x - m.x) * m.sin + (z - m.z) * m.cos) / (m.hz + 0.8);
      if (a < 1 && b < 1) data[o + 2] = 255;
    });
    for (const b of world.buildings) if (b.wear === 2) this.around(b.x, b.z, b.hx + b.hz, (o, x, z) => {
      if (Math.max(Math.abs((x - b.x) * b.cos - (z - b.z) * b.sin) - b.hx, Math.abs((x - b.x) * b.sin + (z - b.z) * b.cos) - b.hz) < 0) data[o + 2] = 200;
    });
    return this.picture(data);
  }

  /** Concrete, oil, salt and scorched sand. */
  private covers(): THREE.DataTexture {
    const { world } = this;
    const data = new Uint8Array(MASK * MASK * 4);
    for (const p of world.patches) {
      const paved = p.cover === 'runway' || p.cover === 'pad';
      this.around(p.x, p.z, p.hx + p.hz + 6, (o, x, z) => {
        const u = (x - p.x) * p.cos - (z - p.z) * p.sin;
        const v = (x - p.x) * p.sin + (z - p.z) * p.cos;
        if (paved) {
          if (Math.max(Math.abs(u) - p.hx, Math.abs(v) - p.hz) < (noise2(x / 3, z / 3, 74) - 0.5) * 0.7) data[o] = 255;
          return;
        }
        // Spills and pans are round, with frayed shores.
        const d = Math.hypot(u / p.hx, v / p.hz) - (noise2(x / 7, z / 7, 75) - 0.5) * 0.75 - (noise2(x / 2.4, z / 2.4, 76) - 0.5) * 0.2;
        if (p.cover === 'oil') data[o + 1] = Math.max(data[o + 1]!, 255 * saturate((1.05 - d) / 0.3));
        else if (p.cover === 'salt') data[o + 2] = Math.max(data[o + 2]!, 255 * saturate((1.1 - d) / 0.5));
      });
    }
    for (const h of world.holes) this.around(h.x, h.z, h.r * 2.2, (o, x, z) => {
      const d = Math.hypot(x - h.x, z - h.z) / h.r;
      data[o + 3] = Math.max(data[o + 3]!, 190 * saturate((1.8 - d - (noise2(x / 1.7, z / 1.7, 77) - 0.5) * 1.2) / 1.1));
    });
    for (const f of world.fires) this.around(f.x, f.z, f.size * 4, (o, x, z) => {
      data[o + 3] = Math.max(data[o + 3]!, 255 * saturate(1.5 - Math.hypot(x - f.x, z - f.z) / (f.size * 2.2) - (noise2(x / 2, z / 2, 78) - 0.5)));
    });
    return this.picture(data);
  }

  private material(wayTex: THREE.DataTexture, coverTex: THREE.DataTexture, s: Surfaces, strip: Patch): THREE.MeshStandardNodeMaterial {
    const mat = new THREE.MeshStandardNodeMaterial();
    const wp = positionWorld.xz;
    const broad = texture(s.noise, wp.mul(1 / 61));
    const mid = texture(s.noise, wp.mul(1 / 13));
    const fine = texture(s.noise, wp.mul(0.43));
    const close = texture(s.noise, wp.mul(1.9));
    const way = texture(wayTex, wp.div(SIZE).add(0.5));
    const cover = texture(coverTex, wp.div(SIZE).add(0.5));
    const dist = length(positionWorld.sub(cameraPosition));
    const near = smoothstep(70, 10, dist);
    const ragged = mid.g.sub(0.5).mul(0.35).add(fine.g.sub(0.5).mul(0.3));
    const N = normalWorldGeometry;
    // Sand has blown over the roads in long tongues.
    const blown = smoothstep(0.66, 0.82, texture(s.noise, vec2(wp.x.mul(0.02).add(wp.y.mul(0.012)), wp.y.mul(0.05).sub(wp.x.mul(0.02)))).r.mul(0.7).add(mid.g.mul(0.35)));
    const road = smoothstep(0.42, 0.58, way.r.add(ragged.mul(0.35))).mul(blown.mul(-0.92).add(1));
    const slab = smoothstep(0.42, 0.58, cover.r.add(ragged.mul(0.25))).mul(blown.mul(-0.8).add(1));
    const oil = smoothstep(0.42, 0.6, cover.g.add(ragged.mul(0.25))).mul(smoothstep(0.96, 0.99, N.y));
    const seep = smoothstep(0.02, 0.45, cover.g.add(ragged.mul(0.35)));
    const salt = smoothstep(0.25, 0.75, cover.b.add(ragged.mul(0.6)));
    const rubble = smoothstep(0.3, 0.7, way.b.add(ragged.mul(0.6)));
    const hard = max(road, slab);
    const loose = float(1).sub(hard).mul(float(1).sub(oil));

    // Ripples run across the wind, bend around each other and fade far away.
    const warp = mid.r.sub(0.5).mul(5).add(broad.g.mul(9)).add(fine.r.sub(0.5).mul(0.7));
    const phase = wp.x.mul(0.82).add(wp.y.mul(0.57)).mul(2).add(warp).mul(6.283 / 0.62);
    const crisp = smoothstep(1.6, 0.4, fwidth(phase));
    const windward = smoothstep(0.35, 0.6, broad.r.mul(0.6).add(mid.g.mul(0.5)));
    const track = way.g.mul(float(1).sub(hard));
    const rippled = windward.mul(loose).mul(crisp).mul(float(1).sub(track.mul(0.85))).mul(float(1).sub(salt)).mul(float(1).sub(rubble));
    const wave = sin(phase);

    const pale = mix(vec3(0.5, 0.365, 0.215), vec3(0.58, 0.445, 0.28), broad.r);
    const sand = mix(pale, vec3(0.42, 0.285, 0.16), smoothstep(0.55, 0.8, mid.g).mul(0.5)).mul(fine.g.mul(0.16).add(0.9)).mul(close.g.mul(0.14).add(0.92)).mul(wave.mul(rippled).mul(0.07).add(1));
    // Stones lie where the wind has carried the sand away.
    const gc = floor(wp.div(0.34));
    const gh = fract(sin(vec3(gc.x.mul(127.1).add(gc.y.mul(311.7)), gc.x.mul(269.5).add(gc.y.mul(183.3)), gc.x.mul(41.2).add(gc.y.mul(97.1)))).mul(43758.55));
    const stone = smoothstep(0.02, -0.01, length(fract(wp.div(0.34)).sub(gh.xy.mul(0.6).add(0.2))).sub(gh.z.mul(0.16))).mul(float(1).sub(windward)).mul(loose).mul(near).mul(smoothstep(0.45, 0.6, mid.b.oneMinus().mul(0.5).add(gh.x.mul(0.5))));
    let color: Vec3 = mix(sand, vec3(0.27, 0.2, 0.135).mul(gh.y.mul(0.7).add(0.7)), stone.mul(0.8)) as Vec3;
    // Wheels have pressed the tracks darker, with a crest between.
    const across = way.a.sub(0.502).mul(14);
    const rutAt = across.abs().add(mid.g.sub(0.5).mul(0.9));
    const rut = (at: number, w: number): Float => smoothstep(w, w * 0.3, rutAt.sub(at).abs()) as Float;
    const ruts = max(rut(1.1, 0.42), rut(2.6, 0.5).mul(0.75)).mul(track);
    color = color.mul(track.mul(-0.1).add(1)).mul(ruts.mul(-0.2).add(1)) as Vec3;
    color = mix(color, vec3(0.7, 0.66, 0.58).mul(fine.g.mul(0.2).add(0.85)).mul(mid.b.mul(-0.25).add(1)), salt.mul(0.75)) as Vec3;
    color = mix(color, vec3(0.44, 0.34, 0.23).mul(fine.g.mul(0.7).add(0.5)).mul(close.b.mul(-0.35).add(1)), rubble.mul(0.85)) as Vec3;

    // Asphalt bleached by the sun, with cracks, patches and faded lines.
    const line = (d: Float): Float => smoothstep(0.02, -0.02, d) as Float;
    const dash = smoothstep(0.02, 0, abs(fract(wp.x.div(11)).sub(0.5)).sub(0.22));
    const worn = smoothstep(0.3, 0.55, fine.g.mul(0.6).add(mid.r.mul(0.35)));
    const wide = smoothstep(0.7, 0.8, way.r);
    const lines = line(across.abs().sub(0.09) as Float).mul(dash).add(line(across.abs().sub(5.5).abs().sub(0.08) as Float)).mul(worn).mul(wide).mul(0.8);
    const tar = mix(vec3(0.115, 0.108, 0.1), vec3(0.19, 0.17, 0.145), broad.g.mul(0.6).add(mid.r.mul(0.4))).mul(close.g.mul(0.4).add(0.8)).mul(fine.b.mul(-0.35).add(1));
    color = mix(color, mix(tar, vec3(0.55, 0.52, 0.45), lines), road) as Vec3;

    // Concrete slabs of the airfield, with the white marks of the runway.
    const rx = wp.x.sub(strip.x).mul(strip.cos).sub(wp.y.sub(strip.z).mul(strip.sin)) as Float;
    const rz = wp.x.sub(strip.x).mul(strip.sin).add(wp.y.sub(strip.z).mul(strip.cos)) as Float;
    const grid = vec2(rx, rz).div(5.2);
    const seam = min(abs(fract(grid.x).sub(0.5)).negate().add(0.5), abs(fract(grid.y).sub(0.5)).negate().add(0.5)).mul(5.2);
    const gh2 = fract(sin(floor(grid.x).mul(12.9).add(floor(grid.y).mul(78.2))).mul(43758.5));
    const onStrip = line(max(abs(rx).sub(strip.hx), abs(rz).sub(strip.hz)) as Float);
    const centre = line(abs(rz).sub(0.35) as Float).mul(smoothstep(0.02, 0, abs(fract(rx.div(24)).sub(0.5)).sub(0.27)));
    const keys = line(abs(abs(rx).sub(strip.hx - 9)).sub(6) as Float).mul(line(abs(fract(rz.div(2.4)).sub(0.5)).sub(0.3) as Float)).mul(line(abs(rz).sub(9) as Float));
    const rubber = smoothstep(4, 0.5, abs(rz)).mul(smoothstep(0.35, 0.7, texture(s.noise, vec2(rx.mul(0.012), rz.mul(0.5))).g)).mul(0.45).mul(onStrip);
    const cement = vec3(0.42, 0.385, 0.325).mul(gh2.mul(0.16).add(0.86)).mul(fine.g.mul(0.22).add(0.82)).mul(smoothstep(0.02, 0.06, seam).mul(0.5).add(0.5));
    color = mix(color, mix(cement, vec3(0.72, 0.7, 0.64), max(centre, keys).mul(onStrip).mul(worn).mul(0.85)).mul(rubber.mul(-1).add(1)), slab.mul(float(1).sub(road))) as Vec3;

    const scorch = smoothstep(0.15, 0.95, cover.a.add(ragged.mul(0.4)));
    color = mix(color, vec3(0.05, 0.042, 0.035).add(fine.g.mul(0.03)), scorch.mul(0.72)) as Vec3;
    // Soot rained down around the wells before the oil spread.
    color = mix(color, vec3(0.045, 0.034, 0.026).mul(fine.g.mul(0.5).add(0.7)), seep.mul(0.85)) as Vec3;
    color = mix(color, vec3(0.006, 0.005, 0.0045), oil) as Vec3;

    const lumps = texture(s.concrete, wp.mul(0.4));
    const clods = texture(s.asphalt, wp.mul(0.13));
    const shove = vec2(0.82, 0.57).mul(sin(phase.add(1.4))).mul(rippled).mul(0.17);
    const soft = lumps.xy.mul(2).sub(1).mul(0.35).add(clods.xy.mul(2).sub(1).mul(mix(float(0.3), float(0.8), max(rubble, track.mul(0.5))))).mul(float(1).sub(oil));
    const pebble = fract(wp.div(0.34)).sub(gh.xy.mul(0.6).add(0.2)).mul(stone).mul(3.4);
    const swell = vec2(texture(s.noise, wp.mul(0.05).add(env.time.mul(0.004))).r, texture(s.noise, wp.mul(0.05).sub(env.time.mul(0.003))).g).sub(0.5).mul(0.05).mul(oil);
    const slope = soft.add(shove).add(pebble).add(swell);
    const smooth = mix(mix(float(0.96), float(0.8), hard).sub(seep.mul(0.35)).sub(env.wet.mul(hard.mul(0.25).add(0.2))), float(0.05), oil);
    // With photos: the colours stay, and sand, gravel, asphalt and concrete get the grain of real ones.
    const real = later(() => {
      const free = float(1).sub(rubble).mul(loose);
      const bare = free.mul(smoothstep(0.62, 0.3, windward.add(track.mul(0.4))));
      const own = color.mul(1.04) as Vec3;
      const skin = laid(wp as Vec2, mid.g as Float, [
        { photo: 'sand', metres: 3.4, share: free.sub(bare).max(0) as Float, colour: own, bump: mix(float(0.55), float(0.9), track) as Float, rough: 0.95 },
        { photo: 'stony', metres: 3, share: bare as Float, colour: own, own: 0.12, bump: 1.15, rough: 0.92 },
        { photo: 'asphalt', metres: 4.2, share: road.mul(float(1).sub(rubble)) as Float, colour: own, bump: 0.8, rough: 0.86 },
        { photo: 'concrete', metres: 2.6, share: slab.mul(float(1).sub(road)).mul(float(1).sub(rubble)) as Float, colour: own, bump: 1.2, rough: 0.8 },
        { photo: 'gravel', metres: 1.8, share: rubble as Float, colour: own, bump: 1.6, rough: 0.93 },
      ]);
      const lean = skin.slope.mul(float(1).sub(oil)).add(shove.mul(1.15)).add(swell);
      return {
        normal: cameraViewMatrix.mul(vec4(N.add(vec3(lean.x, 0, lean.y)).normalize(), 0)).xyz.normalize(),
        colour: mix(skin.colour.mul(skin.height.mul(0.3).add(0.85)), color, oil).mul(env.wet.mul(-0.42).add(1)),
        rough: tslClamp(mix(skin.rough.sub(seep.mul(0.35)).sub(env.wet.mul(hard.mul(0.25).add(0.2))), float(0.05), oil), 0.04, 1),
      };
    });
    mat.normalNode = either('vec3', () => real().normal, cameraViewMatrix.mul(vec4(N.add(vec3(slope.x, 0, slope.y)).normalize(), 0)).xyz.normalize());
    mat.colorNode = either('vec3', () => real().colour, color.mul(env.wet.mul(-0.42).add(1)));
    mat.roughnessNode = either('float', () => real().rough, tslClamp(smooth, 0.04, 1));
    mat.metalnessNode = float(0);
    return mat;
  }
}
