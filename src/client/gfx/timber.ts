// Walls and roofs of the village. Timber frames, plaster, stones, boards and tiles are worked
// out in the shader. Only what stands out from a wall, such as shutters, is real geometry.

import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, cameraViewMatrix, cross, dot, exp, float, floor, fract, fwidth, length, max, min, mix, mod, normalWorld, positionWorld, round, sign, sin, smoothstep, step, texture, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { env } from './env.ts';
import { snowed } from './cover.ts';
import { SEEDS } from './facade.ts';
import { movingPieces, type StateStore } from './pieces.ts';
import { KINDS, lattice, type Layout, type Panes, shards } from './panes.ts';
import { either, laid, later } from './photos.ts';
import type { Surfaces } from './textures.ts';

/** Surfaces of the village. The first five have windows in every second bay. */
export const Wall = {
  Frame: 0, Plaster: 1, Stone: 2, Brick: 3, Gable: 4, Nave: 5, Ashlar: 6, Plank: 7, Tiles: 8, Slate: 9, Inside: 10, Beam: 11, Shutter: 12, Door: 13, Louvre: 14, Clock: 15, Pane: 16, Lit: 17, Rough: 18, Chimney: 19, Board: 20, White: 21,
  /** Smooth painted plaster, whole windows that are dark or lit in the evening, a garden gate, and the dial of a tower. */
  Paint: 22, Glass: 23, Glow: 24, Panel: 25, Dial: 26,
} as const;
/** Width of a bay and height of a storey in wall coordinates. Walls are stretched so that whole ones fit. */
export const BAY = 1.2;
export const STOREY = 2.8;
/** Bays of the church. */
export const NAVE = 3.7;
/** Bay number in the middle of a gable. */
export const MIDDLE = 100;
/** Middle of a window above its floor, and half its size. */
export const WINDOW = { y: 1.55, hx: 0.42, hy: 0.62 };

/** Colours of painted walls. The seed of a wall picks one: its number over 64. */
const PAINTS = [[0.42, 0.245, 0.09], [0.5, 0.42, 0.27], [0.17, 0.36, 0.56], [0.33, 0.47, 0.62], [0.55, 0.35, 0.17], [0.5, 0.48, 0.43], [0.5, 0.23, 0.08], [0.34, 0.4, 0.29], [0.42, 0.35, 0.23], [0.48, 0.27, 0.2]] as const;

type Vec2 = THREE.Node<'vec2'>;
type Vec3 = THREE.Node<'vec3'>;
type Float = THREE.Node<'float'>;

const hash = (x: Float, y: Float, z: Float): Vec3 => fract(sin(vec3(x.mul(127.1).add(y.mul(311.7)), x.mul(269.5).add(y.mul(183.3)), x.mul(419.2).add(y.mul(371.9))).add(z.mul(71.3))).mul(43758.5453)) as Vec3;

/** Windows of the church above the ground, and half their size. */
const ARCH = { y: 4.1, hx: 0.78, up: 2.13, down: 1.9 };

const LOOSE: readonly number[] = [Wall.Pane, Wall.Lit, Wall.Glass, Wall.Glow];
export const timberLayout: Layout = {
  has: (kind) => kind <= Wall.Nave || LOOSE.includes(kind),
  loose: (kind) => LOOSE.includes(kind),
  within(kind, u0, v0, u1, v1) {
    if (kind > Wall.Nave) return [{ i: 0, j: 0, u: 0, v: 0, hu: 1, hv: 1 }];
    if (kind === Wall.Nave) return lattice(u0, v0, u1, v1, NAVE, 100, ARCH.y - 50 + (ARCH.up - ARCH.down) / 2, ARCH.hx, (ARCH.up + ARCH.down) / 2).filter((o) => o.j === 0);
    return lattice(u0, v0, u1, v1, BAY, STOREY, WINDOW.y - STOREY / 2, WINDOW.hx, WINDOW.hy).filter((o) => o.j >= 0 && (kind === Wall.Gable ? o.j === 0 && Math.abs(o.i - MIDDLE) === 1 : o.i % 2 !== 0));
  },
};

export function timberMaterial(s: Surfaces, store: StateStore, panes: Panes): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  const moved = movingPieces(store);
  mat.positionNode = moved.position;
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

  const blotch = texture(s.noise, uv.mul(0.023).add(seed.mul(3.7)));
  const spots = texture(s.noise, uv.mul(0.17).add(seed.mul(5.1)));
  const fine = texture(s.noise, uv.mul(0.93));
  const runs = texture(s.noise, vec2(w.x.mul(0.3).add(seed), w.y.mul(0.02))).g;
  const brickN = texture(s.brick, uv.mul(vec2(1.05, 1.55)));
  const plasterN = texture(s.concrete, uv.mul(0.33));

  // ---- windows ----
  const walled = step(kind, 4.5);
  const gable = is(Wall.Gable);
  const level = floor(w.y.div(STOREY));
  const fy = w.y.sub(level.mul(STOREY));
  const bay = floor(w.x.div(BAY));
  const h = hash(bay as Float, level as Float, seed as Float);
  const odd = mod(bay, 2);
  const has = mix(odd, step(abs(abs(bay.sub(MIDDLE)).sub(1)), 0.1).mul(step(level, 0.5)), gable).mul(step(0, w.y)).mul(walled);
  const q = vec2(w.x.sub(bay.add(0.5).mul(BAY)), fy.sub(WINDOW.y));
  const outside = max(abs(q.x).sub(WINDOW.hx), abs(q.y).sub(WINDOW.hy)) as Float;
  // Tall round-headed windows of the church.
  const nbay = floor(w.x.div(NAVE));
  const nq = vec2(w.x.sub(nbay.add(0.5).mul(NAVE)), w.y.sub(4.1));
  const arch = max(length(vec2(nq.x, max(nq.y.sub(1.35), 0))).sub(0.78), nq.y.negate().sub(1.9)) as Float;
  const nave = is(Wall.Nave);
  const whole = is(Wall.Glass).add(is(Wall.Glow));
  const frame = is(Wall.Pane).add(is(Wall.Lit)).add(whole);
  // Loose window panes carry coordinates from -1 to 1.
  const shot = panes.broken(number as never, mix(mix(bay, nbay, nave), float(0), frame) as never, mix(level, float(0), nave.max(frame)) as never).mul(has.max(nave).max(frame));
  const opening = line(outside).mul(has).add(line(arch).mul(nave)).max(frame);

  const V = positionWorld.sub(cameraPosition).normalize();
  const k = float(1).div(max(dot(V, N).negate(), 0.1));
  const vt = vec2(dot(V, T), dot(V, U)).mul(k).mul(0.13);
  const g = mix(mix(q, nq, nave).add(vt), w.xy.mul(vec2(WINDOW.hx, WINDOW.hy)), frame) as Vec2;
  const reveal = mix(step(0, max(abs(g.x).sub(WINDOW.hx), abs(g.y).sub(WINDOW.hy))), step(0, max(length(vec2(g.x, max(g.y.sub(1.35), 0))).sub(0.78), g.y.negate().sub(1.9))), nave).mul(float(1).sub(frame));
  const border = mix(min(float(WINDOW.hx).sub(abs(g.x)), float(WINDOW.hy).sub(abs(g.y))), min(float(0.78).sub(length(vec2(g.x, max(g.y.sub(1.35), 0)))), g.y.add(1.9)), nave) as Float;
  const bars = max(line(abs(g.x).sub(0.028)), line(abs(abs(g.y).sub(0.21)).sub(0.018))).max(line(min(float(WINDOW.hx).sub(abs(g.x)), float(WINDOW.hy).sub(abs(g.y))).sub(0.055)));
  const lead = max(line(abs(fract(g.x.div(0.26)).sub(0.5)).mul(0.26).sub(0.012)), line(abs(fract(g.y.div(0.34)).sub(0.5)).mul(0.34).sub(0.012))).max(line(abs(g.x).sub(0.05)));
  const pane = hash(floor(g.x.div(mix(float(0.42), float(0.26), nave))) as Float, floor(g.y.div(mix(float(0.42), float(0.34), nave)).add(0.5)) as Float, h.x.add(nbay) as Float);
  const hs = mix(h.y, fract(sin(nbay.mul(12.9).add(seed.mul(50))).mul(4375.5)), nave);
  const boarded = step(0.76, hs).mul(float(1).sub(nave)).mul(float(1).sub(frame)).mul(step(soot, 0.5)).mul(float(1).sub(shot));
  // Shot out: only the outer frame is left, with sharp bits of glass in it.
  const jagged = shards(border, mix(g.x, g.y.add(9), step(float(WINDOW.hx).sub(abs(g.x)), float(WINDOW.hy).sub(abs(g.y)))) as Float, h.x.add(hs) as Float).mul(shot).mul(float(1).sub(reveal));
  const smashed = step(mix(float(0.62), float(0.15), max(smoothstep(0.3, 0.7, hs), step(0.5, soot))), pane.x).mul(float(1).sub(is(Wall.Lit).add(whole))).max(shot);
  const boardLine = abs(fract(g.y.div(0.23).add(g.x.mul(0.12))).sub(0.5)).mul(0.23);
  const gapped = line(float(0.105).sub(boardLine));

  // ---- the timber frame ----
  const framed = is(Wall.Frame).add(gable);
  const bend = texture(s.noise, uv.mul(0.11).add(seed)).rg.sub(0.5).mul(0.09);
  const bx = w.x.add(bend.x);
  const by = fy.add(bend.y.mul(0.6));
  const px = bx.sub(round(bx.div(BAY)).mul(BAY));
  const post = abs(px).sub(0.09);
  const rail = min(min(abs(by.sub(0.1)).sub(0.11), abs(by.sub(STOREY - 0.05)).sub(0.1)), min(abs(by.sub(0.84)).sub(0.065), abs(by.sub(2.26)).sub(0.065)));
  const cx = bx.sub(bay.mul(BAY));
  const slope = (STOREY - 0.36) / BAY;
  const along = 1 / Math.sqrt(1 + slope * slope);
  const up = abs(by.sub(0.2).sub(cx.mul(slope))).mul(along).sub(0.075);
  const down = abs(by.sub(0.2).sub(float(BAY).sub(cx).mul(slope))).mul(along).sub(0.075);
  const tall = min(h.x.lessThan(0.34).select(up, float(9)).min(h.x.greaterThan(0.56).select(down, float(9))), float(9));
  const low = 0.62 / BAY;
  const lowAlong = 1 / Math.sqrt(1 + low * low);
  const cross1 = max(min(abs(by.sub(0.18).sub(cx.mul(low))), abs(by.sub(0.18).sub(float(BAY).sub(cx).mul(low)))).mul(lowAlong).sub(0.055), by.sub(0.84));
  const brace = mix(tall, h.z.lessThan(0.6).select(cross1, float(9)), has);
  const wood = min(min(post, rail), brace) as Float;
  const beam = line(wood).mul(framed);
  const groove = smoothstep(0, 0.1, wood).mul(0.42).add(0.58);

  // ---- surfaces ----
  const pick = fract(seed.mul(9.7));
  const lime = mix(mix(vec3(0.3, 0.275, 0.225), vec3(0.27, 0.2, 0.115), step(0.5, pick)), vec3(0.2, 0.205, 0.18), step(0.8, pick));
  const clay = vec3(0.13, 0.062, 0.042).mul(brickN.w.mul(0.9).add(0.35));
  const grain = texture(s.noise, vec2(w.x.mul(2.3), w.y.mul(0.13))).g;
  const oak = vec3(0.034, 0.024, 0.017).mul(grain.mul(1.1).add(0.5));
  // Plaster has come off in patches, more of it low down.
  const off = smoothstep(0.55, 0.6, spots.r.mul(0.55).add(blotch.g.mul(0.5)).add(smoothstep(1.6, 0, w.y).mul(0.05)));
  const rim = smoothstep(0.52, 0.55, spots.r.mul(0.55).add(blotch.g.mul(0.5)).add(smoothstep(1.6, 0, w.y).mul(0.05))).sub(off);
  // Bullet holes come in groups.
  const pc = floor(uv.div(0.62));
  const ph = hash(pc.x as Float, pc.y as Float, seed.add(0.31) as Float);
  const pd = length(uv.sub(pc.add(ph.yz.mul(0.6).add(0.2)).mul(0.62)));
  const hit = step(ph.x, smoothstep(0.55, 0.75, blotch.r).mul(0.75));
  const pit = smoothstep(0.045, 0.025, pd).mul(hit);
  const chip = smoothstep(0.15, 0.08, pd.add(fine.g.mul(0.05))).mul(hit).mul(float(1).sub(pit));

  // Rough stones of all sizes in crooked rows.
  const sway = texture(s.noise, uv.mul(0.36).add(seed));
  const ruv = uv.add(sway.rg.sub(0.5).mul(vec2(0.34, 0.3)));
  const rrow = floor(ruv.y.div(0.31));
  const rh = hash(rrow as Float, float(5), seed as Float);
  const rx = ruv.x.div(rh.x.mul(0.3).add(0.36)).add(rh.y.mul(9));
  const rid = hash(floor(rx) as Float, rrow as Float, seed.add(0.7) as Float);
  const rf = vec2(fract(rx).sub(0.5), fract(ruv.y.div(0.31)).sub(0.5));
  const rd = max(abs(rf.x).add(abs(rf.y).mul(0.18)), abs(rf.y).add(abs(rf.x).mul(0.14)));
  const joints = smoothstep(0.42, 0.52, rd);
  const rubble = mix(mix(vec3(0.15, 0.135, 0.108), vec3(0.098, 0.095, 0.086), rid.x), vec3(0.128, 0.098, 0.072), step(0.86, rid.y)).mul(fine.g.mul(0.5).add(0.7)).mul(rid.z.mul(0.35).add(0.8)).mul(joints.mul(-0.6).add(1));
  // Cut stones in rows.
  const row = floor(w.y.div(0.46));
  const ax = w.x.div(1.05).add(mod(row, 2).mul(0.5));
  const seam = min(abs(fract(ax).sub(0.5)).negate().add(0.5).mul(1.05), abs(fract(w.y.div(0.46)).sub(0.5)).negate().add(0.5).mul(0.46)).sub(0.014) as Float;
  const block = hash(floor(ax) as Float, row as Float, seed as Float);
  const cut = vec3(0.155, 0.143, 0.12).mul(block.x.mul(0.3).add(0.8)).mul(fine.g.mul(0.4).add(0.78)).mul(mix(float(0.5), float(1), smoothstep(0, 0.02, seam)));

  const bid = floor(w.x.div(0.19));
  const board = hash(bid as Float, float(3), seed as Float);
  const slit = abs(fract(w.x.div(0.19)).sub(0.5)).negate().add(0.5).mul(0.19).sub(0.008) as Float;
  const plank = vec3(0.092, 0.076, 0.058).mul(board.x.mul(0.6).add(0.6)).mul(grain.mul(0.8).add(0.5)).mul(line(slit).mul(-0.85).add(1)).mul(mix(float(1), float(0.2), step(board.y, 0.035)));

  // Plain tiles lie in rows, each half covering the one below.
  const slated = is(Wall.Slate);
  const roof = is(Wall.Tiles).add(slated);
  const tr = w.y.div(mix(float(0.2), float(0.17), slated));
  const trow = floor(tr);
  const tx = w.x.div(mix(float(0.21), float(0.27), slated)).add(mod(trow, 2).mul(0.5));
  const tid = hash(floor(tx) as Float, trow as Float, seed as Float);
  const fr = fract(tr);
  const ft = fract(tx).sub(0.5);
  const crisp = smoothstep(0.7, 0.2, max(fwidth(tr), fwidth(tx)));
  const tip = ft.mul(ft).mul(1.1);
  const edge = smoothstep(0.02, 0.2, fr.sub(tip));
  const joint = smoothstep(0.5, 0.45, abs(ft));
  const fallen = step(tid.x, 0.018).mul(crisp);
  const fired = mix(mix(vec3(0.165, 0.062, 0.036), vec3(0.095, 0.046, 0.034), tid.y), vec3(0.052, 0.055, 0.062).mul(tid.y.mul(0.5).add(0.7)), slated);
  const moss = smoothstep(0.52, 0.72, spots.r.mul(0.6).add(blotch.g.mul(0.5))).mul(0.65);
  const tiled = mix(float(1), float(0.55), env.film).mul(mix(fired.mul(spots.g.mul(0.5).add(0.65)), vec3(0.04, 0.05, 0.024), moss).mul(mix(float(0.8), edge.mul(0.75).add(0.3).mul(joint.mul(0.45).add(0.55)), crisp)).mul(float(1).sub(fallen.mul(0.9))));

  const dye = fract(seed.mul(13.3));
  const paint = mix(mix(vec3(0.028, 0.06, 0.036), vec3(0.1, 0.028, 0.02), step(0.35, dye)), mix(vec3(0.034, 0.05, 0.068), vec3(0.07, 0.044, 0.024), step(0.85, dye)), step(0.65, dye));
  const slats = smoothstep(0.3, 0.6, fract(w.y.mul(13)));
  const peeled = smoothstep(0.5, 0.62, fine.r.mul(0.5).add(spots.g.mul(0.5)));
  const shutter = mix(paint.mul(slats.mul(0.6).add(0.45)), vec3(0.09, 0.078, 0.06), peeled.mul(0.7));
  const door = paint.mul(1.15).mul(line(slit).mul(-0.8).add(1)).mul(grain.mul(0.5).add(0.7));
  const inner = mix(vec3(0.15, 0.135, 0.11), clay, off).mul(blotch.r.mul(0.6).add(0.5));
  const louvre = vec3(0.045, 0.036, 0.028).mul(smoothstep(0.25, 0.75, fract(w.y.mul(4.5))).mul(1.3).add(0.15));

  let wall: Vec3 = mix(lime.mul(plasterN.w.mul(0.35).add(0.72)), clay, off) as Vec3;
  wall = mix(wall, vec3(0.1, 0.088, 0.07), rim.mul(0.6)) as Vec3;
  wall = mix(wall, vec3(0.2, 0.185, 0.155), chip.mul(0.6)).mul(float(1).sub(pit.mul(0.9))) as Vec3;
  // A foot of rough stones under every plastered wall.
  const foot = smoothstep(0.62, 0.58, w.y.add(spots.g.mul(0.1))).mul(is(Wall.Plaster).add(is(Wall.Frame)));
  const smooth = is(Wall.Plaster).add(framed).mul(float(1).sub(foot));
  let color: Vec3 = mix(wall.mul(mix(float(1), groove, framed)), oak, beam).mul(smooth) as Vec3;
  color = color.add(rubble.mul(is(Wall.Stone).add(is(Wall.Rough)).add(foot))) as Vec3;
  color = color.add(clay.mul(is(Wall.Brick).add(is(Wall.Chimney)))).add(cut.mul(is(Wall.Ashlar))).add(mix(lime.mul(0.8).mul(plasterN.w.mul(0.35).add(0.72)), cut, max(off, smoothstep(1.4, 1.36, w.y))).mul(nave)) as Vec3;
  // Whitewash on stone, worn off along the joints in a few places.
  const white = mix(vec3(0.42, 0.4, 0.35).mul(plasterN.w.mul(0.3).add(0.78)), cut, smoothstep(0.62, 0.72, spots.r.mul(0.55).add(blotch.g.mul(0.5))));
  color = color.add(white.mul(is(Wall.White))) as Vec3;
  color = color.add(plank.mul(is(Wall.Plank))).add(tiled.mul(roof)).add(inner.mul(is(Wall.Inside))).add(oak.mul(1.25).mul(is(Wall.Beam))).add(shutter.mul(is(Wall.Shutter))).add(door.mul(is(Wall.Door))).add(louvre.mul(is(Wall.Louvre))).add(plank.mul(0.8).mul(is(Wall.Board))) as Vec3;

  // Paint: even, with faint clouds and a little dirt under the eaves.
  let hue: Vec3 = vec3(...PAINTS[0]) as Vec3;
  PAINTS.forEach((c, i) => {
    if (i) hue = mix(hue, vec3(...c), step(i - 0.5, seed.mul(SEEDS))) as Vec3;
  });
  const painted = hue.mul(plasterN.w.mul(0.16).add(0.86)).mul(blotch.g.mul(0.22).add(0.84));
  const panel = vec3(0.12, 0.16, 0.18).mul(grain.mul(0.4).add(0.75)).mul(line(slit).mul(-0.6).add(1));
  color = color.add(painted.mul(is(Wall.Paint))).add(panel.mul(is(Wall.Panel))) as Vec3;

  // With photos the same walls are built of real brick, plaster, stone and wood.
  const real = later(() => {
    const some = (...kinds: number[]): Float => kinds.map(is).reduce((a, b) => a.add(b) as Float);
    const bricked = some(Wall.Brick, Wall.Chimney).add(smooth.mul(off).mul(beam.oneMinus())).add(is(Wall.Inside).mul(off));
    const stony = some(Wall.Stone, Wall.Rough).add(foot);
    const hewn = beam.mul(smooth).add(is(Wall.Beam));
    const boards = some(Wall.Plank, Wall.Board, Wall.Door, Wall.Panel);
    const cutShare = is(Wall.Ashlar).add(nave.mul(max(off, smoothstep(1.4, 1.36, w.y))));
    const rest = float(1).sub(bricked).sub(stony).sub(hewn).sub(boards).sub(cutShare).sub(roof).clamp(0, 1);
    // Beams have their grain along them, so on level ones the photo lies on its side.
    const level = hewn.mul(step(rail, min(post, brace))).greaterThan(0.5);
    const at = level.select(vec2(by.mul(0.7), w.x.add(seed.mul(7))), vec2(w.x, w.y.negate()).add(vec2(seed.mul(5), 0))) as Vec2;
    const faded = blotch.r.mul(0.3).add(0.85);
    const limed = mix(mix(lime.mul(0.92), vec3(0.1, 0.088, 0.07), rim.mul(0.6)), vec3(0.2, 0.185, 0.155), chip.mul(0.6)).mul(float(1).sub(pit.mul(0.9))).mul(mix(float(1), groove, framed)).mul(smooth);
    const calm = mix(vec3(dot(hue, vec3(0.3, 0.5, 0.2))), hue, 0.74);
    const clean = calm.mul(0.95).mul(blotch.g.mul(0.2).add(0.86)).mul(is(Wall.Paint)).add(vec3(0.42, 0.4, 0.35).mul(0.94).mul(is(Wall.White))).add(lime.mul(0.75).mul(nave)).add(vec3(0.14, 0.126, 0.103).mul(is(Wall.Inside))).add(shutter.mul(is(Wall.Shutter))).add(louvre.mul(is(Wall.Louvre)));
    const wooden = vec3(0.092, 0.076, 0.058).mul(is(Wall.Plank).add(is(Wall.Board).mul(0.8))).add(paint.mul(1.1).mul(is(Wall.Door))).add(vec3(0.12, 0.16, 0.18).mul(is(Wall.Panel)));
    const skin = laid(at, spots.g as Float, [
      { photo: 'plaster', metres: 2.3, share: rest as Float, colour: limed.add(clean) as Vec3, own: 0, bump: 1.3 },
      { photo: 'brick', metres: 1.15, share: bricked.min(1) as Float, colour: vec3(0.118, 0.064, 0.047).mul(faded) as Vec3, own: 0.3, rows: true, rough: 0.88 },
      { photo: 'rock', metres: 2.1, share: stony.min(1) as Float, colour: vec3(0.135, 0.118, 0.094).mul(faded) as Vec3, own: 0.5, rows: true, bump: 1.25, rough: 0.9 },
      { photo: 'planks', metres: 1.75, share: hewn.add(boards).min(1) as Float, colour: vec3(0.042, 0.03, 0.022).mul(hewn).add(wooden) as Vec3, own: 0.3, rows: true, bump: 1.2, rough: 0.85 },
      { photo: 'concrete', metres: 1.6, share: cutShare.add(roof).min(1) as Float, colour: cut.mul(cutShare).add(tiled.mul(roof)) as Vec3, own: 0, bump: 0.8, rough: mix(float(0.9), mix(float(0.78), float(0.5), slated), roof) as Float },
    ]);
    return { ...skin, slope: level.select(skin.slope.yx, vec2(skin.slope.x, skin.slope.y.negate())) as Vec2 };
  });
  color = either('vec3', () => real().colour, color);

  // A clock that stopped at a quarter to five.
  const cr = length(uv);
  const hand = (a: number, len: number, wide: number): Float => {
    const d = vec2(Math.sin(a), Math.cos(a));
    const f = dot(uv, d);
    return line(max(abs(uv.x.mul(d.y).sub(uv.y.mul(d.x))).sub(wide), abs(f.sub(len / 2)).sub(len / 2)) as Float);
  };
  const hour = abs(fract(uv.x.atan(uv.y).div(Math.PI / 6).add(0.5)).sub(0.5)).mul(cr);
  const marks = line(max(hour.sub(0.045), abs(cr.sub(0.8)).sub(0.08)) as Float);
  const dial = mix(vec3(0.36, 0.34, 0.28).mul(spots.g.mul(0.4).add(0.7)), vec3(0.012), max(max(hand(4.75, 0.72, 0.03), hand(2.49, 0.5, 0.045)), marks).max(line(float(0.92).sub(cr) as Float)));
  color = color.add(dial.mul(is(Wall.Clock))) as Vec3;
  // Dark red dial with gilded hours, on a pale wall.
  const gold = max(max(hand(4.75, 0.66, 0.028), hand(2.49, 0.46, 0.04)), line(max(hour.sub(0.03), abs(cr.sub(0.8)).sub(0.1)) as Float)).max(line(abs(cr.sub(0.955)).sub(0.022) as Float));
  const tower = mix(mix(mix(vec3(0.11, 0.02, 0.016), vec3(0.03, 0.026, 0.028), line(float(0.5).sub(cr) as Float)), vec3(0.5, 0.42, 0.26), gold), vec3(0.42, 0.4, 0.35), line(float(0.98).sub(cr) as Float));
  color = color.add(tower.mul(is(Wall.Dial))) as Vec3;

  // ---- dirt ----
  const plain = float(1).sub(roof).mul(float(1).sub(is(Wall.Clock).add(is(Wall.Dial))));
  const neat = is(Wall.Paint);
  const drips = smoothstep(WINDOW.hy + 1.2, WINDOW.hy, q.y.negate()).mul(step(q.y, -WINDOW.hy)).mul(step(abs(q.x), WINDOW.hx)).mul(has);
  const splash = smoothstep(1.3, -0.2, w.y).mul(step(kind, 7.5)).mul(0.42);
  const dirt = float(1).sub(runs.mul(0.2).mul(plain).mul(neat.mul(-0.8).add(1))).mul(float(1).sub(drips.mul(0.35).mul(runs))).mul(mix(blotch.r.mul(0.5).add(0.64), float(0.94), neat));
  color = mix(color.mul(dirt), vec3(0.05, 0.038, 0.026), splash) as Vec3;
  const flame = smoothstep(WINDOW.hy + 1.5, WINDOW.hy, q.y).mul(step(WINDOW.hy, q.y)).mul(smoothstep(WINDOW.hx + 0.3, 0.2, abs(q.x))).mul(has);
  const black = max(smoothstep(0.75, 0.3, spots.r.mul(0.5).add(blotch.g.mul(0.5)).add(0.35).sub(soot.mul(0.75))), flame.mul(step(0.15, soot)).mul(0.9)).mul(step(0.03, soot));
  color = mix(color, vec3(0.013, 0.012, 0.011).add(fine.g.mul(0.012)), black.mul(0.93)) as Vec3;

  // ---- behind the glass ----
  const inside = mix(vec3(0.008, 0.009, 0.01), vec3(0.1, 0.09, 0.072).mul(fine.g.mul(0.4).add(0.6)), reveal);
  const wooden = mix(mix(vec3(0.16, 0.15, 0.13), vec3(0.62, 0.6, 0.54), whole), vec3(0.03, 0.028, 0.026), nave).mul(fine.g.mul(0.5).add(0.6));
  const grid = mix(mix(bars, lead, nave), line(border.sub(0.055) as Float), shot).mul(float(1).sub(reveal));
  const planks = vec3(0.11, 0.088, 0.062).mul(hash(floor(g.y.div(0.23).add(g.x.mul(0.12))) as Float, bay as Float, seed as Float).x.mul(0.5).add(0.6)).mul(grain.mul(0.7).add(0.55));
  const hole = mix(mix(mix(inside, vec3(0.17, 0.2, 0.2), jagged), wooden, grid), mix(planks, inside, gapped), boarded);
  mat.colorNode = mix(color, hole, opening);

  const glassy = opening.mul(float(1).sub(reveal)).mul(float(1).sub(grid)).mul(float(1).sub(boarded)).mul(float(1).sub(smashed)).max(opening.mul(jagged).mul(float(1).sub(grid)));
  const wet = smoothstep(0.45, 0.7, runs).mul(0.22).mul(plain).mul(float(1).sub(neat));
  const dull = either('float', () => real().rough.sub(wet), mix(float(0.93).sub(wet), mix(float(0.62), float(0.34), spots.g), roof));
  mat.roughnessNode = mix(dull, float(0.06), glassy).add(black.mul(0.1)).clamp(0.05, 1);
  mat.metalnessNode = float(0);

  // Oil lamps behind a few panes, coloured glass in the church, and rooms that still burn.
  const waver = sin(env.time.mul(6.1).add(seed.mul(90))).mul(sin(env.time.mul(9.7).add(seed.mul(40)))).mul(0.1).add(0.92);
  const lamp = exp(length(g.sub(vec2(0.05, -0.25))).mul(-2.4)).mul(1.5).add(0.3);
  const curtain = smoothstep(0.16, 0.24, abs(g.x)).mul(0.5);
  const oil = vec3(1, 0.5, 0.17).mul(lamp).mul(float(1).sub(curtain)).mul(is(Wall.Lit)).mul(waver).mul(env.day.mul(-1.25).add(1.5)).mul(float(1).sub(shot));
  const stained = mix(mix(vec3(0.9, 0.35, 0.1), vec3(0.15, 0.3, 0.9), step(0.45, pane.y)), vec3(0.8, 0.08, 0.06), step(0.78, pane.y)).mul(step(0.4, hs)).mul(nave).mul(0.42).mul(waver);
  const heat = texture(s.noise, vec2(g.x.mul(0.6).add(h.x), g.y.mul(0.35).sub(env.time.mul(0.32)))).r;
  const fire = vec3(1.5, 0.42, 0.06).mul(smoothstep(0.4, 0.95, heat.add(g.y.mul(-0.35)))).mul(step(0.5, soot)).mul(step(h.z, 0.45)).mul(has);
  // Rooms with electric light, seen past their curtains.
  const room = mix(vec3(1, 0.56, 0.2), vec3(1, 0.7, 0.36), h.z).mul(lamp.mul(0.55).add(0.5)).mul(float(1).sub(curtain.mul(0.7))).mul(is(Wall.Glow)).mul(env.day.oneMinus()).mul(float(1).sub(shot)).mul(1.25);
  mat.emissiveNode = room.mul(float(1).sub(grid.mul(0.75))).add(oil).add(stained.mul(float(1).sub(smashed))).mul(glassy.max(is(Wall.Lit).mul(float(1).sub(grid)))).add(fire.mul(opening).mul(float(1).sub(reveal)).mul(float(1).sub(boarded)).mul(float(1).sub(grid.mul(0.9))));

  // ---- relief ----
  const post1 = sign(px).mul(smoothstep(0.03, 0, abs(abs(px).sub(0.085)))).mul(step(rail, 0).oneMinus());
  const lift = smoothstep(0.05, 0, abs(rail)).mul(step(post, 0).oneMinus());
  const pushed = framed.mul(float(1).sub(opening));
  const clayey = is(Wall.Brick).add(is(Wall.Chimney)).add(smooth.mul(off).mul(float(1).sub(beam)));
  const rough = plain.mul(float(1).sub(clayey)).mul(float(1).sub(is(Wall.Clock)));
  const stones = is(Wall.Stone).add(is(Wall.Rough)).add(foot).add(is(Wall.Ashlar));
  const relief = brickN.xy.mul(2).sub(1).mul(clayey).mul(0.9).add(plasterN.xy.mul(2).sub(1).mul(rough).mul(stones.mul(0.9).add(0.5)).mul(mix(float(1), float(0.3), neat))).mul(float(1).sub(opening));
  const tilt = vec2(ft.mul(0.25), edge.oneMinus().mul(-1.1).add(0.12)).mul(roof).mul(crisp);
  const slat = vec2(0, slats.sub(0.5).mul(is(Wall.Shutter)).mul(0.8)).add(vec2(0, smoothstep(0.25, 0.75, fract(w.y.mul(4.5))).sub(0.5).mul(is(Wall.Louvre))));
  const bulge = rf.mul(smoothstep(0.12, 0.5, rd)).mul(1.5).add(rid.xy.sub(0.5).mul(0.3)).mul(is(Wall.Stone).add(is(Wall.Rough)).add(foot)).mul(float(1).sub(opening));
  const push = either('vec2', () => real().slope.mul(1.2).mul(float(1).sub(opening)), relief.add(bulge)).add(vec2(post1.mul(0.7), lift.mul(0.35)).mul(pushed)).add(tilt).add(slat);
  const n = normalWorld.add(T.mul(push.x)).add(U.mul(push.y)).normalize();
  mat.normalNode = cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
  snowed(mat, N.y, spots.g, is(Wall.Inside).oneMinus());
  return mat;
}
