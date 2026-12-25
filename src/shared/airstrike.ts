// Close air support: one gun run by a plane for each driver and match. The plane comes over
// the driver's shoulder, so its shells walk away from the caller along the line of sight.

import { Mode, Part, SPECS } from './config.ts';
import { Cause, Met } from './events.ts';
import type { Match, Seat, Tank } from './match.ts';
import { Outcome } from './ballistics.ts';
import { clamp } from './math.ts';

/** Seconds from the call to the first shell, which is the time to get away. */
export const AIR_LEAD = 5;
/** Seconds that the cannon fires. */
export const AIR_SECONDS = 1.8;
/** Farthest target from the caller. */
export const AIR_RANGE = 320;
/** Half length and half width of the ground that is hit. */
export const AIR_LONG = 32;
export const AIR_WIDE = 3.4;
const ROUNDS = 36;
/** The shells come down at this angle, in radians. */
const SLOPE = 0.6;
const REACH = 140;
/** No ground is hit closer to the edge of the map than this. */
const EDGE = 8;

/** Share of its full hull that each near shell costs a tank, and the most that one run can cost it. */
function bite(m: Match, t: Tank): readonly [number, number] {
  // A command tank must still be fought, and another player keeps a chance.
  if (t.site >= 0) return m.mode === Mode.Versus ? [0.07, 0.3] : [0.1, 0.4];
  if (t.seat) return [0.13, 0.6];
  return [0.3, 1.2];
}

/** Calls the plane to a place. Returns false when that is not possible. */
export function callAir(m: Match, seat: Seat, tx: number, tz: number): boolean {
  const me = seat.tank;
  if (m.over || !seat.air || !me || !Number.isFinite(tx) || !Number.isFinite(tz)) return false;
  const { x: ox, z: oz, yaw } = me.body;
  const far = Math.hypot(tx - ox, tz - oz);
  if (far > AIR_RANGE || Math.max(Math.abs(tx), Math.abs(tz)) > m.world.half - EDGE) return false;
  seat.air = false;
  m.seatsChanged();
  const dx = far > 2 ? (tx - ox) / far : Math.sin(yaw);
  const dz = far > 2 ? (tz - oz) / far : Math.cos(yaw);
  m.emit({ k: 'air', seat: seat.id, team: seat.team, x: tx, z: tz, dx, dz });
  const taken = new Map<Tank, number>();
  for (let i = 0; i < ROUNDS; i++) m.after(AIR_LEAD + (i / ROUNDS) * AIR_SECONDS, () => land(m, seat, taken, tx, tz, dx, dz, i));
  return true;
}

/** One shell comes down. */
function land(m: Match, seat: Seat, taken: Map<Tank, number>, tx: number, tz: number, dx: number, dz: number, i: number): void {
  if (m.over) return;
  const w = m.world;
  const rim = w.half - EDGE;
  const along = (i / (ROUNDS - 1) - 0.5) * 2 * AIR_LONG + m.rng.range(-2.5, 2.5);
  const side = m.rng.range(-AIR_WIDE, AIR_WIDE);
  const x = clamp(tx + dx * along + dz * side, -rim, rim);
  const z = clamp(tz + dz * along - dx * side, -rim, rim);
  const y = w.terrain(x, z) + 0.4;
  // Follow the shell down, because roofs and walls stop it.
  const [ux, uy, uz] = [dx * Math.cos(SLOPE), -Math.sin(SLOPE), dz * Math.cos(SLOPE)];
  const hit = w.raycast(x - ux * REACH, y - uy * REACH, z - uz * REACH, ux, uy, uz, REACH + 1);
  const t = hit ? hit.t : REACH;
  const [ex, ey, ez] = [x + ux * (t - REACH), y + uy * (t - REACH), z + uz * (t - REACH)];
  const solid = hit && hit.id >= 0 ? w.solids[hit.id]! : null;
  const met = solid ? Met.Solid : w.plan.wet(ex, ey, ez) ? Met.Water : Met.Ground;
  m.emit({ k: 'round', n: i, x: ex, y: ey, z: ez, met, kind: solid?.kind ?? 0, nx: hit?.nx ?? 0, ny: hit?.ny ?? 1, nz: hit?.nz ?? 0 });
  const by = seat.tank;
  if (solid) m.hurtSolid(solid, 120, ux, uz, Cause.Blast, by);
  for (const o of [...m.tanks]) {
    if (o.team === seat.team || o.protect > 0 || o.dead) continue;
    const b = o.body;
    const spec = SPECS[b.cls]!;
    if (Math.hypot(b.x - ex, b.y + 1 - ey, b.z - ez) > spec.hz + 1.7) continue;
    const [share, most] = bite(m, o);
    const before = taken.get(o) ?? 0;
    const now = Math.min(share, most - before);
    if (now <= 0.001) continue;
    taken.set(o, before + now);
    const damage = Math.round(spec.hp * now);
    const parts = m.rng.chance(0.25) ? (m.rng.chance(0.5) ? Part.TrackL : Part.TrackR) : m.rng.chance(0.12) ? Part.Engine : 0;
    b.parts |= parts;
    m.emit({ k: 'hit', target: o.id, by: by?.id ?? -1, outcome: Outcome.Pen, damage, parts, x: ex, y: ey, z: ez, fx: -dx, fz: -dz });
    m.hurt(o, damage, by, seat.team, false);
  }
}

/** True for places that the shells of a run can reach, with some room to spare. */
export function inRun(run: { x: number; z: number; dx: number; dz: number }, x: number, z: number, spare = 6): boolean {
  const ax = x - run.x;
  const az = z - run.z;
  return Math.abs(ax * run.dx + az * run.dz) < AIR_LONG + spare && Math.abs(ax * run.dz - az * run.dx) < AIR_WIDE + spare;
}

