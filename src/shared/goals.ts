// What single player is about besides command tanks: holding out against waves of machines, or
// holding a hill. The match calls this once in each tick.

import { resupply } from './arms.ts';
import { DT, SPECS, TankClass, Team, TICK_RATE } from './config.ts';
import type { Match, Tank } from './match.ts';
import type { Point } from './nav.ts';

export const Goal = { Command: 0, Waves: 1, Hill: 2 } as const;
export type Goal = (typeof Goal)[keyof typeof Goal];

/** Everything about the goal that a player sees. */
export interface Stage {
  /** Number of the wave, from 1. 0 before the first. */
  wave: number;
  /** Machines of this wave that are not destroyed yet. */
  left: number;
  /** Where the last machines of a wave are, so that nobody has to search for them. */
  last: Point[];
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
/** So many machines are pointed out at the end of a wave. */
const LAST = 3;
/** Seconds before the machines may start to hold the hill, unless a player gets there first. */
const HEAD_START = 45;
/** Seconds before the first wave and between two waves. */
const FIRST = 6;
const REST = 9;
/** Most machines of a wave that are on the map at once. */
const AT_ONCE = 12;

export const newStage = (): Stage => ({ wave: 0, left: 0, last: [], hill: null, held: [0, 0], on: 0 });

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

  constructor(m: Match) {
    this.m = m;
    if (m.goal !== Goal.Hill) return;
    // The last site lies between the starts of the two sides.
    const s = m.world.commandSites.at(-1)!;
    this.stage.hill = m.nav.snap(s.x, s.z);
  }

  step(): void {
    if (this.m.goal === Goal.Waves) this.waves();
    else if (this.stage.hill) this.hill(this.stage.hill);
    const now = JSON.stringify(this.stage);
    if (now === this.told) return;
    this.told = now;
    this.m.emit({ k: 'stage', stage: JSON.parse(now) as Stage });
  }

  /** Where a machine with nothing better to do drives. */
  lure(t: Tank): Point | null {
    const { hill } = this.stage;
    // A computer in the place of the player goes there as well.
    if (t.team !== Team.Machines) return t.seat === this.m.lead ? hill : null;
    if (hill) return t.id % 2 ? hill : null;
    const prey = this.m.goal === Goal.Waves ? this.m.lead?.tank : null;
    return prey ? prey.body : null;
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
