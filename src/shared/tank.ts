// How a tank moves. The server, the single-player worker and the browser's own
// prediction all run this same step, so they agree unless a message was late.

import { kickBloom, stepBloom } from './aim.ts';
import { Btn, DT, GRAVITY, Part, SPECS, TankClass } from './config.ts';
import { approach, clamp, wrapAngle } from './math.ts';
import { RULES, type Solid, type World } from './world.ts';

export interface TankInput {
  buttons: number;
  /** Direction the player looks, in world space. */
  aimYaw: number;
  aimPitch: number;
}

/** Everything the movement step reads or writes. */
export interface Body {
  cls: TankClass;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Forward speed, sideways slip to the left, and turn rate. */
  v: number;
  slip: number;
  w: number;
  vy: number;
  /** Nose-up and left-side-up lean, with their speeds. */
  pitch: number;
  roll: number;
  pitchV: number;
  rollV: number;
  /** Turret angle relative to the hull, its speed, and gun elevation. */
  turret: number;
  turretV: number;
  gun: number;
  /** Engine heat from 0 to 1, and whether it must cool before surging again. */
  heat: number;
  hot: boolean;
  /** Seconds spent pushing against something breakable. */
  press: number;
  /** Size of the aiming circle. 1 is at rest. */
  bloom: number;
  /** Broken parts, as bits of Part. */
  parts: number;
}

/** Another tank or wreck that gets in the way. */
export interface Obstacle {
  x: number;
  y: number;
  z: number;
  yaw: number;
  hx: number;
  hz: number;
  /** Set when it is a wreck, which gives way when a tank pushes it. */
  wreck?: Hulk;
  /** Set when it is a tank that still drives: which one, and how fast it moves. */
  cls?: TankClass;
  vx?: number;
  vz?: number;
}

/** Where a wreck lies. The movement step changes it. */
export interface Hulk {
  cls: TankClass;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

export function newBody(cls: TankClass, x: number, y: number, z: number, yaw: number): Body {
  return {
    cls, x, y, z, yaw, v: 0, slip: 0, w: 0, vy: 0, pitch: 0, roll: 0, pitchV: 0, rollV: 0,
    turret: 0, turretV: 0, gun: 0, heat: 0, hot: false, press: 0, bloom: 1, parts: 0,
  };
}

/** Result of the last overlap test: push direction for box A, and distance. */
const push = { nx: 0, nz: 0, depth: 0 };

/** Tests two upright boxes seen from above and fills in `push` when they overlap. */
export function overlap(
  ax: number, az: number, ahx: number, ahz: number, as: number, ac: number,
  bx: number, bz: number, bhx: number, bhz: number, bs: number, bc: number,
): boolean {
  const dx = ax - bx;
  const dz = az - bz;
  // Cosine and sine of the angle between the boxes.
  const c = Math.abs(ac * bc + as * bs);
  const s = Math.abs(as * bc - ac * bs);
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const onA = i < 2;
    const sn = onA ? as : bs;
    const cs = onA ? ac : bc;
    const side = i % 2 === 0;
    const nx = side ? cs : sn;
    const nz = side ? -sn : cs;
    const d = dx * nx + dz * nz;
    const reach = onA ? (side ? ahx + bhx * c + bhz * s : ahz + bhx * s + bhz * c) : side ? bhx + ahx * c + ahz * s : bhz + ahx * s + ahz * c;
    const depth = reach - Math.abs(d);
    if (depth <= 0) return false;
    if (depth < best) {
      best = depth;
      const sign = d < 0 ? -1 : 1;
      push.nx = nx * sign;
      push.nz = nz * sign;
      push.depth = depth;
    }
  }
  return true;
}

/** Turns a world direction into turret angle and elevation relative to the hull. */
export function aimLocal(b: Body, yaw: number, pitch: number, out: { turret: number; gun: number }): void {
  const cp = Math.cos(pitch);
  const rel = yaw - b.yaw;
  const x0 = Math.sin(rel) * cp;
  const z0 = Math.cos(rel) * cp;
  const y0 = Math.sin(pitch);
  const sp = Math.sin(b.pitch);
  const kp = Math.cos(b.pitch);
  const y1 = y0 * kp - z0 * sp;
  const z1 = y0 * sp + z0 * kp;
  const sr = Math.sin(-b.roll);
  const kr = Math.cos(b.roll);
  const x2 = x0 * kr - y1 * sr;
  const y2 = x0 * sr + y1 * kr;
  out.turret = Math.atan2(x2, z1);
  out.gun = Math.atan2(y2, Math.hypot(x2, z1));
}

export interface GunRay {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
}

/** Turns a point or direction from the hull's frame into world space. */
export function hullToWorld(b: Body, x: number, y: number, z: number, out: { x: number; y: number; z: number }): void {
  const sr = Math.sin(b.roll);
  const cr = Math.cos(b.roll);
  const x1 = x * cr - y * sr;
  const y1 = x * sr + y * cr;
  const sp = Math.sin(-b.pitch);
  const cp = Math.cos(b.pitch);
  const y2 = y1 * cp - z * sp;
  const z2 = y1 * sp + z * cp;
  const s = Math.sin(b.yaw);
  const c = Math.cos(b.yaw);
  out.x = x1 * c + z2 * s;
  out.y = y2;
  out.z = -x1 * s + z2 * c;
}

const v3 = { x: 0, y: 0, z: 0 };

/** Muzzle position and barrel direction. */
export function gunRay(b: Body, out: GunRay): GunRay {
  const spec = SPECS[b.cls]!;
  const cg = Math.cos(b.gun);
  const lx = Math.sin(b.turret) * cg;
  const ly = Math.sin(b.gun);
  const lz = Math.cos(b.turret) * cg;
  hullToWorld(b, lx, ly, lz, v3);
  out.dx = v3.x;
  out.dy = v3.y;
  out.dz = v3.z;
  hullToWorld(b, lx * spec.gunLen, spec.gunY + ly * spec.gunLen, spec.turretZ + lz * spec.gunLen, v3);
  out.x = b.x + v3.x;
  out.y = b.y + v3.y;
  out.z = b.z + v3.z;
  return out;
}

/** Rocks the hull away from a shot fired along the turret's direction, and opens the aiming circle. */
export function applyRecoil(b: Body, strength: number): void {
  b.pitchV += Math.cos(b.turret) * strength;
  b.rollV += Math.sin(b.turret) * strength * 0.8;
  b.v -= Math.cos(b.turret) * strength * 0.9;
  kickBloom(b);
}

const want = { turret: 0, gun: 0 };
const touching: Solid[] = [];

/**
 * Advances one tick. `onCrush` is called for each solid the hull breaks and must
 * mark it as broken, because the step carries on through the gap.
 */
export function stepTank(world: World, b: Body, input: TankInput, others: readonly Obstacle[], onCrush: (s: Solid, speed: number) => void): void {
  const spec = SPECS[b.cls]!;
  const btn = input.buttons;
  const left = (b.parts & Part.TrackL) !== 0;
  const right = (b.parts & Part.TrackR) !== 0;
  const engine = b.parts & Part.Engine ? 0.5 : 1;

  let throttle = (btn & Btn.Forward ? 1 : 0) - (btn & Btn.Back ? 1 : 0);
  const quarters = (btn / Btn.Quarter) & 3;
  if (quarters) throttle *= quarters / 4;
  let steer = (btn & Btn.Left ? 1 : 0) - (btn & Btn.Right ? 1 : 0);
  const part = (btn / Btn.Ease) & 31;
  if (part) steer *= part / 32;
  let traction = 1;
  // Tracks that hang in the air neither drive nor steer.
  const airborne = b.vy !== 0;
  if (left && right) {
    throttle = 0;
    steer = 0;
    traction = 0;
  } else if (left || right) {
    traction = 0.28;
  }

  const surge = (btn & Btn.Surge) !== 0 && throttle > 0 && !b.hot && traction === 1;
  b.heat = clamp(b.heat + (surge ? DT / 8 : -DT / 13), 0, 1);
  if (b.heat >= 1) b.hot = true;
  else if (b.heat < 0.35) b.hot = false;

  // Drive.
  const sin = Math.sin(b.yaw);
  const cos = Math.cos(b.yaw);
  const top = (throttle >= 0 ? spec.maxFwd : spec.maxRev) * engine * traction * (surge ? 1.32 : 1) * (1 - 0.3 * Math.abs(steer));
  const goal = throttle * top;
  const before = b.v;
  if (airborne) {
    // It flies on as it left the ground.
  } else if (throttle !== 0 && b.v * throttle >= -0.05) {
    const share = Math.abs(b.v) / Math.max(top, 0.1);
    if (share < 1) b.v = approach(b.v, goal, spec.accel * engine * (surge ? 1.6 : 1) * (1.15 - share * share) * DT);
    else b.v = approach(b.v, goal, 3 * DT);
  } else {
    b.v = approach(b.v, 0, (throttle !== 0 ? spec.accel * 2.1 : 2.6) * DT);
  }
  // Slopes pull on the hull, but tracks hold a parked tank.
  if (!airborne && (throttle !== 0 || Math.abs(b.v) > 0.4)) b.v -= Math.sin(b.pitch) * GRAVITY * 0.42 * DT;
  const drive = (b.v - before) / DT;

  // Steer. A lost track drags the hull towards its own side.
  let turnGoal = steer * spec.turn * engine * (traction === 1 ? 1 : 0.45) * (1.12 - 0.3 * clamp(Math.abs(b.v) / spec.maxFwd, 0, 1));
  if (left !== right && throttle !== 0) turnGoal += (left ? 1 : -1) * throttle * spec.turn * 0.55;
  if (!airborne) b.w = approach(b.w, turnGoal, spec.turn * (steer === 0 ? 4.5 : 3) * DT);
  b.yaw = wrapAngle(b.yaw + b.w * DT);
  if (!airborne) b.slip = approach(b.slip - b.w * b.v * DT * 0.32, 0, 9 * DT);

  b.x += (sin * b.v + cos * b.slip) * DT;
  b.z += (cos * b.v - sin * b.slip) * DT;

  collide(world, b, spec.hx, spec.hz, throttle !== 0 || steer !== 0, others, onCrush);
  settle(world, b, spec.hx, spec.hz, drive);

  // Turret and gun chase the look direction at a limited speed.
  aimLocal(b, input.aimYaw, input.aimPitch, want);
  const rate = spec.turretRate * (b.parts & Part.Turret ? 0.3 : 1);
  const err = wrapAngle(want.turret - b.turret);
  b.turretV = approach(b.turretV, clamp(err * 9, -rate, rate), rate * 7 * DT);
  b.turret = wrapAngle(b.turret + (Math.abs(err) < Math.abs(b.turretV) * DT ? err : b.turretV * DT));
  b.gun = approach(b.gun, clamp(want.gun, spec.gunMin, spec.gunMax), spec.gunRate * (b.parts & Part.Gun ? 0.5 : 1) * DT);
  stepBloom(b);
}

function collide(world: World, b: Body, hx: number, hz: number, driving: boolean, others: readonly Obstacle[], onCrush: (s: Solid, speed: number) => void): void {
  let pressed = false;
  const reach = Math.hypot(hx, hz);
  for (let pass = 0; pass < 3; pass++) {
    const sin = Math.sin(b.yaw);
    const cos = Math.cos(b.yaw);
    let moved = false;
    touching.length = 0;
    world.near(b.x, b.z, reach, (s) => {
      if (s.y1 > b.y + 0.55 && s.y0 < b.y + 2.2) touching.push(s);
    });
    for (const s of touching) {
      if (!overlap(b.x, b.z, hx, hz, sin, cos, s.x, s.z, s.hx, s.hz, s.sin, s.cos)) continue;
      const rule = RULES[s.kind]!;
      const vx = sin * b.v + cos * b.slip;
      const vz = cos * b.v - sin * b.slip;
      const into = -(vx * push.nx + vz * push.nz);
      const speed = Math.max(into, rule.crush < 1.5 ? Math.abs(b.v) : 0);
      if (rule.crush !== Infinity) pressed = true;
      if (speed >= rule.crush || (rule.crush !== Infinity && b.press > leanFor(rule.drag))) {
        onCrush(s, speed);
        b.v = through(b, rule.drag);
        b.pitchV += rule.drag * Math.min(Math.abs(b.v), 8) * 0.05;
        b.press = 0;
        continue;
      }
      const { nx, nz, depth } = push;
      if (into > 0.5) deflect(b, hx, hz, s, nx, nz, into);
      shove(b, sin, cos, nx, nz, depth, 0);
      moved = true;
    }
    for (const o of others) {
      const gave = o.wreck !== undefined && pushWreck(world, b, hx, hz, sin, cos, o, others, (s) => {
        // A wreck in front of the tank breaks what the tank itself would break.
        const { crush, drag } = RULES[s.kind]!;
        if (crush === Infinity) return false;
        pressed = true;
        if (Math.abs(b.v) < crush && b.press <= leanFor(drag)) return false;
        onCrush(s, Math.abs(b.v));
        b.press = 0;
        return true;
      });
      if (gave) moved = true;
      const dx = b.x - o.x;
      const dz = b.z - o.z;
      const r = reach + Math.hypot(o.hx, o.hz);
      if (dx * dx + dz * dz > r * r || Math.abs(b.y - o.y) > 2.4) continue;
      const skin = o.cls === undefined ? 0 : SQUEEZE;
      if (!overlap(b.x, b.z, hx + skin, hz + skin, sin, cos, o.x, o.z, o.hx, o.hz, Math.sin(o.yaw), Math.cos(o.yaw))) continue;
      if (o.cls !== undefined) {
        if (ram(b, sin, cos, o, pass === 0)) moved = true;
        continue;
      }
      if (gave && push.depth < 0.06) {
        // The wreck is on its way already. Only the last bit of overlap is left.
        b.x += push.nx * push.depth;
        b.z += push.nz * push.depth;
        continue;
      }
      shove(b, sin, cos, push.nx, push.nz, push.depth, 0.1);
      moved = true;
    }
    if (!moved) break;
  }
  b.press = pressed && driving ? b.press + DT : 0;
}

/** Fastest that a tank shoves a wreck of its own weight along, in metres per second. */
const PUSH_SPEED = 3.6;
const weight = (cls: TankClass): number => SPECS[cls]!.hx * SPECS[cls]!.hz * SPECS[cls]!.hullH;

/** Seconds that a tank has to lean on a thing before it gives way without a run-up. Solid ones take longer. */
const leanFor = (drag: number): number => 0.1 + drag * 1.2;

/**
 * Speed left after breaking something. Most of what it costs is energy, so a heavy tank at
 * full speed hardly notices a car, while a light or slow one is nearly stopped by it.
 */
function through(b: Body, drag: number): number {
  const v = Math.abs(b.v);
  const toll = (64 * (1 - (1 - drag) ** 2) * weight(TankClass.Player)) / weight(b.cls);
  const left = Math.sqrt(Math.max(0, v * v - toll * 0.7)) * (1 - drag * 0.35);
  return Math.sign(b.v) * Math.max(left, v * (1 - Math.min(0.85, drag * 1.5)));
}

/** A hull that strikes a wall or post beside its middle is turned by it, and then slides along. */
function deflect(b: Body, hx: number, hz: number, s: Solid, nx: number, nz: number, into: number): void {
  contact({ x: b.x, y: 0, z: b.z, yaw: b.yaw, hx, hz }, { x: s.x, y: 0, z: s.z, yaw: Math.atan2(s.sin, s.cos), hx: s.hx, hz: s.hz }, at);
  const arm = (at.z - b.z) * nx - (at.x - b.x) * nz;
  const inertia = (hx * hx + hz * hz) / 3;
  // The tracks hold most of the turn back.
  const turn = ((into / (1 + (arm * arm) / inertia)) * arm * 0.35) / inertia;
  if (Math.abs(b.w + turn) > Math.abs(b.w)) b.w = clamp(b.w + turn, -Math.max(0.9, Math.abs(b.w)), Math.max(0.9, Math.abs(b.w)));
}

/**
 * Two driving tanks take turns to move, so each may briefly sit this far in the other, and
 * already feels it from this far away. Otherwise only the first of them would notice a push.
 */
const SQUEEZE = 0.12;

/**
 * Two driving tanks share a collision by weight: a heavy one shoves a light one along. Each
 * works out only its own half here. The other half follows when the other tank moves. Returns
 * whether this one had to give way.
 */
function ram(b: Body, sin: number, cos: number, o: Obstacle, first: boolean): boolean {
  const { nx, nz } = push;
  const depth = push.depth - SQUEEZE;
  const other = weight(o.cls!);
  const share = other / (other + weight(b.cls));
  if (depth > 0) {
    const move = Math.max(depth * share, depth - SQUEEZE);
    b.x += nx * move;
    b.z += nz * move;
  }
  // The speed changes once in a tick, or the first of the two would take the whole blow.
  if (!first) return depth > 0.01;
  let vx = sin * b.v + cos * b.slip;
  let vz = cos * b.v - sin * b.slip;
  const into = (vx - o.vx!) * nx + (vz - o.vz!) * nz;
  if (into >= 0) return depth > 0.01;
  vx -= into * 1.1 * share * nx;
  vz -= into * 1.1 * share * nz;
  const v = vx * sin + vz * cos;
  if (into < -2) b.pitchV += clamp((b.v - v) * 0.05, -0.5, 0.5);
  b.v = v;
  b.slip = clamp(vx * cos - vz * sin, -3, 3);
  return depth > 0.01;
}

/** Middle of the corners that two overlapping boxes have inside each other. */
function contact(a: Obstacle, b: Obstacle, out: { x: number; z: number }): void {
  let x = 0;
  let z = 0;
  let n = 0;
  for (let k = 0; k < 2; k++) {
    const p = k ? b : a;
    const q = k ? a : b;
    const ps = Math.sin(p.yaw);
    const pc = Math.cos(p.yaw);
    const qs = Math.sin(q.yaw);
    const qc = Math.cos(q.yaw);
    for (let i = 0; i < 4; i++) {
      const lx = i & 1 ? p.hx : -p.hx;
      const lz = i & 2 ? p.hz : -p.hz;
      const cx = p.x + lx * pc + lz * ps;
      const cz = p.z - lx * ps + lz * pc;
      const dx = cx - q.x;
      const dz = cz - q.z;
      if (Math.abs(dx * qc - dz * qs) > q.hx + 0.01 || Math.abs(dx * qs + dz * qc) > q.hz + 0.01) continue;
      x += cx;
      z += cz;
      n++;
    }
  }
  out.x = n ? x / n : (a.x + b.x) / 2;
  out.z = n ? z / n : (a.z + b.z) / 2;
}

const at = { x: 0, z: 0 };
const nearWreck: Solid[] = [];

/** Moves a box by `d` at one point of it. Pushed beside its middle, it turns as well. */
function nudge(o: Obstacle, px: number, pz: number, nx: number, nz: number, d: number): void {
  const arm = (pz - o.z) * nx - (px - o.x) * nz;
  const inertia = (o.hx * o.hx + o.hz * o.hz) / 3;
  const go = d / (1 + (arm * arm) / inertia);
  o.x += nx * go;
  o.z += nz * go;
  o.yaw = wrapAngle(o.yaw + (arm / inertia) * go);
}

const overlapping = (a: Obstacle, b: Obstacle): boolean =>
  overlap(a.x, a.z, a.hx, a.hz, Math.sin(a.yaw), Math.cos(a.yaw), b.x, b.z, b.hx, b.hz, Math.sin(b.yaw), Math.cos(b.yaw));

/** Weight of the other wrecks that the one in front pushes along. */
let towed = 0;

/** Slides a wreck out of walls and other tanks. Returns how deep it still sits in one of them. */
function makeRoom(world: World, o: Obstacle, others: readonly Obstacle[], breaks: (s: Solid) => boolean, chain: number): number {
  let worst = 0;
  for (let pass = 0; pass < 4; pass++) {
    worst = 0;
    nearWreck.length = 0;
    world.near(o.x, o.z, Math.hypot(o.hx, o.hz), (s) => {
      if (s.y1 > o.y + 0.55 && s.y0 < o.y + 2.2) nearWreck.push(s);
    });
    for (const s of nearWreck) {
      if (!overlap(o.x, o.z, o.hx, o.hz, Math.sin(o.yaw), Math.cos(o.yaw), s.x, s.z, s.hx, s.hz, s.sin, s.cos)) continue;
      const { nx, nz, depth } = push;
      if (breaks(s)) continue;
      worst = Math.max(worst, depth);
      contact(o, { x: s.x, y: 0, z: s.z, yaw: Math.atan2(s.sin, s.cos), hx: s.hx, hz: s.hz }, at);
      nudge(o, at.x, at.z, nx, nz, depth + 0.001);
    }
    for (const other of others) {
      if (other === o || Math.abs(o.y - other.y) > 2.4 || !overlapping(other, o)) continue;
      const { nx, nz, depth } = push;
      contact(o, other, at);
      if (other.wreck && chain > 0) {
        // Wrecks push each other along.
        const old = { x: other.x, z: other.z, yaw: other.yaw };
        nudge(other, at.x, at.z, nx, nz, depth + 0.001);
        if (makeRoom(world, other, others.filter((x) => x !== o), breaks, chain - 1) <= 0.02) {
          rest(world, other);
          towed += weight(other.wreck.cls);
          continue;
        }
        Object.assign(other, old);
      }
      worst = Math.max(worst, depth);
      nudge(o, at.x, at.z, -nx, -nz, depth + 0.001);
    }
    if (worst <= 0.02) break;
  }
  return worst;
}

/** Lays a wreck on the ground where it was pushed to. */
function rest(world: World, o: Obstacle): void {
  const w = o.wreck!;
  const sin = Math.sin(o.yaw);
  const cos = Math.cos(o.yaw);
  const ex = o.hx * 0.85;
  const ez = o.hz * 0.8;
  const h = (lx: number, lz: number): number => world.tread(o.x + cos * lx + sin * lz, o.z - sin * lx + cos * lz, o.y);
  const fl = h(ex, ez);
  const fr = h(-ex, ez);
  const bl = h(ex, -ez);
  const br = h(-ex, -ez);
  o.y = Math.max((fl + fr + bl + br) / 4, world.tread(o.x, o.z, o.y) - 0.25);
  w.x = o.x;
  w.y = o.y;
  w.z = o.z;
  w.yaw = o.yaw;
  w.pitch = clamp(Math.atan2((fl + fr - bl - br) / 2, ez * 2), -0.6, 0.6);
  w.roll = clamp(Math.atan2((fl + bl - fr - br) / 2, ex * 2), -0.5, 0.5);
}

/** Shoves a wreck out of the hull's way as far as there is room. Returns whether it moved. */
function pushWreck(world: World, b: Body, hx: number, hz: number, sin: number, cos: number, o: Obstacle, others: readonly Obstacle[], breaks: (s: Solid) => boolean): boolean {
  if (Math.abs(b.x - o.x) + Math.abs(b.z - o.z) > 14 || Math.abs(b.y - o.y) > 2.4) return false;
  if (!overlap(b.x, b.z, hx, hz, sin, cos, o.x, o.z, o.hx, o.hz, Math.sin(o.yaw), Math.cos(o.yaw))) return false;
  const { nx, nz } = push;
  const before = { x: o.x, z: o.z, yaw: o.yaw };
  const hull: Obstacle = { x: b.x, y: b.y, z: b.z, yaw: b.yaw, hx, hz };
  for (let i = 0; i < 4; i++) {
    contact(o, hull, at);
    nudge(o, at.x, at.z, -push.nx, -push.nz, push.depth + 0.002);
    if (!overlapping(hull, o)) break;
  }
  towed = 0;
  if (makeRoom(world, o, others, breaks, 2) > 0.02) {
    Object.assign(o, before);
    return false;
  }
  rest(world, o);
  // Fifty tons of dead steel take the speed out of the tank, and a row of wrecks takes more.
  const share = weight(b.cls) / (weight(o.wreck!.cls) + towed);
  const limit = PUSH_SPEED * clamp(share, 0.25, 1.4);
  const vx = sin * b.v + cos * b.slip;
  const vz = cos * b.v - sin * b.slip;
  const into = -(vx * nx + vz * nz);
  if (into > limit) {
    const lost = (into - limit) * 0.22;
    const v = b.v;
    b.v += lost * (nx * sin + nz * cos);
    b.slip = clamp(b.slip + lost * (nx * cos - nz * sin), -3, 3);
    if (into > limit + 2) b.pitchV += clamp((v - b.v) * 0.05, -0.5, 0.5);
  }
  return true;
}

/** Moves the hull out of an overlap and cancels the speed that caused it. */
function shove(b: Body, sin: number, cos: number, nx: number, nz: number, depth: number, bounce: number): void {
  b.x += nx * (depth + 0.001);
  b.z += nz * (depth + 0.001);
  let vx = sin * b.v + cos * b.slip;
  let vz = cos * b.v - sin * b.slip;
  const into = vx * nx + vz * nz;
  if (into >= 0) return;
  vx -= into * (1 + bounce) * nx;
  vz -= into * (1 + bounce) * nz;
  const v = vx * sin + vz * cos;
  if (into < -2) b.pitchV += clamp((b.v - v) * 0.05, -0.5, 0.5);
  // Grinding along a wall costs some speed as well.
  b.v = v * 0.995;
  b.slip = clamp(vx * cos - vz * sin, -3, 3);
}

/** Rests the hull on the ground and lets it rock on its suspension. */
function settle(world: World, b: Body, hx: number, hz: number, drive: number): void {
  const sin = Math.sin(b.yaw);
  const cos = Math.cos(b.yaw);
  const ex = hx * 0.85;
  const ez = hz * 0.8;
  const at = (lx: number, lz: number): number => world.tread(b.x + cos * lx + sin * lz, b.z - sin * lx + cos * lz, b.y);
  const fl = at(ex, ez);
  const fr = at(-ex, ez);
  const bl = at(ex, -ez);
  const br = at(-ex, -ez);
  const target = Math.max((fl + fr + bl + br) / 4, world.tread(b.x, b.z, b.y) - 0.25);
  if (b.y - target > 0.3) {
    b.vy -= GRAVITY * DT;
    b.y += b.vy * DT;
    if (b.y <= target) {
      b.pitchV += b.vy * 0.06;
      b.y = target;
      b.vy = 0;
    }
  } else {
    b.vy = 0;
    b.y += (target - b.y) * Math.min(1, 13 * DT);
  }
  const pitch = Math.atan2((fl + fr - bl - br) / 2, ez * 2) + clamp(drive, -12, 9) * 0.0085;
  const roll = Math.atan2((fl + bl - fr - br) / 2, ex * 2) - clamp(b.w * b.v, -9, 9) * 0.006;
  b.pitchV += ((pitch - b.pitch) * 62 - b.pitchV * 7.5) * DT;
  b.rollV += ((roll - b.roll) * 74 - b.rollV * 8.5) * DT;
  b.pitch = clamp(b.pitch + b.pitchV * DT, -0.6, 0.6);
  b.roll = clamp(b.roll + b.rollV * DT, -0.5, 0.5);
}
