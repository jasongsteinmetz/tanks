// Surface of the template buildings: the picture, its relief, weathering, and light in some
// windows after dark.

import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, dot, float, floor, fract, luminance, mix, positionWorld, sin, smoothstep, step, texture, uniformArray, varying, vec2, vec3, vec4 } from 'three/tsl';
import { env } from '../gfx/env.ts';
import type { Pages } from './art.ts';

/** `walls` holds the wall materials. They fill the places that the pictures leave open. */
export function templateMaterial(pages: Pages, walls: Pages | null, noise: THREE.Texture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  const art = varying(attribute<'vec4'>('art', 'vec4'));
  const tone = varying(attribute<'vec4'>('tone', 'vec4'));
  const N = varying(attribute<'vec3'>('normal', 'vec3')).normalize();
  const layer = floor(art.z.add(0.5)).toInt();
  const code = floor(art.w.mul(1024).add(0.5)).div(1024);
  const seed = fract(code);
  const stuff = floor(code);
  const picture = texture(pages.colour, art.xy).depth(layer);
  const parts = texture(pages.surface, art.xy).depth(layer);

  // Blotches, streaks and splashes keep repeated pictures from looking alike.
  const T = vec3(N.z, 0, N.x.negate());
  const side = dot(positionWorld, T);
  const flat = step(0.7, N.y);
  const place = mix(vec2(side, positionWorld.y), positionWorld.xz, flat);
  const broad = texture(noise, place.mul(0.023).add(seed)).r;
  const fine = texture(noise, place.mul(0.19).add(seed)).g;
  const streak = texture(noise, vec2(side.mul(0.3).add(seed), positionWorld.y.mul(0.02))).g;
  const dirt = broad.mul(0.24).add(0.8).mul(fine.mul(0.16).add(0.9)).mul(mix(streak.mul(0.18).add(0.88), float(1), flat));

  // The wall material keeps its true size, whatever the picture around it was stretched to.
  let own = parts;
  let rgb = picture.rgb;
  if (walls) {
    const sizes = uniformArray<'vec2'>(walls.sizes.map(([w, h]) => new THREE.Vector2(w, h)), 'vec2');
    const page = stuff.sub(1).max(0).toInt();
    const at = vec2(side, positionWorld.y.negate()).div(sizes.element(page)).add(vec2(seed, 0));
    const cut = picture.a.mul(step(0.5, stuff));
    rgb = rgb.mul(mix(vec3(1), texture(walls.colour, at).depth(page).rgb, cut)) as typeof rgb;
    own = mix(parts, texture(walls.surface, at).depth(page), cut) as unknown as typeof own;
  }
  const glass = smoothstep(0.6, 0.85, own.z);
  const metal = smoothstep(0.2, 0.4, own.z).mul(glass.oneMinus());
  const base = rgb.mul(mix(vec3(1), tone.xyz, own.w));
  mat.colorNode = base.mul(mix(dirt, float(1), glass));

  // The slopes in the picture are across and up the wall, or down the roof.
  const slope = own.xy.mul(2).sub(1.004);
  const up = vec3(0, 1, 0).sub(N.mul(N.y)).add(vec3(0, 0, -1).mul(flat).mul(step(0.99, N.y))).normalize();
  const n = N.add(T.mul(slope.x)).add(up.mul(slope.y)).normalize();
  mat.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  mat.roughnessNode = mix(mix(float(0.9), float(0.45), metal), float(0.08), glass);
  mat.metalnessNode = metal.mul(0.4).add(glass.mul(0.3));

  if (pages.bays.some((b) => b > 0)) {
    const count = uniformArray<'float'>(pages.bays, 'float').element(layer);
    const bay = floor(art.x.mul(count));
    const storey = floor(tone.w.add(0.5));
    const h = fract(sin(vec2(dot(vec3(bay, storey, seed.mul(97)), vec3(12.99, 78.23, 37.7)), dot(vec3(bay, storey, seed.mul(61)), vec3(39.35, 11.13, 83.1)))).mul(43758.5));
    const lit = step(h.x, 0.24).mul(step(-0.5, tone.w)).mul(env.day.oneMinus()).mul(mix(float(1), float(0.15), env.dark));
    const warm = mix(vec3(1, 0.5, 0.18), vec3(1, 0.72, 0.42), h.y);
    mat.emissiveNode = warm.mul(glass).mul(lit).mul(luminance(picture.rgb).mul(0.9).add(0.1));
  }
  return mat;
}
