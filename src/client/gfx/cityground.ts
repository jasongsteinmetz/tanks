// How streets, pavements, mud, puddles and rivers of a modern town look.

import * as THREE from 'three/webgpu';
import {
  cameraPosition, cameraViewMatrix, clamp as tslClamp, float, floor, fract, length, mix, normalWorldGeometry, positionWorld, sin, smoothstep, texture, vec2, vec3, vec4,
} from 'three/tsl';
import { env } from './env.ts';
import { snowed } from './cover.ts';
import { rainRipples, triSample, type Vec2 } from './ground.ts';
import { either, laid, later } from './photos.ts';
import type { Surfaces } from './textures.ts';
import { meadowColour } from './turf.ts';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;

/** Streets, paving and earth, as a picture of `size` metres says. `lush` is grass that somebody looks after, and `dry` a desert. */
export function streetMaterial(maskTex: THREE.DataTexture, size: number, s: Surfaces, lush = 0, dry = false): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  const wp = positionWorld.xz;
  const broad = texture(s.noise, wp.mul(1 / 46));
  const mid = texture(s.noise, wp.mul(1 / 11));
  const fine = texture(s.noise, wp.mul(0.43));
  const mask = texture(maskTex, wp.div(size).add(0.5));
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
  const soil = dry ? mix(vec3(0.19, 0.145, 0.098), vec3(0.15, 0.119, 0.083), broad.g.mul(0.6).add(grass.mul(0.4))).mul(fine.g.mul(0.4).add(0.76)) : mix(mix(vec3(0.045, 0.034, 0.023), vec3(0.07, 0.066, 0.034), lush), mix(vec3(0.028, 0.036, 0.015), vec3(0.042, 0.066, 0.02), lush), grass).mul(fine.g.mul(0.7).add(0.6));
  const debris = vec3(0.085, 0.078, 0.07).mul(fine.b.mul(-0.5).add(1)).mul(fine.g.mul(0.9).add(0.45));
  let color: THREE.Node<'vec3'> = mix(mix(soil, concrete, paved), asphalt, road);
  color = mix(color, debris, rubble);

  // Water collects where the broad noise dips, and more so on roads.
  const low = broad.r.mul(0.62).add(mid.r.mul(0.38));
  const flat = smoothstep(0.985, 0.998, normalWorldGeometry.y);
  const puddle = smoothstep(0.5, 0.42, low.add(float(1).sub(road).mul(0.05)).add(rubble.mul(0.3))).mul(flat).mul(env.wet);
  const damp = smoothstep(0.66, 0.42, low).mul(env.wet.mul(0.75).add(0.25));

  const asphaltN = texture(s.asphalt, wp.mul(0.27));
  const concreteN = texture(s.concrete, wp.mul(0.4));
  const bump = mix(concreteN.xyz, asphaltN.xyz, road).mul(2).sub(1).xy;
  const cavity = mix(concreteN.w, asphaltN.w, road);
  const rain = rainRipples(wp as Vec2).mul(env.rain.mul(1.4).min(1));
  const near = smoothstep(75, 12, length(positionWorld.sub(cameraPosition)));
  const slope = bump.mul(mix(float(0.75), float(1.3), rubble)).mul(float(1).sub(puddle)).mul(env.snow.mul(-0.6).add(1)).add(rain.mul(puddle.mul(0.55).add(0.05)).mul(near));
  const n = normalWorldGeometry.add(vec3(slope.x, 0, slope.y)).normalize();
  // With photos the same places are covered with real asphalt, slabs, grass and rubble.
  const real = later(() => {
    const clear = float(1).sub(rubble);
    const open = float(1).sub(road).mul(float(1).sub(paved)).mul(clear);
    const earth = dry ? mix(vec3(0.24, 0.185, 0.125), vec3(0.19, 0.15, 0.104), broad.g) : meadowColour(s, wp as Vec2, lush);
    const seamed = seam.mul(0.55).add(0.45);
    const skin = laid(wp as Vec2, mid.g as Float, [
      { photo: 'asphalt', metres: 4.2, share: road.mul(clear) as Float, colour: vec3(0.052, 0.052, 0.054).mul(broad.g.mul(0.55).add(0.7)) as Vec3, bump: 0.75, rough: 0.8 },
      { photo: 'concrete', metres: 2.6, share: paved.mul(clear) as Float, colour: vec3(0.13, 0.125, 0.116).mul(broad.r.mul(0.35).add(0.72)).mul(tone.mul(0.22).add(0.86)).mul(seamed) as Vec3, bump: 1.3, rough: 0.74 },
      { photo: dry ? 'stony' : 'turf', metres: 2.8, share: open as Float, colour: earth as Vec3, own: dry ? 0.3 : 0.45, bump: 1.1, rough: 0.92 },
      { photo: 'gravel', metres: 1.9, share: rubble as Float, colour: debris.mul(1.1) as Vec3, bump: 1.6, rough: 0.9 },
    ]);
    const deep = low.add(float(1).sub(road).mul(0.05)).add(rubble.mul(0.3)).add(skin.height.sub(0.5).mul(0.05));
    const pool = smoothstep(0.5, 0.45, deep).mul(flat).mul(env.wet);
    const moist = smoothstep(0.66, 0.42, deep).mul(env.wet.mul(0.8).add(0.12));
    const lean = skin.slope.mul(float(1).sub(pool)).mul(env.snow.mul(-0.6).add(1)).add(rain.mul(pool.mul(0.55).add(0.05)).mul(near));
    return {
      normal: cameraViewMatrix.mul(vec4(normalWorldGeometry.add(vec3(lean.x, 0, lean.y)).normalize(), 0)).xyz.normalize(),
      colour: skin.colour.mul(mix(float(1), float(0.6), moist)).mul(mix(float(1), float(0.42), pool)).mul(skin.height.mul(0.4).add(0.78)),
      rough: tslClamp(mix(skin.rough.sub(moist.mul(0.24)), float(0.035), pool), 0.03, 1),
    };
  });
  mat.normalNode = either('vec3', () => real().normal, cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize());
  mat.colorNode = either('vec3', () => real().colour, color.mul(mix(float(1), float(0.55), damp)).mul(mix(float(1), float(0.4), puddle)).mul(cavity.mul(0.5).add(0.6)));
  const dryish = mix(mix(float(0.86), float(0.6), paved), float(0.5), road).add(rubble.mul(0.25));
  mat.roughnessNode = either('float', () => real().rough, tslClamp(mix(dryish.sub(damp.mul(0.24)).add(fine.a.sub(0.5).mul(0.16)), float(0.035), puddle), 0.03, 1));
  mat.metalnessNode = float(0);
  snowed(mat, normalWorldGeometry.y, fine.g, mix(float(1), smoothstep(0.3, 0.62, mid.r.mul(0.75).add(fine.g.mul(0.25))).mul(0.5).add(0.4), road));
  return mat;
}

/** Dark water that flows east, with rings of rain. */
export function waterMaterial(waves = 1, tint = vec3(0.004, 0.007, 0.008)): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  const wp = positionWorld.xz;
  mat.colorNode = tint;
  mat.roughnessNode = float(0.07);
  const flow = vec2(env.time.mul(0.5), env.time.mul(0.08));
  const wave = (scale: number, k: number): THREE.Node<'vec2'> => {
    const e = 0.4;
    const at = (dx: number, dz: number) => triSample(wp.add(vec2(dx, dz)).add(flow.mul(k)).mul(scale) as Vec2);
    return vec2(at(-e, 0).sub(at(e, 0)), at(0, -e).sub(at(0, e))) as Vec2;
  };
  const n = vec3(0, 1, 0).add(vec3(wave(0.09, 1).x.mul(0.5).add(wave(0.31, 1.7).x.mul(0.35)), 0, wave(0.09, 1).y.mul(0.5).add(wave(0.31, 1.7).y.mul(0.35))).mul(waves)).add(vec3(rainRipples(wp as Vec2).x.mul(0.2), 0, rainRipples(wp as Vec2).y.mul(0.2)).mul(env.rain.mul(1.4).min(1)));
  mat.normalNode = cameraViewMatrix.mul(vec4(n.normalize(), 0)).xyz.normalize();
  return mat;
}
