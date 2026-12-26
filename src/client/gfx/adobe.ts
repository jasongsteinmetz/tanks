// Walls, roofs and tanks of the desert: mud plaster, concrete, corrugated sheets and welded
// steel, worked out in the shader. Small deep windows can be shot out like everywhere else.

import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, cameraViewMatrix, cross, dot, float, floor, fract, fwidth, length, max, min, mix, mod, normalWorld, positionWorld, sin, smoothstep, step, texture, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { env } from './env.ts';
import { SEEDS } from './facade.ts';
import { KINDS, lattice, type Layout, type Panes, shards } from './panes.ts';
import { either, laid, later } from './photos.ts';
import { movingPieces, type StateStore } from './pieces.ts';
import type { Surfaces } from './textures.ts';

/** Surfaces of the desert. The first three have windows in every second bay. */
export const Clay = { Mud: 0, Plaster: 1, Concrete: 2, Inside: 3, Roof: 4, Beam: 5, Door: 6, Tin: 7, Steel: 8, Bricks: 9, Slab: 10, Glass: 11 } as const;
/** Width of a bay and height of a storey in wall coordinates. Walls are stretched so that whole ones fit. */
export const BAY = 1.5;
export const STOREY = 3;
/** Middle of a window above its floor, and half its size. */
export const WINDOW = { y: 1.75, hx: 0.36, hy: 0.5 };

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

export const adobeLayout: Layout = {
  has: (kind) => kind <= Clay.Concrete,
  loose: () => false,
  within: (_, u0, v0, u1, v1) => lattice(u0, v0, u1, v1, BAY, STOREY, WINDOW.y - STOREY / 2, WINDOW.hx, WINDOW.hy).filter((o) => o.j >= 0 && o.i % 2 !== 0),
};

export function adobeMaterial(s: Surfaces, store: StateStore, panes: Panes): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.positionNode = movingPieces(store).position;
  const w = varying(attribute<'vec4'>('wall', 'vec4'));
  const N = varying(attribute<'vec4'>('normal', 'vec4').xyz).normalize();
  const soot = varying(attribute<'vec4'>('surf', 'vec4').x);
  const code = floor(w.z.add(0.5));
  const number = floor(code.add(0.5).div(KINDS));
  const kind = code.sub(number.mul(KINDS));
  const seed = floor(w.w.mul(SEEDS).add(0.5)).div(SEEDS);
  const is = (n: number): Float => step(abs(kind.sub(n)), 0.5) as Float;
  const uv = w.xy;
  const T = vec3(N.z, 0, N.x.negate()).add(vec3(1e-4, 0, 0)).normalize();
  const U = cross(N, T);
  const aa = max(max(fwidth(w.x), fwidth(w.y)), 0.003);
  const line = (d: Float): Float => smoothstep(aa, aa.negate(), d) as Float;
  const rand = (a: Float, b: Float): Vec3 => fract(sin(vec3(a.mul(127.1).add(b.mul(311.7)), a.mul(269.5).add(b.mul(183.3)), a.mul(419.2).add(b.mul(371.9))).add(seed.mul(71.3))).mul(43758.5453)) as Vec3;

  const blotch = texture(s.noise, uv.mul(0.031).add(seed.mul(3.7)));
  const spots = texture(s.noise, uv.mul(0.17).add(seed.mul(5.1)));
  const fine = texture(s.noise, uv.mul(0.93));
  const runs = texture(s.noise, vec2(w.x.mul(0.3).add(seed), w.y.mul(0.025))).g;
  const brickN = texture(s.brick, uv.mul(vec2(0.62, 0.8)));
  const plasterN = texture(s.concrete, uv.mul(0.33));
  const ribN = texture(s.metal, vec2(w.x.mul(0.45), w.y.mul(0.05)));

  // ---- windows ----
  const bay = floor(w.x.div(BAY));
  const level = floor(w.y.div(STOREY));
  const h = rand(bay as Float, level as Float);
  const has = mod(bay, 2).mul(step(0, w.y)).mul(step(kind, 2.5));
  const q = vec2(w.x.sub(bay.add(0.5).mul(BAY)), w.y.sub(level.mul(STOREY)).sub(WINDOW.y)) as Vec2;
  const box = (p: Vec2): Float => max(abs(p.x).sub(WINDOW.hx), abs(p.y).sub(WINDOW.hy)) as Float;
  const opening = line(box(q)).mul(has);
  const shot = panes.broken(number as never, bay as never, level as never).mul(has);
  // The panes sit deep in the thick wall.
  const V = positionWorld.sub(cameraPosition).normalize();
  const g = q.add(vec2(dot(V, T), dot(V, U)).div(max(dot(V, N).negate(), 0.1)).mul(0.2)) as Vec2;
  const reveal = step(0, box(g));
  const border = box(g).negate() as Float;
  const bars = max(line(abs(g.x).sub(0.025) as Float), line(border.sub(0.05) as Float));
  const boarded = step(0.62, h.y).mul(float(1).sub(shot));
  const gone = step(mix(float(0.55), float(0.2), step(0.4, soot)), h.z).max(shot);
  const jagged = shards(border, g.x.add(g.y) as Float, h.x as Float).mul(gone);
  const slatted = smoothstep(0.25, 0.6, fract(g.y.mul(11)));

  // ---- surfaces ----
  const pick = fract(seed.mul(9.7));
  const mudTone = mix(mix(vec3(0.43, 0.32, 0.2), vec3(0.5, 0.39, 0.26), step(0.4, pick)), vec3(0.37, 0.265, 0.17), step(0.75, pick));
  const lime = mix(mix(vec3(0.62, 0.56, 0.45), vec3(0.6, 0.47, 0.32), step(0.45, pick)), vec3(0.46, 0.53, 0.52), step(0.86, pick));
  const block = vec3(0.4, 0.29, 0.18).mul(brickN.w.mul(0.75).add(0.45));
  // Plaster has come off in patches, more of it low down.
  const wearing = spots.r.mul(0.55).add(blotch.g.mul(0.5)).add(smoothstep(1.4, 0, w.y).mul(0.07));
  const off = smoothstep(0.6, 0.64, wearing);
  const lip = smoothstep(0.56, 0.6, wearing).sub(off);
  const pc = floor(uv.div(0.62));
  const ph = rand(pc.x as Float, pc.y.add(0.31) as Float);
  const pd = length(uv.sub(pc.add(ph.yz.mul(0.6).add(0.2)).mul(0.62)));
  const hit = step(ph.x, smoothstep(0.5, 0.75, blotch.r).mul(0.7));
  const pit = smoothstep(0.05, 0.028, pd).mul(hit);
  const chip = smoothstep(0.16, 0.09, pd.add(fine.g.mul(0.05))).mul(hit).mul(float(1).sub(pit));
  const grey = vec3(0.41, 0.375, 0.32).mul(plasterN.w.mul(0.35).add(0.72));
  // Marks of the boards that the concrete was poured between.
  const shutterMark = smoothstep(0.015, 0, abs(fract(w.y.div(0.62)).sub(0.5)).sub(0.49).negate()).mul(0.2);
  const smoothed = plasterN.w.mul(0.3).add(0.75);

  const mud = is(Clay.Mud);
  const plaster = is(Clay.Plaster);
  const concrete = is(Clay.Concrete).add(is(Clay.Slab));
  const tin = is(Clay.Tin);
  const steel = is(Clay.Steel);
  let wall: Vec3 = mix(mudTone, block, off.mul(0.8)).mul(smoothed).mul(mud) as Vec3;
  wall = wall.add(mix(lime.mul(smoothed), block, off).mul(plaster)).add(grey.mul(float(1).sub(shutterMark)).mul(concrete)).add(block.mul(is(Clay.Bricks))) as Vec3;
  wall = mix(wall, vec3(0.56, 0.45, 0.31), lip.mul(0.5).mul(mud.add(plaster))) as Vec3;
  wall = mix(wall, vec3(0.6, 0.52, 0.4), chip.mul(0.6)).mul(float(1).sub(pit.mul(0.88))) as Vec3;

  const grain = texture(s.noise, vec2(w.x.mul(0.13), w.y.mul(2.3))).g;
  const timber = vec3(0.13, 0.095, 0.062).mul(grain.mul(0.9).add(0.55));
  const dye = fract(seed.mul(13.3));
  const paint = mix(mix(vec3(0.07, 0.2, 0.26), vec3(0.11, 0.2, 0.13), step(0.4, dye)), vec3(0.24, 0.12, 0.06), step(0.72, dye));
  const slit = smoothstep(0.03, 0.012, abs(fract(w.x.div(0.3)).sub(0.5)).negate().add(0.5).mul(0.3));
  const door = mix(paint, vec3(0.2, 0.15, 0.1), smoothstep(0.5, 0.65, fine.r.mul(0.5).add(spots.g.mul(0.5)))).mul(slit.mul(-0.7).add(1));
  const rust = smoothstep(0.5, 0.75, spots.g.mul(0.55).add(runs.mul(0.5)));
  const sheet = mix(vec3(0.42, 0.41, 0.38), vec3(0.2, 0.085, 0.035), rust.mul(0.85)).mul(ribN.w.mul(0.5).add(0.62));
  // Oil tanks are welded from plates in rings.
  const ring = floor(w.y.div(1.8));
  const px = w.x.div(4.2).add(mod(ring, 2).mul(0.5));
  const weld = min(abs(fract(px).sub(0.5)).negate().add(0.5).mul(4.2), abs(fract(w.y.div(1.8)).sub(0.5)).negate().add(0.5).mul(1.8));
  const plate = rand(floor(px) as Float, ring as Float);
  const shell = mix(vec3(0.58, 0.56, 0.5).mul(plate.x.mul(0.16).add(0.86)), vec3(0.17, 0.075, 0.035), max(rust.mul(0.75), smoothstep(0.04, 0.015, weld).mul(0.6)));

  let color: Vec3 = wall.add(timber.mul(is(Clay.Beam))).add(door.mul(is(Clay.Door))).add(sheet.mul(tin)).add(shell.mul(steel)) as Vec3;
  color = color.add(vec3(0.4, 0.33, 0.24).mul(blotch.r.mul(0.4).add(0.55)).mul(is(Clay.Inside))).add(vec3(0.45, 0.35, 0.23).mul(fine.g.mul(0.4).add(0.72)).mul(is(Clay.Roof))).add(vec3(0.012, 0.018, 0.022).mul(is(Clay.Glass))) as Vec3;

  // With photos: clay with straw and pebbles in it, cracked plaster, real blocks, boards and steel.
  const real = later(() => {
    const blocks = is(Clay.Bricks).add(off.mul(mud.mul(0.8).add(plaster)));
    const clay = is(Clay.Roof).add(mud.mul(off.mul(-0.8).add(1)));
    const boards = is(Clay.Beam).add(is(Clay.Door));
    const iron = tin.add(steel);
    const poured = concrete.add(is(Clay.Glass));
    const lime2 = float(1).sub(blocks).sub(clay).sub(boards).sub(iron).sub(poured).clamp(0, 1);
    const worked = (c: Vec3): Vec3 => mix(mix(c, vec3(0.56, 0.45, 0.31), lip.mul(0.5)), vec3(0.6, 0.52, 0.4), chip.mul(0.6)).mul(float(1).sub(pit.mul(0.88))) as Vec3;
    const skin = laid(vec2(w.x.add(seed.mul(7)), w.y.negate()) as Vec2, spots.g as Float, [
      { photo: 'sand', metres: 2.4, share: clay as Float, colour: mix(worked(mudTone.mul(0.92) as Vec3), vec3(0.42, 0.325, 0.215), is(Clay.Roof)) as Vec3, own: 0.1, bump: 1.2, rough: 0.96 },
      { photo: 'plaster', metres: 2.3, share: lime2 as Float, colour: mix(worked(lime.mul(0.92) as Vec3), vec3(0.31, 0.256, 0.186), is(Clay.Inside)) as Vec3, own: 0, bump: 1.4 },
      { photo: 'brick', metres: 1.7, share: blocks.min(1) as Float, colour: vec3(0.37, 0.27, 0.17) as Vec3, own: 0.05, rows: true, rough: 0.95 },
      { photo: 'concrete', metres: 2.6, share: poured as Float, colour: worked(vec3(0.4, 0.365, 0.312).mul(float(1).sub(shutterMark)).mul(concrete).add(vec3(0.012, 0.018, 0.022).mul(is(Clay.Glass))) as Vec3), own: 0, rough: 0.88 },
      { photo: 'planks', metres: 1.75, share: boards as Float, colour: vec3(0.13, 0.095, 0.062).mul(is(Clay.Beam)).add(mix(paint, vec3(0.2, 0.15, 0.1), smoothstep(0.5, 0.65, fine.r.mul(0.5).add(spots.g.mul(0.5)))).mul(is(Clay.Door))) as Vec3, own: 0.2, rows: true, rough: 0.85 },
      { photo: 'steel', metres: 1.8, share: iron as Float, colour: sheet.mul(tin).add(shell.mul(steel)) as Vec3, own: 0, rough: rust.mul(0.35).add(0.5) as Float },
    ]);
    return { ...skin, slope: vec2(skin.slope.x, skin.slope.y.negate()) as Vec2 };
  });
  color = either('vec3', () => real().colour, color);

  // ---- dust and soot ----
  const glassy = is(Clay.Glass);
  const dirt = float(1).sub(runs.mul(0.22).mul(float(1).sub(is(Clay.Roof)))).mul(blotch.r.mul(0.32).add(0.78));
  color = mix(color.mul(dirt), vec3(0.45, 0.34, 0.21), smoothstep(1.1, -0.2, w.y).mul(0.55).mul(step(kind, 2.5).add(steel).add(is(Clay.Slab)).min(1)).add(smoothstep(0.7, 0.95, N.y).mul(0.4))) as Vec3;
  const flame = smoothstep(WINDOW.hy + 1.6, WINDOW.hy, q.y).mul(step(WINDOW.hy, q.y)).mul(smoothstep(WINDOW.hx + 0.35, 0.2, abs(q.x))).mul(has);
  const black = max(smoothstep(0.8, 0.35, spots.r.mul(0.5).add(blotch.g.mul(0.5)).add(0.42).sub(soot.mul(0.7))), flame.mul(step(0.12, soot)).mul(0.9)).mul(step(0.03, soot));
  color = mix(color, vec3(0.022, 0.02, 0.018).add(fine.g.mul(0.02)), black.mul(0.9)) as Vec3;

  const inside = mix(vec3(0.018, 0.016, 0.014), mudTone.mul(0.5), reveal);
  const pane = mix(mix(inside, vec3(0.05, 0.06, 0.065), float(1).sub(reveal).mul(float(1).sub(gone)).max(jagged.mul(float(1).sub(reveal)))), paint.mul(0.8), bars.mul(float(1).sub(reveal)));
  const shutter = mix(paint.mul(slatted.mul(0.7).add(0.35)), inside, reveal);
  mat.colorNode = mix(color, mix(pane, shutter, boarded), opening);
  const clear = opening.mul(float(1).sub(reveal)).mul(float(1).sub(boarded)).mul(float(1).sub(bars)).mul(float(1).sub(gone).max(jagged)).max(glassy);
  mat.roughnessNode = mix(either('float', () => real().rough, mix(float(0.94), float(0.55), tin.max(steel).mul(float(1).sub(rust)))), float(0.07), clear).add(black.mul(0.05)).clamp(0.05, 1);
  mat.metalnessNode = tin.max(steel).mul(0.35).mul(float(1).sub(rust)).mul(float(1).sub(black));
  // Rooms that still burn.
  const heat = texture(s.noise, vec2(g.x.mul(0.6).add(h.x), g.y.mul(0.35).sub(env.time.mul(0.32)))).r;
  mat.emissiveNode = vec3(2.4, 0.7, 0.1).mul(smoothstep(0.4, 0.95, heat.add(g.y.mul(-0.35)))).mul(step(0.5, soot)).mul(step(h.x, 0.4)).mul(opening).mul(float(1).sub(reveal)).mul(float(1).sub(boarded));

  // ---- relief ----
  const bricky = is(Clay.Bricks).add(off.mul(mud.mul(0.6).add(plaster)));
  const rough = float(1).sub(tin).sub(steel).sub(glassy).clamp(0, 1).mul(float(1).sub(opening));
  const push = either('vec2', () => real().slope.mul(1.2), brickN.xy.mul(2).sub(1).mul(bricky).mul(0.9).add(plasterN.xy.mul(2).sub(1).mul(rough).mul(0.75))).mul(float(1).sub(opening)).add(vec2(ribN.x.mul(2).sub(1).mul(tin).mul(1.1), 0));
  const n = normalWorld.add(T.mul(push.x)).add(U.mul(push.y)).normalize();
  mat.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  return mat;
}
