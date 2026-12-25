// What a match can be about besides command tanks: holding out against waves of machines, holding a
// hill, or capturing the flag of the other team. The match calls this once in each tick.

import { resupply } from './arms.ts';
import { DT, SPECS, TankClass, Team, TICK_RATE } from './config.ts';
import type { Match, Tank } from './match.ts';
import type { Point } from './nav.ts';

export const Goal = { Command: 0, Waves: 1, Hill: 2, Flag: 3 } as const;
export type Goal = (typeof Goal)[keyof typeof Goal];

/** The flag of a team, at home, on a tank or where that tank was lost. */
export interface Flag {
  x: number;
  z: number;
  /** Where it belongs. */
  home: Point;
  /** Tank that carries it, or -1. */
  by: number;
  /** Seat of that tank, for its name. */
  seat: number;
  /** Whether it lies on the ground away from home. */
  lost: boolean;
}

/** Everything about the goal that a player sees. */
export interface Stage {
  /** Number of the wave, from 1. 0 before the first. */
  wave: number;
  /** Machines of this wave that are not destroyed yet. */
  left: number;
  /** Where the last machines of a wave are, so that nobody has to search for them. */
  last: Point[];
  flags: [Flag, Flag] | null;
  /** Middle of the hill. */
  hill: Point | null;
  /** Whole seconds for which the players and the machines held it. */
  held: [number, number];
  /** Who stands on it: nobody, the players, the machines or both. */
  on: 0 | 1 | 2 | 3;
}

/** Radius of the hill in metres, and seconds that win it. */
export const HILL = 22;
export const HOLD = 90;
/** Captures that win, and the distance in metres at which a flag is taken or brought home. */
export const CAPTURES = 3;
const TOUCH = 6.5;
/** Longest way between the flags in metres, on maps where the teams start further apart. */
const APART = 620;
/** Seconds after which a lost flag returns by itself. */
const LIE = 30;
/** So many machines are pointed out at the end of a wave. */
const LAST = 3;
/** Seconds before the machines may start to hold the hill, unless a player gets there first. */
const HEAD_START = 45;
/** Seconds before the first wave and between two waves. */
const FIRST = 6;
const REST = 9;
/** Most machines of a wave that are on the map at once. */
const AT_ONCE = 12;

/** What happened to the flag of a team. */
export type FlagDeed = 'taken' | 'lost' | 'back' | 'won';

export const newStage = (): Stage => ({ wave: 0, left: 0, last: [], flags: null, hill: null, held: [0, 0], on: 0 });

/** Machines of a wave, the light ones first. Every fifth wave ends with a command tank. */
export function waveOf(n: number, more = 0): TankClass[] {
  const out: TankClass[] = [];
  const all = Math.min(26, 3 + Math.round(n * 1.4) + more);
  for (let i = 0; i < all; i++) {
    const k = i % 6;
    out.push(k === 1 && n > 1 ? TankClass.Hound : k === 3 && n > 3 ? TankClass.Stalker : k === 5 && n > 2 ? TankClass.Sleeper : TankClass.Drifter);
  }
  if (n % 5 === 0) out.push(TankClass.Command);
  return out;
}

export class Goals {
  readonly stage = newStage();
  private readonly m: Match;
  private readonly held = [0, 0] as [number, number];
  private queue: TankClass[] = [];
  private readonly wave = new Set<Tank>();
  private wait = FIRST;
  private fighting = false;
  private reached = false;
  private told = '';

  private readonly lain: [number, number] = [0, 0];

  constructor(m: Match) {
    this.m = m;
    if (m.goal === Goal.Flag) this.stage.flags = this.bases();
    if (m.goal !== Goal.Hill) return;
    // The last site lies between the starts of the two sides.
    const s = m.world.commandSites.at(-1)!;
    this.stage.hill = m.nav.snap(s.x, s.z);
  }

  step(): void {
    if (this.m.goal === Goal.Waves) this.waves();
    else if (this.stage.hill) this.hill(this.stage.hill);
    else if (this.stage.flags) this.flags(this.stage.flags);
    const now = JSON.stringify(this.stage);
    if (now === this.told) return;
    this.told = now;
    this.m.emit({ k: 'stage', stage: JSON.parse(now) as Stage });
  }

  /** Where a machine with nothing better to do drives. */
  lure(t: Tank): Point | null {
    const { hill, flags } = this.stage;
    if (flags) return t.seat ? this.errand(t, flags) : null;
    // A computer in the place of the player goes there as well.
    if (t.team !== Team.Machines) return t.seat === this.m.lead ? hill : null;
    if (hill) return t.id % 2 ? hill : null;
    const prey = this.m.goal === Goal.Waves ? this.m.lead?.tank : null;
    return prey ? prey.body : null;
  }

  /** Whether a computer goes on with its errand while enemies are in sight. */
  rush(t: Tank): boolean {
    const { hill, flags } = this.stage;
    if (hill) return true;
    if (!flags || !t.seat) return false;
    const at = this.errand(t, flags);
    // Two of four drive straight for the flag. The others fight their way there.
    return this.carries(t) || (at !== null && this.place(t) % 4 < 2) || (at !== null && Math.hypot(at.x - t.body.x, at.z - t.body.z) < 110);
  }

  carries(t: Tank): boolean {
    return this.stage.flags?.some((f) => f.by === t.id) ?? false;
  }

  /** Number of a tank within its team. */
  private place(t: Tank): number {
    return this.m.seats.filter((s) => s.team === t.team).indexOf(t.seat!);
  }

  /** What a computer driver does about the flags. Three of four attack, and one stays near its own flag. */
  private errand(t: Tank, flags: [Flag, Flag]): Point | null {
    const own = flags[t.team as 0 | 1];
    const theirs = flags[t.team === Team.A ? 1 : 0];
    if (theirs.by === t.id) return own.home;
    const near = Math.hypot(own.x - t.body.x, own.z - t.body.z);
    // A lost flag only has to be touched, and whoever has it must be caught.
    if ((own.lost || own.by >= 0) && near < 160) return own;
    if (this.place(t) % 4 === 3) return near > 45 ? own : null;
    if (theirs.by >= 0) return own.by >= 0 ? own : theirs;
    return theirs;
  }

  /** The flags stand on the way between the starts of the two teams, not too far from each other. */
  private bases(): [Flag, Flag] {
    const { world, nav } = this.m;
    const [a, b] = [world.spawns[0][0]!, world.spawns[1][0]!];
    const way = [{ x: a.x, z: a.z }, ...nav.path(a.x, a.z, b.x, b.z)];
    let all = 0;
    for (let i = 1; i < way.length; i++) all += Math.hypot(way[i]!.x - way[i - 1]!.x, way[i]!.z - way[i - 1]!.z);
    const at = (far: number): Point => {
      for (let i = 1; i < way.length; i++) {
        const [p, q] = [way[i - 1]!, way[i]!];
        const d = Math.hypot(q.x - p.x, q.z - p.z);
        if (far <= d) return nav.snap(p.x + ((q.x - p.x) * far) / d, p.z + ((q.z - p.z) * far) / d);
        far -= d;
      }
      return nav.snap(b.x, b.z);
    };
    const from = Math.max(38, (all - APART) / 2);
    const flag = (p: Point): Flag => ({ x: p.x, z: p.z, home: { x: p.x, z: p.z }, by: -1, seat: -1, lost: false });
    return [flag(at(from)), flag(at(all - from))];
  }

  private flags(flags: [Flag, Flag]): void {
    const { m, lain } = this;
    const back = (f: Flag): void => {
      Object.assign(f, { x: f.home.x, z: f.home.z, by: -1, seat: -1, lost: false });
    };
    const tell = (does: FlagDeed, team: Team, seat: number): void => m.emit({ k: 'flag', does, team, seat, score: [...m.score] });
    flags.forEach((f, i) => {
      const carrier = m.tankById(f.by);
      if (f.by >= 0 && !carrier) {
        // The tank is gone, and the flag lies where it was last seen.
        Object.assign(f, { by: -1, lost: true });
        lain[i] = LIE;
        tell('lost', i as Team, f.seat);
        f.seat = -1;
      }
      if (carrier) {
        // Often enough to follow it on the map.
        if (m.tick % 10 === 0) Object.assign(f, { x: Math.round(carrier.body.x * 2) / 2, z: Math.round(carrier.body.z * 2) / 2 });
        const own = flags[carrier.team as 0 | 1];
        if (own.by >= 0 || own.lost || Math.hypot(carrier.body.x - own.home.x, carrier.body.z - own.home.z) > TOUCH) return;
        m.score[carrier.team as 0 | 1]++;
        back(f);
        tell('won', i as Team, carrier.seat!.id);
        m.captured(carrier.team);
        return;
      }
      if (f.lost && (lain[i]! -= DT) <= 0) {
        back(f);
        return tell('back', i as Team, -1);
      }
      for (const t of m.tanks) {
        if (!t.seat || Math.hypot(t.body.x - f.x, t.body.z - f.z) > TOUCH) continue;
        if (t.team !== i) {
          Object.assign(f, { by: t.id, seat: t.seat.id, lost: false });
          return tell('taken', i as Team, t.seat.id);
        }
        if (!f.lost) continue;
        back(f);
        return tell('back', i as Team, t.seat.id);
      }
    });
  }

  private waves(): void {
    const { m, stage, wave } = this;
    for (const t of wave) if (t.dead) wave.delete(t);
    stage.left = this.queue.length + wave.size;
    if (stage.left > LAST) stage.last = [];
    else if (m.tick % TICK_RATE === 0 || stage.last.length > stage.left) stage.last = [...wave].map(({ body }) => ({ x: Math.round(body.x), z: Math.round(body.z) }));
    this.wait -= DT;
    if (!stage.left) {
      if (this.fighting) {
        // The last one has just been destroyed.
        this.fighting = false;
        this.wait = REST;
        this.reward();
      }
      if (this.wait > 0) return;
      this.queue = waveOf(++stage.wave, m.seats.length - 1 + (m.level.pack > 1 ? 2 : 0));
      stage.left = this.queue.length;
      this.wait = 0;
      this.fighting = true;
    }
    if (this.wait > 0 || !this.queue.length || wave.size >= AT_ONCE) return;
    this.wait = 0.8;
    const t = m.arrive(this.queue[0]!);
    if (!t) return;
    this.queue.shift();
    m.wake(t);
    wave.add(t);
  }

  /** What a wave leaves behind: full racks, some repairs, and air support after every fifth. */
  private reward(): void {
    const { m } = this;
    m.restock();
    for (const s of m.seats) {
      if (this.stage.wave % 5 === 0) s.air = true;
      const { tank } = s;
      if (!tank) continue;
      const { hp } = SPECS[tank.body.cls]!;
      resupply(tank.body.cls, tank.arms);
      tank.hp = Math.min(hp, tank.hp + hp * 0.25);
      tank.arms.mends = Math.min(m.level.repairs, tank.arms.mends + 1);
    }
    m.seatsChanged();
  }

  private hill({ x, z }: Point): void {
    const { m, stage, held } = this;
    let on = 0;
    for (const t of m.tanks) if (!t.dormant && Math.hypot(t.body.x - x, t.body.z - z) < HILL) on |= t.team === Team.Machines ? 2 : 1;
    if (on & 1) this.reached = true;
    // Until then the hill counts as empty.
    if (on === 2 && !this.reached && m.time < HEAD_START) on = 0;
    stage.on = on as Stage['on'];
    if (on === 1) held[0] += DT;
    if (on === 2) held[1] += DT;
    stage.held = [Math.floor(held[0]), Math.floor(held[1])];
    if (held[0] >= HOLD) m.finish(Team.A, 'You held the hill');
    else if (held[1] >= HOLD) m.finish(Team.Machines, 'The machines held the hill');
  }
}
