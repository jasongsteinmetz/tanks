// Black smoke that rises from the burning wells and leans away with the wind. Each puff finds
// its own way from the clock, so nothing has to be updated.

import * as THREE from 'three/webgpu';
import {
  attribute, cameraProjectionMatrix, cameraViewMatrix, cos, float, floor, Fn, fract, length, mix, positionGeometry, saturate, sin, smoothstep, texture, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { env } from './env.ts';
import { overlay } from './overlay.ts';
import type { Surfaces } from './textures.ts';

export interface Plume {
  x: number;
  y: number;
  z: number;
  /** 1 for a well on the map, more for great fires far away. */
  size: number;
}

const PUFFS = 30;

export function plumes(list: readonly Plume[], s: Surfaces): THREE.Mesh {
  const quad = new THREE.PlaneGeometry(2, 2);
  const g = new THREE.InstancedBufferGeometry();
  g.index = quad.index;
  g.setAttribute('position', quad.getAttribute('position'));
  const foot = new Float32Array(list.length * PUFFS * 4);
  const turn = new Float32Array(list.length * PUFFS);
  // The highest puffs are drawn first, because they lie behind the others most of the time.
  let n = 0;
  for (let k = 0; k < PUFFS; k++) for (const p of list) {
    foot.set([p.x, p.y, p.z, p.size], n * 4);
    turn[n++] = (k + ((Math.sin(n * 12.9) * 43758.5) % 1) * 0.4 + 1) / PUFFS;
  }
  g.setAttribute('foot', new THREE.InstancedBufferAttribute(foot, 4));
  g.setAttribute('stage', new THREE.InstancedBufferAttribute(turn, 1));
  g.instanceCount = n;
  const mat = overlay(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide }));
  const from = attribute<'vec4'>('foot', 'vec4');
  const stage = attribute<'float'>('stage', 'float');
  const size = from.w;
  const t = fract(stage.add(env.time.mul(0.021).div(size)).add(from.x.mul(0.013)));
  const rnd = fract(sin(stage.mul(91.7).add(from.x.mul(0.37)).add(from.z.mul(0.71))).mul(4375.5));
  const high = t.mul(78).add(t.mul(t).mul(-14));
  const away = t.pow(1.45).mul(105);
  const swing = sin(rnd.mul(40).add(env.time.mul(0.13))).mul(t).mul(9);
  const wind = env.wind.div(length(env.wind));
  const at = from.xyz.add(vec3(wind.x.mul(away).sub(wind.y.mul(swing)), high.add(7), wind.y.mul(away).add(wind.x.mul(swing))).mul(size));
  const view = cameraViewMatrix.mul(vec4(at, 1)).xyz;
  const wide = t.pow(0.75).mul(23).add(1.7).mul(rnd.mul(0.35).add(0.85)).mul(size);
  const spin = rnd.mul(6.28).add(env.time.mul(rnd.sub(0.5)).mul(0.16));
  const p = positionGeometry.xy;
  const c = cos(spin);
  const q = sin(spin);
  const turned = vec2(p.x.mul(c).sub(p.y.mul(q)), p.x.mul(q).add(p.y.mul(c)));
  mat.vertexNode = cameraProjectionMatrix.mul(vec4(view.add(vec3(turned.mul(wide), 0)), 1));
  const vt = varying(t);
  const dist = varying(length(view));
  const up = varying(turned.y);
  const picked = varying(rnd.mul(15.99).floor().add(0.5));
  const uv = varying(p.mul(0.5).add(0.5));
  const out = Fn(() => {
    const cell = floor(picked);
    const puff = texture(s.puffs, uv.clamp(0.03, 0.97).add(vec2(cell.mod(4), floor(cell.div(4)))).mul(0.25));
    const r = length(uv.sub(0.5)).mul(2);
    const thick = dist.mul(env.fogDensity).mul(-0.5).exp();
    // Far smoke is lost in fog and dust.
    const alpha = saturate(puff.x.mul(1.9)).mul(smoothstep(0.98, 0.7, r)).mul(smoothstep(0, 0.03, vt)).mul(smoothstep(1, 0.6, vt)).mul(smoothstep(2, 14, dist)).mul(mix(float(1), thick, env.thick));
    const lit = vec3(0.03, 0.026, 0.023).mul(puff.y.mul(2.2).add(0.1).add(up.mul(0.35))).add(vec3(0.035, 0.029, 0.023).mul(vt.mul(vt)));
    const glow = vec3(1.5, 0.42, 0.06).mul(smoothstep(0.07, 0, vt)).mul(puff.x).mul(0.5);
    return vec4(mix(env.fogColor.mul(env.thick.mul(0.25).add(0.75)), lit.mul(vec3(1.67, 1.82, 2.13).mul(env.ambient)).add(glow), thick).mul(alpha), alpha);
  })();
  mat.colorNode = out.xyz;
  mat.opacityNode = out.w as THREE.Node<'float'>;
  mat.blending = THREE.CustomBlending;
  mat.blendSrc = THREE.OneFactor;
  mat.blendDst = THREE.OneMinusSrcAlphaFactor;
  mat.blendSrcAlpha = THREE.ZeroFactor;
  mat.blendDstAlpha = THREE.OneFactor;
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 12;
  return mesh;
}
