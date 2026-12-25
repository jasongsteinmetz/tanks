// Drivers for the machines, for empty places in versus and for players who lost
// their connection. They press the same buttons as a person and obey the same limits.

import { spreadOf } from './aim.ts';
import { solveElevation } from './ballistics.ts';
import { Btn, DT, Mode, Part, SHELLS, Shell, SPECS, TankClass, Team, TICK_RATE } from './config.ts';
import type { Match, Tank } from './match.ts';
import { clamp, type Rng, wrapAngle } from './math.ts';
import { GLOOM, VISION } from './sky.ts';
import type { Point } from './nav.ts';
import { gunRay, type GunRay } from './tank.ts';

export type Mood = 'patrol' | 'investigate' | 'fight' | 'search' | 'withdraw' | 'creep' | 'freeze' | 'charge';

export interface Brain {
  mood: Mood;
  moodAt: number;
  /** Tick of the next decision. */
  nextThink: number;
  path: Point[];
  step: number;
  goal: Point | null;
  target: number;
  /** Where the target was last noticed, and when. */
  lastX: number;
  lastZ: number;
  lastSeen: number;
  visible: boolean;
  /** Seconds the target has been in view, which delays the first shot. */
  watched: number;
  /** Seconds the loaded gun has pointed at the target, waiting for a small circle. */
  ready: number;
  /** Seconds in which the loaded gun could not reach the target from here. */
  barred: number;
  /** 0 likes to fight from close up, 1 from far away. */
  nerve: number;
  /** Aiming error in radians. It shrinks while the target is watched. */
  errYaw: number;
  errPitch: number;
  leader: number;
  /** Flank to prefer: 1 left, -1 right. */
  side: number;
  /** On the way towards an enemy, which ends as soon as it can be fired at from here. */
  closing: boolean;
  stuck: number;
  reverse: number;
  reverseTurn: number;
  hurtBy: number;
  hurtAt: number;
  /** Health when a command tank last changed position. */
  hpMark: number;
  rest: number;
  glance: number;
  buttons: number;
  slow: boolean;
}

export function newBrain(t: Tank, rng: Rng): Brain {
  return {
    mood: 'patrol', moodAt: 0, nextThink: rng.int(10), path: [], step: 0, goal: null, target: -1, lastX: 0, lastZ: 0, lastSeen: -9999, visible: false,
    watched: 0, ready: 0, barred: 0, nerve: rng.next(), errYaw: 0, errPitch: 0, leader: -1, side: rng.chance(0.5) ? 1 : -1, closing: false, stuck: 0, reverse: 0, reverseTurn: 0, hurtBy: -1, hurtAt: -9999,
    hpMark: t.hp, rest: 0, glance: rng.range(-1, 1), buttons: 0, slow: false,
  };
}

const THINK_TICKS = 8;
const ray: GunRay = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };

function setMood(m: Match, b: Brain, mood: Mood): void {
  if (b.mood === mood) return;
  b.mood = mood;
  b.moodAt = m.tick;
}

const secondsIn = (m: Match, b: Brain): number => (m.tick - b.moodAt) * DT;

/** Farthest that tanks notice each other on this map at this hour. */
const sightOf = (m: Match): number => m.world.plan.fight[1] * GLOOM[m.world.sky.time]!;

/** How far from its target a tank stops to fire. */
function stand(m: Match, t: Tank, b: Brain): number {
  const [near, far] = m.world.plan.fight;
  // The heaviest have the best guns but turn slowly, so they come closer.
  const share = t.seat ? 0.7 : t.body.cls === TankClass.Sleeper ? 0.7 : 1;
  return Math.min((near + (far - near) * b.nerve) * share, sightOf(m) * 0.9, VISION[m.world.sky.weather]! * 0.8);
}

/** Distance at which a tank stands out to somebody looking. */
function signature(m: Match, t: Tank): number {
  let r = 52;
  if (t.idle > 3.5) r = 30;
  else if (Math.abs(t.body.v) < 1) r = 42;
  const sight = sightOf(m);
  r *= sight / 75;
  if (t.lights) r += 62;
  if (t.sinceFire < 1.6) r = Math.max(r, 185, sight);
  if (t.mgOn) r = Math.max(r, 120);
  if (t.burn > 0) r += 35;
  return Math.min(r * (1 + m.anger * 0.35), Math.max(185, sight * 1.1));
}

function go(m: Match, t: Tank, x: number, z: number): void {
  const b = t.brain!;
  if (b.goal && Math.hypot(b.goal.x - x, b.goal.z - z) < 7 && b.step < b.path.length) return;
  b.goal = { x, z };
  b.closing = false;
  b.path = m.nav.path(t.body.x, t.body.z, x, z);
  b.step = Math.min(1, b.path.length);
}

function halt(b: Brain): void {
  b.goal = null;
  b.path = [];
  b.step = 0;
}

function perceive(m: Match, t: Tank, b: Brain): void {
  const me = t.body;
  let best: Tank | null = null;
  let bestScore = Infinity;
  let heard: Tank | null = null;
  let heardScore = Infinity;
  const blind = t.blind > 0 ? 0.35 : 1;
  const reach = Math.max(260, sightOf(m) * 1.1);
  for (const o of m.tanks) {
    if (o.team === t.team || o.dormant || o.protect > 0) continue;
    const dx = o.body.x - me.x;
    const dz = o.body.z - me.z;
    const d = Math.hypot(dx, dz);
    if (d > reach) continue;
    if (o.noise > d && d < heardScore) {
      heardScore = d;
      heard = o;
    }
    let range = signature(m, o) * blind * (o.cloak > 0.5 ? 0.35 : 1);
    // Looking the right way helps. Already tracking it helps more.
    const facing = Math.cos(wrapAngle(Math.atan2(dx, dz) - me.yaw - me.turret));
    range *= facing > 0.3 ? 1.15 : 0.72;
    if (o.id === b.target) range *= 1.3;
    if (t.dormant) range = Math.min(range, 44);
    // Nobody sees far through fog, snow or dust.
    range = Math.min(range, VISION[m.world.sky.weather]!);
    if (d > range && d > 12) continue;
    if (!m.sees(me, o.body)) continue;
    // Bots care about the objective, machines about whoever is closest.
    const score = d * (o.id === b.target ? 0.7 : 1) * (o.id === b.hurtBy ? 0.75 : 1) * (t.seat && o.seat ? 0.55 : 1);
    if (score < bestScore) {
      bestScore = score;
      best = o;
    }
  }
  b.visible = best !== null;
  if (best) {
    if (best.id !== b.target) {
      b.target = best.id;
      b.watched = 0;
      const rough = t.seat ? 0.05 : 0.075;
      b.errYaw = m.rng.range(-rough, rough);
      b.errPitch = m.rng.range(-0.02, 0.025);
    }
    b.lastX = best.body.x;
    b.lastZ = best.body.z;
    b.lastSeen = m.tick;
    if (t.dormant) m.wake(t);
  } else {
    b.watched = 0;
    if (heard && !t.dormant && m.tick - b.lastSeen > TICK_RATE * 2) {
      const blur = heardScore * 0.12;
      b.lastX = heard.body.x + m.rng.range(-blur, blur);
      b.lastZ = heard.body.z + m.rng.range(-blur, blur);
      if ((b.mood === 'patrol' || b.mood === 'search') && (t.seat || hunters(m, t, heard) < m.level.pack + m.destroyed * 0.5)) {
        b.target = heard.id;
        setMood(m, b, 'investigate');
        b.moodAt = m.tick;
      }
    } else if (heard && t.dormant && heardScore < 17) {
      m.wake(t);
    }
  }
  if (m.tick - b.hurtAt < 20 && !best) {
    const by = m.tankById(b.hurtBy);
    if (by) {
      b.lastX = by.body.x;
      b.lastZ = by.body.z;
      if (b.mood === 'patrol' || b.mood === 'investigate') setMood(m, b, 'search');
    }
  }
}

/** How many other machines are already after a tank. */
function hunters(m: Match, me: Tank, prey: Tank): number {
  let n = 0;
  for (const t of m.tanks) if (t !== me && t.team === Team.Machines && t.brain!.target === prey.id && t.brain!.mood !== 'patrol' && !t.dormant) n++;
  return n;
}

/** The nearest place from which a spot can be fired at from between these two distances. */
function overlook(m: Match, t: Tank, x: number, z: number, near: number, far: number): Point | null {
  const me = t.body;
  const from = Math.atan2(me.x - x, me.z - z);
  const y = m.world.ground(x, z, me.y + 1) + 1.8;
  let best: Point | null = null;
  let least = Infinity;
  for (let i = 0; i < 24; i++) {
    const a = from + m.rng.range(-1.5, 1.5);
    const r = m.rng.range(near, far);
    const p = m.nav.snap(x + Math.sin(a) * r, z + Math.cos(a) * r);
    const way = Math.hypot(p.x - me.x, p.z - me.z);
    if (way > least || way < 8 || !m.world.clear(p.x, m.world.ground(p.x, p.z, me.y + 1) + 2.4, p.z, x, y, z)) continue;
    least = way;
    best = p;
  }
  return best;
}

/** Drives to where a place can be seen and fired at from a distance, or to the place itself. */
function approachTo(m: Match, t: Tank, b: Brain, x: number, z: number): void {
  if (b.closing && b.step < b.path.length) return;
  const far = Math.min(stand(m, t, b), Math.hypot(t.body.x - x, t.body.z - z));
  const best = t.body.cls === TankClass.Hound || far < 40 ? null : overlook(m, t, x, z, far * 0.4, far);
  if (best) go(m, t, best.x, best.z);
  else go(m, t, x, z);
  b.closing = true;
}

/** Finds a nearby spot that the target cannot see. */
function coverFrom(m: Match, t: Tank, target: Tank): Point | null {
  const start = m.rng.range(0, 6.28);
  for (let i = 0; i < 9; i++) {
    const a = start + i * 0.7;
    const r = 13 + (i % 3) * 7;
    const x = t.body.x + Math.sin(a) * r;
    const z = t.body.z + Math.cos(a) * r;
    if (!m.nav.open(x, z)) continue;
    const y = m.world.ground(x, z, t.body.y + 1);
    if (!m.world.clear(target.body.x, target.body.y + 2.4, target.body.z, x, y + 1.6, z)) return { x, z };
  }
  return null;
}

/** Leaves for a place some way off that the target cannot see. */
function retreat(m: Match, t: Tank, b: Brain, target: Tank | undefined): void {
  let far: Point | null = null;
  for (let n = 0; n < 12 && !far; n++) {
    const a = m.rng.range(0, 6.28);
    const r = m.rng.range(55, 105);
    const p = m.nav.snap(t.body.x + Math.sin(a) * r, t.body.z + Math.cos(a) * r);
    if (!target || (Math.hypot(p.x - target.body.x, p.z - target.body.z) > 60 && !m.world.clear(target.body.x, target.body.y + 2.5, target.body.z, p.x, m.world.terrain(p.x, p.z) + 2, p.z))) far = p;
  }
  if (!far) return;
  setMood(m, b, 'withdraw');
  go(m, t, far.x, far.z);
}

/** The command tank that is about as far from one team's start as from the other's. */
function contested(m: Match): Tank | null {
  const [a, z] = [m.world.spawns[0][0]!, m.world.spawns[1][0]!];
  let best: Tank | null = null;
  let least = Infinity;
  for (const o of m.tanks) {
    if (o.site < 0) continue;
    const d = Math.abs(Math.hypot(o.body.x - a.x, o.body.z - a.z) - Math.hypot(o.body.x - z.x, o.body.z - z.z));
    if (d < least) {
      least = d;
      best = o;
    }
  }
  return best;
}

/** Drives to where the goal of the match draws the machines. False when there is no such place. */
function drawn(m: Match, t: Tank, b: Brain): boolean {
  const at = m.goals.lure(t);
  if (!at) return false;
  b.slow = false;
  if (b.goal && b.step < b.path.length && Math.hypot(b.goal.x - at.x, b.goal.z - at.z) < (m.goals.stage.flags ? 6 : 40)) return true;
  // A flag has to be touched.
  const off = m.goals.stage.flags ? 1.5 : 10;
  if (Math.hypot(at.x - t.body.x, at.z - t.body.z) < off * 1.2) return true;
  const p = m.nav.snap(at.x + m.rng.range(-off, off), at.z + m.rng.range(-off, off));
  go(m, t, p.x, p.z);
  return true;
}

function wander(m: Match, t: Tank, b: Brain): void {
  if (b.step < b.path.length) return;
  if (b.rest > 0) {
    b.rest -= THINK_TICKS * DT;
    return;
  }
  b.rest = m.rng.range(1.5, 7);
  const p = m.nav.snap(t.body.x + m.rng.range(-85, 85), t.body.z + m.rng.range(-85, 85));
  go(m, t, p.x, p.z);
}

/** How far a team mate may be from the player, in metres, before it comes back. */
const LEASH = 60;

/** Team mates in single player drive behind the player, one on each side and one in the middle. */
function escort(m: Match, t: Tank, lead: Tank): void {
  const place = Math.max(0, m.seats.indexOf(t.seat!) - 1);
  const a = lead.body.yaw + Math.PI + [0.75, -0.75, 0][place % 3]!;
  const far = place % 3 === 2 ? 27 : 19;
  if (Math.hypot(lead.body.x - t.body.x, lead.body.z - t.body.z) < far + 9) return halt(t.brain!);
  const p = m.nav.snap(lead.body.x + Math.sin(a) * far, lead.body.z + Math.cos(a) * far);
  go(m, t, p.x, p.z);
}

/** Moves a team mate off the road when it stands where the player wants to drive. */
function makeWay(m: Match, t: Tank, lead: Tank): boolean {
  const keys = lead.input.buttons;
  const way = keys & Btn.Forward ? 1 : keys & Btn.Back ? -1 : 0;
  if (!way) return false;
  const fx = Math.sin(lead.body.yaw) * way;
  const fz = Math.cos(lead.body.yaw) * way;
  const dx = t.body.x - lead.body.x;
  const dz = t.body.z - lead.body.z;
  const ahead = dx * fx + dz * fz;
  const aside = dx * fz - dz * fx;
  if (ahead < 0 || ahead > 24 || Math.abs(aside) > 6.5) return false;
  // The nearer free side, or further down the road where there is none.
  const first = aside < 0 ? -1 : 1;
  for (const [on, off] of [[6, 11 * first], [6, -11 * first], [14, 11 * first], [14, -11 * first], [38, 0]] as const) {
    const x = lead.body.x + fx * (ahead + on) + fz * off;
    const z = lead.body.z + fz * (ahead + on) - fx * off;
    const p = m.nav.snap(x, z);
    if (off && Math.hypot(p.x - x, p.z - z) > 5) continue;
    go(m, t, p.x, p.z);
    return true;
  }
  return false;
}

/** Bots in player tanks head for command tanks and pick up supplies on the way. */
function objective(m: Match, t: Tank, b: Brain): void {
  const lead = m.mode === Mode.Solo && t.seat !== m.lead ? m.lead?.tank : null;
  // The player keeps moving, so the way there is looked up again and again.
  if (b.step < b.path.length && !(lead && b.goal && Math.hypot(b.goal.x - lead.body.x, b.goal.z - lead.body.z) > 45 && t.hp > SPECS[t.body.cls]!.hp * 0.45)) return;
  const low = t.hp < SPECS[t.body.cls]!.hp * 0.45 || t.body.parts !== 0;
  const dry = t.arms.ap < 6;
  if (low || dry) {
    let best: Point | null = null;
    let bestD = Infinity;
    m.world.supplies.forEach((s, i) => {
      if (!m.supplies[i]!.ready || (low ? s.type !== 1 : s.type !== 0)) return;
      const d = Math.hypot(s.x - t.body.x, s.z - t.body.z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    });
    if (best) return go(m, t, (best as Point).x, (best as Point).z);
  }
  if (lead) return escort(m, t, lead);
  if (drawn(m, t, t.brain!)) return;
  let boss: Tank | null = null;
  let bossD = Infinity;
  for (const o of m.tanks) {
    if (o.site < 0) continue;
    // Team mates spread out instead of all choosing the nearest one.
    const d = Math.hypot(o.body.x - t.body.x, o.body.z - t.body.z) + ((o.site * 7 + (t.seat?.id ?? 0) * 3) % 5) * 45;
    if (d < bossD) {
      bossD = d;
      boss = o;
    }
  }
  // In versus half of each team fights over the same one.
  if (m.mode === Mode.Versus && (t.seat?.id ?? 0) % 8 < 6) boss = contested(m);
  if (!boss) return wander(m, t, b);
  const p = m.nav.snap(boss.body.x + m.rng.range(-35, 35), boss.body.z + m.rng.range(-35, 35));
  go(m, t, p.x, p.z);
}

function think(m: Match, t: Tank, b: Brain): void {
  const cls = t.body.cls;
  const me = t.body;
  perceive(m, t, b);
  if (t.dormant) return halt(b);
  const target = m.tankById(b.target);
  if (!target) {
    b.target = -1;
    b.visible = false;
  }
  if (cls === TankClass.Stalker) return stalk(m, t, b, target);
  b.slow = false;
  // Nothing keeps a tank with the flag from the way home.
  if (m.goals.carries(t) && drawn(m, t, b)) return;

  if (b.visible && target && b.mood !== 'withdraw') setMood(m, b, 'fight');
  if (cls === TankClass.Command && b.mood !== 'withdraw' && t.hp < b.hpMark - SPECS[cls]!.hp * 0.2) {
    // Wounded command tanks move instead of trading shots.
    b.hpMark = t.hp;
    retreat(m, t, b, target);
  }
  if (t.seat && b.visible && b.mood !== 'withdraw' && t.hp < b.hpMark - SPECS[cls]!.hp * 0.35) {
    // So do careful drivers, behind smoke. They mend the damage before they come back.
    b.hpMark = t.hp;
    b.buttons = Btn.Smoke;
    retreat(m, t, b, target);
  }
  if (t.hp > b.hpMark) b.hpMark = t.hp;

  // A team mate does not chase an enemy so far that the player is left alone.
  const lead = m.mode === Mode.Solo && t.seat && t.seat !== m.lead ? m.lead?.tank : null;
  if (lead && makeWay(m, t, lead)) {
    b.slow = false;
    return;
  }
  if (lead && !b.visible && b.mood !== 'withdraw' && Math.hypot(lead.body.x - me.x, lead.body.z - me.z) > LEASH) setMood(m, b, 'patrol');

  switch (b.mood) {
    case 'fight': {
      if (!target) return setMood(m, b, 'patrol');
      // Team mates keep up with the player and fire on the way.
      if (lead && Math.hypot(lead.body.x - me.x, lead.body.z - me.z) > LEASH * 1.2) return escort(m, t, lead);
      // Whoever is to take the hill or a flag does not stop to fight, but fires on the way.
      if (m.goals.rush(t) && drawn(m, t, b)) return;
      const d = Math.hypot(target.body.x - me.x, target.body.z - me.z);
      if (!b.visible) {
        if (m.tick - b.lastSeen > TICK_RATE * 2.5) {
          setMood(m, b, 'search');
          halt(b);
          approachTo(m, t, b, b.lastX, b.lastZ);
        }
        return;
      }
      if (cls === TankClass.Hound) {
        // Race around to the rear plate, one hound on each side.
        const f = target.body.yaw + Math.PI + b.side * 0.55;
        const p = m.nav.snap(target.body.x + Math.sin(f) * 13, target.body.z + Math.cos(f) * 13);
        const behind = Math.cos(wrapAngle(Math.atan2(me.x - target.body.x, me.z - target.body.z) - target.body.yaw)) < -0.45;
        if (behind && d < 28) halt(b);
        else go(m, t, p.x, p.z);
        return;
      }
      if (cls === TankClass.Sleeper) {
        if (d > stand(m, t, b)) go(m, t, target.body.x, target.body.z);
        else halt(b);
        return;
      }
      const alone = m.mode === Mode.Solo && t.seat !== null && t.seat === m.lead;
      if (alone && SPECS[target.body.cls]!.armour.front > SHELLS[Shell.Ap]!.pen) {
        // Shells bounce off the front of the heaviest tanks. Drive round to the side, as a person
        // would. Only the balance tests let the computer play the whole match.
        const seen = wrapAngle(Math.atan2(me.x - target.body.x, me.z - target.body.z) - target.body.yaw);
        if (Math.abs(seen) < 1.05) {
          if (b.step < b.path.length) return;
          const side = seen < 0 ? -1 : 1;
          const wide = m.world.plan.fight[0] / 2;
          for (const [turn, far] of [[1.7 * side, wide], [1.4 * side, wide * 0.8], [1.7 * side, 30], [1.7 * side, 18], [-1.7 * side, 30], [2.4 * side, 24]] as const) {
            const x = target.body.x + Math.sin(target.body.yaw + turn) * far;
            const z = target.body.z + Math.cos(target.body.yaw + turn) * far;
            const p = m.nav.snap(x, z);
            if (Math.hypot(p.x - x, p.z - z) < 7) return go(m, t, p.x, p.z);
          }
        }
      }
      // Fire, slip into cover while reloading, then come back out.
      const loaded = t.arms.reload < 1.2;
      if (loaded && b.barred > (alone ? 3.5 : 5)) {
        // The gun cannot reach the target from here, so try another place.
        if (b.step >= b.path.length) {
          const a = m.rng.range(0, 6.28);
          const r = m.rng.range(12, 32);
          const from = Math.atan2(me.x - target.body.x, me.z - target.body.z) + m.rng.range(-0.7, 0.7);
          const r2 = d * m.rng.range(0.55, 0.85);
          const p = d < 70 ? m.nav.snap(target.body.x + Math.sin(a) * r, target.body.z + Math.cos(a) * r) : m.nav.snap(target.body.x + Math.sin(from) * r2, target.body.z + Math.cos(from) * r2);
          go(m, t, p.x, p.z);
        }
        return;
      }
      if (!loaded && t.arms.reload > 2.5 && b.step >= b.path.length && !alone && m.rng.chance(t.seat ? 0.5 : 0.22 + m.anger * 0.2)) {
        const c = coverFrom(m, t, target);
        if (c) return go(m, t, c.x, c.z);
      }
      // Too close for comfort: back off while the next shell goes in.
      if (!loaded && !alone && !lead && d < m.world.plan.fight[0] * 0.45 && b.step >= b.path.length && m.rng.chance(0.25)) {
        const p = overlook(m, t, target.body.x, target.body.z, m.world.plan.fight[0] * 0.5, stand(m, t, b));
        if (p) return go(m, t, p.x, p.z);
      }
      const far = stand(m, t, b);
      if (loaded && d > far) {
        go(m, t, target.body.x, target.body.z);
        b.closing = true;
      } else if (loaded || (b.closing && d < far)) halt(b);
      return;
    }
    case 'withdraw':
      if (b.step >= b.path.length || secondsIn(m, b) > 24) setMood(m, b, b.visible ? 'fight' : 'patrol');
      return;
    case 'investigate':
      if (b.step >= b.path.length && secondsIn(m, b) > 1) return setMood(m, b, 'search');
      approachTo(m, t, b, b.lastX, b.lastZ);
      if (secondsIn(m, b) > 26) setMood(m, b, 'search');
      return;
    case 'search':
      if (secondsIn(m, b) > 18) {
        setMood(m, b, 'patrol');
        halt(b);
      } else if (b.step >= b.path.length) {
        approachTo(m, t, b, b.lastX + m.rng.range(-28, 28), b.lastZ + m.rng.range(-28, 28));
      }
      return;
    default: {
      if (t.seat) return objective(m, t, b);
      const lead = m.tankById(b.leader);
      if (lead) {
        const d = Math.hypot(lead.body.x - me.x, lead.body.z - me.z);
        if (d > 24) {
          const p = m.nav.snap(lead.body.x + b.side * 11, lead.body.z - 9);
          go(m, t, p.x, p.z);
        }
        return;
      }
      if (drawn(m, t, b) || cls === TankClass.Command || cls === TankClass.Sleeper) return;
      b.slow = cls === TankClass.Drifter;
      wander(m, t, b);
    }
  }
}

/** Creep closer, freeze when noticed, charge in a short burst, then vanish. */
function stalk(m: Match, t: Tank, b: Brain, target: Tank | undefined): void {
  const me = t.body;
  const known = target && m.tick - b.lastSeen < TICK_RATE * 6;
  const d = target ? Math.hypot(target.body.x - me.x, target.body.z - me.z) : Infinity;
  b.slow = b.mood === 'creep' || b.mood === 'patrol';
  switch (b.mood) {
    case 'creep':
      if (!known) return setMood(m, b, 'patrol');
      go(m, t, b.lastX, b.lastZ);
      if (b.visible && d < 62) {
        setMood(m, b, 'freeze');
        halt(b);
      }
      return;
    case 'freeze':
      halt(b);
      if (secondsIn(m, b) > 2.2) setMood(m, b, known ? 'charge' : 'patrol');
      return;
    case 'charge': {
      if (!target || secondsIn(m, b) > 6.5 || (!b.visible && m.tick - b.lastSeen > TICK_RATE * 2)) {
        setMood(m, b, 'withdraw');
        for (let n = 0; n < 8; n++) {
          const a = m.rng.range(0, 6.28);
          const p = m.nav.snap(me.x + Math.sin(a) * 95, me.z + Math.cos(a) * 95);
          if (target && Math.hypot(p.x - target.body.x, p.z - target.body.z) < 70) continue;
          return go(m, t, p.x, p.z);
        }
        return;
      }
      const f = target.body.yaw + Math.PI + b.side * 0.7;
      const p = m.nav.snap(target.body.x + Math.sin(f) * 11, target.body.z + Math.cos(f) * 11);
      if (d < 16) halt(b);
      else go(m, t, p.x, p.z);
      return;
    }
    case 'withdraw':
      if (secondsIn(m, b) > 16) setMood(m, b, 'patrol');
      return;
    default:
      if (known || b.mood === 'investigate') {
        setMood(m, b, 'creep');
        b.lastSeen = Math.max(b.lastSeen, m.tick - TICK_RATE);
      } else {
        setMood(m, b, 'patrol');
        if (!drawn(m, t, b)) wander(m, t, b);
      }
  }
}

/** Follows the current route and returns the buttons to press. */
function steer(m: Match, t: Tank, b: Brain): number {
  const me = t.body;
  while (b.step < b.path.length) {
    const p = b.path[b.step]!;
    const near = b.step === b.path.length - 1 ? 4.5 : 5.5;
    if (Math.hypot(p.x - me.x, p.z - me.z) > near) break;
    b.step++;
  }
  if (b.reverse > 0) {
    b.reverse -= DT;
    return (b.reverseTurn > 1 || b.reverseTurn < -1 ? Btn.Forward : Btn.Back) | (b.reverseTurn > 0 ? Btn.Left : Btn.Right);
  }
  if (b.step >= b.path.length) return 0;
  const p = b.path[b.step]!;
  const dx = p.x - me.x;
  const dz = p.z - me.z;
  const dist = Math.hypot(dx, dz);
  let err = wrapAngle(Math.atan2(dx, dz) - me.yaw);
  // Lean away from tanks and wrecks straight ahead.
  for (const o of m.obstaclesFor(t)) {
    const ox = o.x - me.x;
    const oz = o.z - me.z;
    const od = Math.hypot(ox, oz);
    const oa = wrapAngle(Math.atan2(ox, oz) - me.yaw);
    if (od < 11 && Math.abs(oa) < 0.75) err += (oa > 0 ? -1 : 1) * (0.9 - Math.abs(oa)) * (12 - od) * 0.16;
  }
  let out = 0;
  if (err > 0.07) out |= Btn.Left;
  else if (err < -0.07) out |= Btn.Right;
  const last = b.step === b.path.length - 1;
  const cap = (b.slow ? 0.42 : 1) * SPECS[me.cls]!.maxFwd;
  const wanted = Math.min(cap, Math.abs(err) > 0.9 ? 1 : Math.abs(err) > 0.35 ? 5 : cap, last ? 2 + dist * 0.5 : cap);
  if (Math.abs(err) < 1.4 && me.v < wanted) out |= Btn.Forward;
  else if (me.v > wanted + 2) out |= Btn.Back;
  if ((b.mood === 'charge' || (me.cls === TankClass.Hound && b.mood === 'fight')) && Math.abs(err) < 0.3) out |= Btn.Surge;

  // Back out when pushing gets nowhere.
  if (out && Math.abs(me.v) < 0.5 && (out & Btn.Forward || Math.abs(me.w) < 0.06)) b.stuck += DT;
  else b.stuck = Math.max(0, b.stuck - DT * 2);
  if (b.stuck > 1.3) {
    b.stuck = 0;
    b.reverse = m.rng.range(1.1, 2);
    // Mostly back, now and then forward, in case something stands behind.
    b.reverseTurn = (m.rng.chance(0.5) ? 1 : -1) * (m.rng.chance(0.3) ? 2 : 1);
    b.goal = null;
    b.step = b.path.length;
    if (m.rng.chance(0.3)) b.path = [];
  }
  return out;
}

export function runBrain(m: Match, t: Tank): void {
  const b = t.brain!;
  if (m.tick >= b.nextThink) {
    b.nextThink = m.tick + THINK_TICKS;
    think(m, t, b);
  }
  const me = t.body;
  const spec = SPECS[me.cls]!;
  if (t.dormant) {
    t.input = { buttons: 0, aimYaw: me.yaw + 0.25, aimPitch: -0.1 };
    t.idle = 99;
    return;
  }
  let buttons = steer(m, t, b);
  if (t.seat) buttons |= m.tick % 1200 < 500 ? Btn.Lights : 0;

  const cloaked = me.cls === TankClass.Stalker && b.mood !== 'charge' && t.sinceFire > 3;
  t.cloak = clamp(t.cloak + (cloaked ? DT / 2.5 : -DT / 0.6), 0, 1);

  let aimYaw: number;
  let aimPitch = 0.01;
  const target = m.tankById(b.target);
  if (target && b.visible) {
    b.watched += DT;
    const settle = Math.exp(-DT / (t.seat ? 1.1 : 1.5 - m.anger * 0.5));
    b.errYaw *= settle;
    b.errPitch *= settle;
    const o = target.body;
    gunRay(me, ray);
    const type = me.cls === TankClass.Hound ? Shell.Ap : t.arms.type;
    const flat = Math.hypot(o.x - ray.x, o.z - ray.z);
    const flight = flat / SHELLS[type]!.speed;
    // Lead the target, but only as well as a careful gunner could.
    const lead = clamp(b.watched / 2.5, 0.35, 0.95) * flight;
    const tx = o.x + Math.sin(o.yaw) * o.v * lead;
    const tz = o.z + Math.cos(o.yaw) * o.v * lead;
    const oy = o.y + SPECS[o.cls]!.hullH * 0.72;
    const pivotY = me.y + spec.gunY;
    const dist = Math.hypot(tx - me.x, tz - me.z);
    aimYaw = Math.atan2(tx - me.x, tz - me.z) + b.errYaw;
    aimPitch = solveElevation(type, Math.max(4, dist - spec.gunLen), oy - pivotY) + b.errPitch;

    const off = Math.abs(wrapAngle(aimYaw - Math.atan2(ray.dx, ray.dz)));
    const offPitch = Math.abs(aimPitch - Math.asin(clamp(ray.dy, -1, 1)));
    const patience = t.seat ? 0.7 : 1.5 - m.anger * 0.6 + m.level.wait;
    const wide = Math.atan2(1.2, dist);
    const steady = t.arms.reload === 0 && off < wide && offPitch < wide * 0.8;
    b.ready = steady ? b.ready + DT : 0;
    // Machines that wait for their turn stay where they are.
    if (t.arms.reload > 0 || b.watched < patience) b.barred = 0;
    else if (!steady || t.seat || target.mercy === 0) b.barred += DT;
    // Wait until the circle fits the target, but not for ever.
    if (steady && b.watched > patience && (spreadOf(me) * dist < 1.7 || b.ready > 3) && b.mood !== 'freeze' && b.mood !== 'creep' && t.blind < 2) {
      const machine = t.team === Team.Machines;
      if ((!machine || target.mercy === 0) && clearShot(m, t, target)) {
        buttons |= Btn.Fire;
        // Machines take turns, so that nobody dies to a volley they could not see coming.
        if (machine) target.mercy = m.level.gap * (1 - m.anger * 0.45);
        const spread = t.seat ? 0.018 : 0.03;
        b.errYaw = m.rng.range(-spread, spread);
        b.errPitch = m.rng.range(-0.008, 0.01);
      }
    }
    if (t.seat && t.arms.reload > 1 && dist < 70 && target.body.cls === TankClass.Hound) buttons |= Btn.Mg;
  } else if (m.tick - b.lastSeen < TICK_RATE * 7 || b.mood === 'investigate' || b.mood === 'search') {
    aimYaw = Math.atan2(b.lastX - me.x, b.lastZ - me.z) + b.glance * 0.3 * Math.sin(m.tick * 0.03);
  } else {
    // Nobody is inside, but the turret keeps twitching from side to side.
    if (m.rng.chance(0.006)) b.glance = m.rng.range(-1.3, 1.3);
    aimYaw = me.yaw + b.glance;
  }
  // Broken tracks have to be mended even under fire, everything else can wait for a quiet moment.
  const lame = (t.body.parts & (Part.TrackL | Part.TrackR)) !== 0 && m.tick - b.hurtAt > TICK_RATE * 2 && t.arms.reload > 1;
  if (t.seat && t.arms.repairWait === 0 && (lame || t.arms.repair > 0)) buttons = (buttons & Btn.Lights) | Btn.Repair;
  if (t.seat && (t.body.parts || (t.arms.mends > 0 && t.hp < spec.hp * 0.75)) && !b.visible && m.tick - b.lastSeen > TICK_RATE * 2.5 && t.arms.repairWait === 0) buttons = (buttons & Btn.Lights) | Btn.Repair;
  buttons |= b.buttons;
  b.buttons = 0;
  t.input = { buttons, aimYaw: wrapAngle(aimYaw), aimPitch: clamp(aimPitch, -0.3, 0.5) };
}

/** Checks that neither a wall nor a friend is in the way. */
function clearShot(m: Match, t: Tank, target: Tank): boolean {
  const o = target.body;
  const d = Math.hypot(o.x - ray.x, o.y + 1.2 - ray.y, o.z - ray.z);
  const hit = m.world.raycast(ray.x, ray.y, ray.z, ray.dx, ray.dy, ray.dz, Math.max(0.1, d - 3.5));
  if (hit) return false;
  for (const f of m.tanks) {
    if (f === t || f.team !== t.team) continue;
    const fx = f.body.x - ray.x;
    const fz = f.body.z - ray.z;
    const along = fx * ray.dx + fz * ray.dz;
    if (along > 0 && along < d && Math.abs(fx * ray.dz - fz * ray.dx) < 3) return false;
  }
  return true;
}
