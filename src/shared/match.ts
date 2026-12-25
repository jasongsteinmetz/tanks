// The authoritative match. It runs on the server for online play and in a worker
// inside the browser for single player, with exactly the same rules.

import { CAPTURES, Goal, Goals } from './goals.ts';
import { Act, type Arms, MEND_BELOW, MEND_FADE, newArms, resupply, stepArms } from './arms.ts';
import { type Brain, newBrain, runBrain } from './ai.ts';
import { flyShell, Outcome, type Pose, type Projectile, rayTank, resolveHit } from './ballistics.ts';
import {
  Btn, COMMAND_TANKS, DT, Level, LEVELS, type MapId, LARGE, MATCH_SECONDS, MAX_REWIND_TICKS, Mode, ONLINE, overtimeOf, Part, PROTECT_SECONDS, RECONNECT_SECONDS,
  RESPAWN_SECONDS, Shell, SHELLS, SPECS, TankClass, Team, TICK_RATE, VERSUS_TARGET,
} from './config.ts';
import { Cause, type GameEvent, Met, type SeatInfo, type SmokeInfo, type WreckInfo } from './events.ts';
import { clamp, hashInt, Rng } from './math.ts';
import { EXIT } from './maze.ts';
import type { Plan } from './layout.ts';
import type { Sky } from './sky.ts';
import { Nav } from './nav.ts';
import { luckOf, scatter, spreadOf } from './aim.ts';
import { applyRecoil, type Body, gunRay, type GunRay, newBody, type Obstacle, stepTank, type TankInput } from './tank.ts';
import { type Block, follow, Motormen } from './tram.ts';
import { Kind, RULES, type Solid, World } from './world.ts';

export interface InputFrame extends TankInput {
  seq: number;
  /** Server tick the player was looking at, used to judge shots fairly. */
  seen: number;
}

const HISTORY = MAX_REWIND_TICKS + 1;
const SMOKE_SECONDS = 15;
const MAX_WRECKS = 36;

export interface Tank {
  id: number;
  body: Body;
  team: Team;
  hp: number;
  arms: Arms;
  input: TankInput;
  seat: Seat | null;
  brain: Brain | null;
  /** Command site this tank belongs to, or -1. */
  site: number;
  lights: boolean;
  /** Seconds without driving. The engine stops after a while. */
  idle: number;
  /** Radius in metres at which the tank can be heard. */
  noise: number;
  /** Seconds since the main gun fired. */
  sinceFire: number;
  /** Seconds of protection left after appearing. */
  protect: number;
  burn: number;
  /** Seconds that a machine stays blinded by machine-gun fire. */
  blind: number;
  /** Between 0 and 1: how invisible a stalker is. */
  cloak: number;
  /** True while a sleeper has not woken. */
  dormant: boolean;
  mgOn: boolean;
  lastBy: Tank | null;
  lastName: string;
  lastTeam: Team;
  dealt: [number, number, number];
  history: Pose[];
  /** Seconds before another machine may fire at this tank. */
  mercy: number;
  dead: boolean;
}

/** With team mates there are more machines, and all of them are tougher. These are the changes for each mate. */
export const MATE = { harm: 0.3, boss: 0.15, crowd: 1 };
/** Team mates hit harder and last longer than machines in the same small tank. */
const ALLY = { damage: 0.7, pen: 0.95, taken: 0.45 };

export interface Seat {
  id: number;
  name: string;
  team: Team;
  /** The tank it drives. */
  cls: TankClass;
  human: boolean;
  connected: boolean;
  /** Seconds since the connection was lost. */
  away: number;
  tank: Tank | null;
  respawn: number;
  queue: InputFrame[];
  credit: number;
  lastSeq: number;
  seen: number;
  starve: number;
  kills: number;
  deaths: number;
  shots: number;
  hits: number;
  command: number;
  /** One call for air support in each match, whatever happens to the tank. */
  air: boolean;
}

export interface SupplyState {
  ready: boolean;
  wait: number;
}

export interface MatchOptions {
  seed: number;
  /** The village when left out. */
  map?: MapId | Plan;
  /** Time of day and weather. The usual ones of the map when left out. */
  sky?: Sky;
  mode: Mode;
  /** Shortens matches in tests. */
  seconds?: number;
  /** Difficulty of single player. */
  level?: Level;
  /** What single player is about. */
  goal?: Goal;
}

export class Match {
  readonly world: World;
  readonly nav: Nav;
  readonly rng: Rng;
  readonly mode: Mode;
  readonly seed: number;
  readonly limit: number;
  readonly goal: Goal;
  readonly goals: Goals;
  readonly level: (typeof LEVELS)[number] | typeof ONLINE;
  tick = 0;
  tanks: Tank[] = [];
  seats: Seat[] = [];
  shells: Projectile[] = [];
  smokes: SmokeInfo[] = [];
  wrecks: WreckInfo[] = [];
  supplies: SupplyState[];
  /** Command tanks destroyed by each team. */
  score: [number, number] = [0, 0];
  destroyed = 0;
  sudden = false;
  over = false;
  winner: Team | -1 = -1;
  events: GameEvent[] = [];
  /** Damage still needed to break each solid. */
  private readonly hp: Float32Array;
  /** Drives the streetcars, where there are any. */
  readonly motormen: Motormen | null;
  private readonly panelsLeft = new Map<number, number>();
  private readonly timers: { at: number; run: () => void }[] = [];
  private nextId = 1;
  private spawnWait = 6;
  private seatsDirty = true;

  constructor(opt: MatchOptions) {
    this.seed = opt.seed >>> 0;
    this.mode = opt.mode;
    this.limit = opt.mode === Mode.Solo ? Infinity : (opt.seconds ?? MATCH_SECONDS);
    this.level = opt.mode === Mode.Solo ? LEVELS[opt.level ?? Level.Normal]! : ONLINE;
    this.world = new World(this.seed, opt.map, opt.sky);
    this.motormen = this.world.line && new Motormen(this.world.line);
    this.nav = new Nav(this.world);
    this.rng = new Rng(hashInt(this.seed, 501));
    this.hp = Float32Array.from(this.world.solids, (s) => RULES[s.kind]!.hp);
    this.supplies = this.world.supplies.map(() => ({ ready: true, wait: 0 }));
    for (const b of this.world.buildings) if (b.hollow) this.panelsLeft.set(b.id, b.count);
    this.goal = opt.goal ?? Goal.Command;
    this.goals = new Goals(this);
    this.placeMachines();
  }

  get time(): number {
    return this.tick * DT;
  }

  get timeLeft(): number {
    return Math.max(0, this.limit - this.time);
  }

  /** How roused the machines are, from 0 to 1. */
  get anger(): number {
    return this.destroyed / COMMAND_TANKS;
  }

  // ---- players ----

  /** The first seat. In single player it is the player's, and computer-controlled team mates follow it. */
  get lead(): Seat | undefined {
    return this.seats[0];
  }

  addSeat(id: number, name: string, team: Team, human: boolean, cls: TankClass = TankClass.Player): Seat {
    const seat: Seat = {
      id, name, team, cls, human, connected: human, away: 0, tank: null, respawn: 0, queue: [], credit: 4, lastSeq: 0, seen: 0, starve: 0,
      kills: 0, deaths: 0, shots: 0, hits: 0, command: 0, air: true,
    };
    this.seats.push(seat);
    this.spawnSeat(seat);
    this.seatsDirty = true;
    return seat;
  }

  /** Lets a person take over a computer-controlled seat together with its tank. */
  takeSeat(seat: Seat, name: string, cls: TankClass = seat.cls): void {
    seat.name = name;
    seat.human = true;
    seat.connected = true;
    seat.away = 0;
    seat.queue.length = 0;
    seat.lastSeq = 0;
    if (seat.cls !== cls) {
      // They bring their own tank instead of the one that the computer drove.
      seat.cls = cls;
      if (seat.tank) {
        this.removeTank(seat.tank);
        this.spawnSeat(seat);
      }
    }
    if (seat.tank) seat.tank.brain = null;
    this.seatsDirty = true;
  }

  removeSeat(seat: Seat): void {
    if (seat.tank) this.removeTank(seat.tank);
    this.seats = this.seats.filter((s) => s !== seat);
    this.seatsDirty = true;
  }

  /** Marks a lost connection. A computer drives until the player returns. */
  dropSeat(seat: Seat): void {
    seat.connected = false;
    seat.away = 0;
    seat.queue.length = 0;
    if (seat.tank) seat.tank.brain = newBrain(seat.tank, this.rng);
    this.seatsDirty = true;
  }

  returnSeat(seat: Seat): void {
    seat.connected = true;
    seat.away = 0;
    seat.queue.length = 0;
    seat.lastSeq = 0;
    if (seat.tank) seat.tank.brain = null;
    this.seatsDirty = true;
  }

  pushInput(seat: Seat, f: InputFrame): void {
    if (f.seq <= seat.lastSeq || seat.queue.length > 40) return;
    const last = seat.queue.at(-1);
    if (last && f.seq <= last.seq) return;
    seat.queue.push(f);
  }

  // ---- machines ----

  /** How many times more machines a large map gets than one of the usual size. */
  private get wide(): number {
    return Math.max(1, this.world.half / LARGE) ** 1.5;
  }

  /** How many ordinary machines should roam, by number of players. */
  private population(): number {
    let n = 0;
    for (const s of this.seats) n += s.human ? 1 : 0.4;
    // Two teams have each other to fight, so fewer machines get in the way.
    const base = this.mode === Mode.Versus ? 6 + n * 0.6 : 8 + n * 2.2;
    return Math.round(this.wide * Math.min(26, base + this.level.crowd + this.mates * MATE.crowd + this.destroyed * 1.4));
  }

  private placeMachines(): void {
    if (this.goal === Goal.Waves) return;
    if (this.goal === Goal.Command) this.world.commandSites.forEach((site, i) => {
      const p = this.nav.snap(site.x, site.z);
      const boss = this.addMachine(TankClass.Command, p.x, p.z, site.yaw);
      boss.site = i;
      for (let e = 0; e < this.level.guards; e++) {
        const q = this.nav.snap(p.x + (e ? 13 : -13), p.z + (e ? -7 : 7));
        const guard = this.addMachine(TankClass.Drifter, q.x, q.z, site.yaw);
        guard.brain!.leader = boss.id;
      }
    });
    const times = (n: number, place: () => void): void => {
      for (let i = Math.round(n * this.wide); i > 0; i--) place();
    };
    times(5, () => this.spawnMachine(TankClass.Sleeper, 90));
    times(5, () => this.spawnMachine(TankClass.Drifter, 90));
    times(1, () => this.spawnHounds(100));
    times(1, () => this.spawnMachine(TankClass.Stalker, 130));
  }

  addMachine(cls: TankClass, x: number, z: number, yaw: number): Tank {
    const t = this.addTank(cls, Team.Machines, x, z, yaw);
    t.brain = newBrain(t, this.rng);
    t.dormant = cls === TankClass.Sleeper;
    t.lights = cls === TankClass.Drifter && this.rng.chance(0.5);
    return t;
  }

  private spawnMachine(cls: TankClass, away: number): Tank | null {
    const reach = this.wide > 1 ? this.world.half * 0.9 : 270;
    for (let n = 0; n < 30; n++) {
      const p = this.nav.snap(this.rng.range(-reach, reach), this.rng.range(-reach, reach));
      if (!this.roomFor(p.x, p.z, away)) continue;
      return this.addMachine(cls, p.x, p.z, this.rng.range(-Math.PI, Math.PI));
    }
    return null;
  }

  /** Brings a machine to somewhere near the players, but out of their sight. */
  arrive(cls: TankClass): Tank | null {
    const at = this.lead?.tank?.body;
    if (!at) return null;
    for (let n = 0; n < 24; n++) {
      const a = this.rng.range(0, Math.PI * 2);
      const r = this.rng.range(110, 260);
      const x = at.x + Math.sin(a) * r;
      const z = at.z + Math.cos(a) * r;
      if (Math.max(Math.abs(x), Math.abs(z)) > this.world.half * 0.95) continue;
      const p = this.nav.snap(x, z);
      if (!this.roomFor(p.x, p.z, 90)) continue;
      // Not in a closed yard.
      const end = this.nav.path(p.x, p.z, at.x, at.z).at(-1);
      if (end && Math.hypot(end.x - at.x, end.z - at.z) < 12) return this.addMachine(cls, p.x, p.z, a + Math.PI);
    }
    return null;
  }

  private spawnHounds(away: number): void {
    const a = this.spawnMachine(TankClass.Hound, away);
    if (!a) return;
    const p = this.nav.snap(a.body.x + 9, a.body.z + 5);
    const b = this.addMachine(TankClass.Hound, p.x, p.z, a.body.yaw);
    b.brain!.leader = a.id;
    b.brain!.side = -1;
  }

  /** True when a machine can appear without anybody seeing it arrive. */
  private roomFor(x: number, z: number, away: number): boolean {
    for (const spots of this.world.spawns) for (const s of spots) if (Math.hypot(s.x - x, s.z - z) < 75) return false;
    const y = this.world.ground(x, z, 3);
    for (const t of this.tanks) {
      const d = Math.hypot(t.body.x - x, t.body.z - z);
      if (d < 9) return false;
      if (t.team === Team.Machines) continue;
      if (d < away) return false;
      if (d < 240 && this.world.clear(t.body.x, t.body.y + 3, t.body.z, x, y + 2, z)) return false;
    }
    return !this.wrecks.some((w) => Math.hypot(w.x - x, w.z - z) < 8);
  }

  private reinforce(): void {
    if (this.goal === Goal.Waves) return;
    this.spawnWait -= DT;
    if (this.spawnWait > 0) return;
    this.spawnWait = (11 - this.anger * 5) / this.wide;
    const roaming = this.tanks.filter((t) => t.team === Team.Machines && t.site < 0 && !this.tankById(t.brain!.leader, TankClass.Command));
    if (roaming.length >= this.population()) return;
    const count = (cls: TankClass): number => roaming.filter((t) => t.body.cls === cls).length;
    const r = this.rng.next();
    if (count(TankClass.Stalker) < Math.round(this.wide) + Math.floor(this.destroyed / 2) && r < 0.2) this.spawnMachine(TankClass.Stalker, 130);
    else if (r < 0.42 && count(TankClass.Hound) < 4 * this.wide + this.destroyed) this.spawnHounds(110);
    else if (r < 0.55 && count(TankClass.Sleeper) < 5 * this.wide) this.spawnMachine(TankClass.Sleeper, 100);
    else this.spawnMachine(TankClass.Drifter, 105);
  }

  /** Team mates of the player in single player. */
  private get mates(): number {
    return this.mode === Mode.Solo ? Math.max(0, this.seats.length - 1) : 0;
  }

  // ---- tanks ----

  private addTank(cls: TankClass, team: Team, x: number, z: number, yaw: number): Tank {
    const body = newBody(cls, x, this.world.ground(x, z, 40), z, yaw);
    const t: Tank = {
      id: this.nextId++, body, team, hp: SPECS[cls]!.hp, arms: newArms(cls), input: { buttons: 0, aimYaw: yaw, aimPitch: 0 }, seat: null, brain: null,
      site: -1, lights: false, idle: 0, noise: 0, sinceFire: 99, protect: 0, burn: 0, blind: 0, cloak: 0, dormant: false, mgOn: false,
      lastBy: null, lastName: '', lastTeam: Team.Machines, dealt: [0, 0, 0], history: [], mercy: 0, dead: false,
    };
    // Machines never run dry.
    if (team === Team.Machines) t.arms.ap = t.arms.he = 9999;
    this.tanks.push(t);
    return t;
  }

  private removeTank(t: Tank): void {
    t.dead = true;
    if (t.seat) t.seat.tank = null;
    this.tanks = this.tanks.filter((o) => o !== t);
  }

  tankById(id: number, cls?: TankClass): Tank | undefined {
    if (id < 0) return undefined;
    return this.tanks.find((t) => t.id === id && (cls === undefined || t.body.cls === cls));
  }

  private spawnSeat(seat: Seat): void {
    // Prefer the team's own spots, choosing the one furthest from danger.
    let best = this.world.spawns[seat.team === Team.B ? 1 : 0][0]!;
    let bestScore = -Infinity;
    for (const s of this.world.spawns[seat.team === Team.B ? 1 : 0]) {
      let danger = Infinity;
      for (const t of this.tanks) danger = Math.min(danger, Math.hypot(t.body.x - s.x, t.body.z - s.z) * (t.team === seat.team ? 2 : 1));
      if (danger > bestScore) {
        bestScore = danger;
        best = s;
      }
    }
    // Large teams need more places than there are, so the others stand around them.
    if (this.tanks.some((t) => Math.hypot(t.body.x - best.x, t.body.z - best.z) < 6)) {
      const from = best;
      for (let n = 0; n < 40; n++) {
        const [turn, far] = [n * 2.4, 10 + n * 0.6];
        const p = this.nav.snap(from.x + Math.sin(turn) * far, from.z + Math.cos(turn) * far);
        if (this.tanks.some((t) => Math.hypot(t.body.x - p.x, t.body.z - p.z) < 9)) continue;
        // Not in a closed yard. Asked from there, because a small yard is searched quickly.
        const out = this.nav.path(p.x, p.z, from.x, from.z).at(-1);
        if (!out || Math.hypot(out.x - from.x, out.z - from.z) > 6) continue;
        best = { ...p, yaw: best.yaw };
        break;
      }
    }
    const t = this.addTank(seat.cls, seat.team, best.x, best.z, best.yaw);
    t.seat = seat;
    t.protect = PROTECT_SECONDS;
    t.arms.mends = this.level.repairs;
    seat.tank = t;
    seat.credit = 4;
    if (!seat.human || !seat.connected) t.brain = newBrain(t, this.rng);
  }

  /** Tells everybody about the seats at the end of this tick. */
  seatsChanged(): void {
    this.seatsDirty = true;
  }

  emit(e: GameEvent): void {
    this.events.push(e);
  }

  after(seconds: number, run: () => void): void {
    this.timers.push({ at: this.tick + Math.round(seconds * TICK_RATE), run });
  }

  // ---- one tick ----

  step(): void {
    if (this.over) return;
    this.tick++;
    for (let i = this.timers.length - 1; i >= 0; i--) {
      const t = this.timers[i]!;
      if (t.at > this.tick) continue;
      this.timers.splice(i, 1);
      t.run();
    }
    this.runTrams();
    for (const seat of this.seats) this.stepSeat(seat);
    for (const t of [...this.tanks]) {
      if (t.dead) continue;
      if (t.brain) {
        runBrain(this, t);
        this.act(t, t.input);
      }
      this.upkeep(t);
    }
    this.flyShells();
    this.stepSupplies();
    while (this.smokes.length && this.tick - this.smokes[0]!.born > SMOKE_SECONDS * TICK_RATE) this.smokes.shift();
    this.reinforce();
    if (this.goal !== Goal.Command) this.goals.step();
    this.judge();
    if (this.seatsDirty) {
      this.seatsDirty = false;
      this.emit({ k: 'seats', seats: this.seatInfo() });
    }
  }

  /** Moves the streetcars. They ring and brake for whatever stands on the tracks. */
  private runTrams(): void {
    const { motormen, world } = this;
    if (!motormen) return;
    let blocks: Block[] | null = null;
    world.trams.forEach((s, i) => {
      if (world.state[s.id]) return;
      blocks ??= [
        ...this.tanks.map((t) => ({ x: t.body.x, z: t.body.z, r: SPECS[t.body.cls]!.hz * 0.8 })),
        ...this.wrecks.map((w) => ({ x: w.x, z: w.z, r: SPECS[w.cls]!.hz * 0.8 })),
      ];
      const others = world.trams.flatMap((o) => (o === s ? [] : [-5, 0, 5].map((k) => ({ x: o.x + o.sin * k, z: o.z + o.cos * k, r: 0.4 }))));
      const run = motormen.step(i, this.tick, [...blocks, ...others]);
      if (run) this.emit({ k: 'tram', n: i, run });
      world.moveTram(i, follow(motormen.runs[i]!, this.tick).u);
    });
  }

  private stepSeat(seat: Seat): void {
    if (!seat.tank) {
      seat.respawn -= DT;
      if (seat.respawn <= 0 && !(this.oneLife && seat === this.lead)) {
        this.spawnSeat(seat);
        this.seatsDirty = true;
      }
      // Old commands must not move the next tank.
      while (seat.queue.length > 2) seat.lastSeq = seat.queue.shift()!.seq;
      return;
    }
    if (!seat.human) return;
    if (!seat.connected) {
      seat.away += DT;
      if (seat.away > RECONNECT_SECONDS) {
        seat.human = false;
        seat.name = `${seat.name.slice(0, 10)} (AI)`;
        this.seatsDirty = true;
      }
      return;
    }
    // Late messages may catch up, but a browser can never act more often than real time allows.
    seat.credit = Math.min(seat.credit + 1, 18);
    let ran = 0;
    while (seat.queue.length && seat.credit >= 1 && (ran === 0 || seat.queue.length > 2)) {
      const f = seat.queue.shift()!;
      seat.lastSeq = f.seq;
      seat.seen = clamp(f.seen, this.tick - MAX_REWIND_TICKS, this.tick);
      seat.credit--;
      seat.starve = 0;
      ran++;
      if (!seat.tank) return;
      seat.tank.input = f;
      this.act(seat.tank, f);
    }
    if (!ran && ++seat.starve > 18 && seat.tank) {
      seat.tank.input = { ...seat.tank.input, buttons: seat.tank.input.buttons & (Btn.Lights | Btn.He) };
      this.act(seat.tank, seat.tank.input);
    }
  }

  private readonly blockers: Obstacle[] = [];
  /** Where each wreck was when the players last heard of it, and where routes avoid it. */
  private readonly lain = new Map<number, { x: number; z: number; yaw: number; navX: number; navZ: number }>();

  /** Tells the players about wrecks that were pushed. The numbers are rounded here too, so that everyone goes on from the same ones. */
  reportPushed(): void {
    for (const w of this.wrecks) {
      const at = this.lain.get(w.id);
      if (!at || (at.x === w.x && at.z === w.z && at.yaw === w.yaw)) continue;
      for (const k of ['x', 'y', 'z', 'yaw', 'pitch', 'roll'] as const) w[k] = Math.round(w[k] * 1000) / 1000;
      at.x = w.x;
      at.z = w.z;
      at.yaw = w.yaw;
      if (Math.hypot(w.x - at.navX, w.z - at.navZ) > 1) {
        this.nav.setWreck(at.navX, at.navZ, false);
        this.nav.setWreck(w.x, w.z, true);
        at.navX = w.x;
        at.navZ = w.z;
      }
      this.emit({ k: 'pushed', id: w.id, x: w.x, y: w.y, z: w.z, yaw: w.yaw, pitch: w.pitch, roll: w.roll });
    }
  }

  /** Tanks and wrecks near enough to bump into. */
  obstaclesFor(t: Tank): Obstacle[] {
    const out = this.blockers;
    out.length = 0;
    const b = t.body;
    for (const o of this.tanks) {
      if (o === t || Math.abs(o.body.x - b.x) > 12 || Math.abs(o.body.z - b.z) > 12) continue;
      const s = SPECS[o.body.cls]!;
      const sin = Math.sin(o.body.yaw);
      const cos = Math.cos(o.body.yaw);
      out.push({ x: o.body.x, y: o.body.y, z: o.body.z, yaw: o.body.yaw, hx: s.hx, hz: s.hz, cls: o.body.cls, vx: sin * o.body.v + cos * o.body.slip, vz: cos * o.body.v - sin * o.body.slip });
    }
    for (const w of this.wrecks) {
      if (Math.abs(w.x - b.x) > 12 || Math.abs(w.z - b.z) > 12) continue;
      out.push(wreckObstacle(w));
    }
    return out;
  }

  /** Runs one control frame for a tank: drive, aim and use weapons. */
  private act(t: Tank, input: TankInput): void {
    const b = t.body;
    const spec = SPECS[b.cls]!;
    stepTank(this.world, b, input, this.obstaclesFor(t), (s, speed) => this.breakSolid(s, Math.sin(b.yaw) * Math.sign(b.v || 1), Math.cos(b.yaw) * Math.sign(b.v || 1), speed, Cause.Crush, t));
    const driving = (input.buttons & (Btn.Forward | Btn.Back | Btn.Left | Btn.Right)) !== 0;
    t.idle = driving ? 0 : t.idle + DT;
    if (t.seat) t.lights = (input.buttons & Btn.Lights) !== 0;
    const surging = (input.buttons & Btn.Surge) !== 0 && driving && !b.hot;
    t.noise = t.idle > 3.5 ? 0 : driving ? 34 + Math.abs(b.v) * 2.4 + (surging ? 45 : 0) : 20;

    const acts = stepArms(b.cls, t.arms, b.parts, input.buttons, b.v, t.hp < spec.hp * MEND_BELOW);
    t.mgOn = (input.buttons & Btn.Mg) !== 0 && !t.arms.mgHot;
    if (acts & Act.Fire) this.fire(t);
    if (acts & Act.Mg) this.machineGun(t);
    if (acts & Act.Smoke) this.launchSmoke(t);
    if (acts & Act.Repaired) {
      b.parts = 0;
      t.burn = 0;
      if (t.arms.mends > 0 && t.hp < spec.hp * MEND_BELOW) {
        t.hp = Math.min(spec.hp, t.hp + spec.hp * this.level.mend * MEND_FADE ** (this.level.repairs - t.arms.mends));
        t.arms.mends--;
      }
      this.emit({ k: 'repaired', id: t.id });
    }
  }

  private upkeep(t: Tank): void {
    t.sinceFire += DT;
    t.protect = Math.max(0, t.protect - DT);
    t.blind = Math.max(0, t.blind - DT);
    t.mercy = Math.max(0, t.mercy - DT);
    if (t.sinceFire < 0.6) t.noise = Math.max(t.noise, 230);
    else if (t.mgOn) t.noise = Math.max(t.noise, 120);
    const b = t.body;
    if (b.parts & Part.Fire) {
      t.burn += DT;
      t.hp -= SPECS[b.cls]!.hp * 0.013 * DT * (t.seat ? Math.min(1, this.level.harm * 1.4) : 1);
      if (t.burn > 11) {
        t.burn = 0;
        b.parts &= ~Part.Fire;
      }
      if (t.hp <= 0) return this.destroy(t, false);
    }
    const old = t.history.length >= HISTORY ? t.history.pop()! : ({} as Pose);
    old.cls = b.cls;
    old.x = b.x;
    old.y = b.y;
    old.z = b.z;
    old.yaw = b.yaw;
    old.pitch = b.pitch;
    old.roll = b.roll;
    old.turret = b.turret;
    t.history.unshift(old);
  }

  // ---- weapons ----

  private readonly ray: GunRay = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };

  private fire(t: Tank): void {
    const g = scatter(gunRay(t.body, this.ray), spreadOf(t.body), t.seat?.human ? luckOf(t.seat.lastSeq) : [this.rng.next(), this.rng.next()]);
    const spec = SHELLS[t.arms.type]!;
    const own = SPECS[t.body.cls]!;
    // Start inside the hull, so that a barrel poking through a wall cannot shoot past it.
    const back = own.gunLen - 0.6;
    const p: Projectile = {
      id: this.nextId++, type: t.arms.type, x: g.x - g.dx * back, y: g.y - g.dy * back, z: g.z - g.dz * back,
      vx: g.dx * spec.speed, vy: g.dy * spec.speed, vz: g.dz * spec.speed, owner: t.id, team: t.team,
      damage: spec.damage * (small(t) ? ALLY.damage : own.damageMul), pen: spec.pen * (small(t) ? ALLY.pen : own.penMul),
      rewind: t.seat?.human && t.seat.connected ? clamp(this.tick - t.seat.seen, 0, MAX_REWIND_TICKS) : 0, age: 0,
    };
    this.shells.push(p);
    t.sinceFire = 0;
    t.protect = 0;
    if (t.seat) t.seat.shots++;
    this.emit({ k: 'shell', id: p.id, type: p.type, owner: t.id, seq: t.seat?.lastSeq ?? 0, x: g.x, y: g.y, z: g.z, vx: p.vx, vy: p.vy, vz: p.vz });
    applyRecoil(t.body, recoilOf(t.body.cls));
  }

  private flyShells(): void {
    for (const p of [...this.shells]) {
      const speed = Math.hypot(p.vx, p.vy, p.vz);
      const x = p.x;
      const y = p.y;
      const z = p.z;
      flyShell(p);
      if (!this.sweep(p, x, y, z, speed * DT)) this.shells.splice(this.shells.indexOf(p), 1);
    }
  }

  /** Checks one tick of flight. Returns false once the shell is spent. */
  private sweep(p: Projectile, x: number, y: number, z: number, travel: number): boolean {
    for (let pass = 0; pass < 4; pass++) {
      const dx = p.x - x;
      const dy = p.y - y;
      const dz = p.z - z;
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-4) return true;
      const ux = dx / len;
      const uy = dy / len;
      const uz = dz / len;
      const wall = this.world.raycast(x, y, z, ux, uy, uz, len);
      let best = wall ? wall.t : len;
      let struck: Tank | null = null;
      let hit = null;
      for (const t of this.tanks) {
        if (t.id === p.owner) continue;
        const pose = t.history[Math.min(p.rewind, t.history.length - 1)] ?? t.body;
        const h = rayTank(pose, x, y, z, ux, uy, uz, best);
        if (h) {
          best = h.t;
          hit = h;
          struck = t;
        }
      }
      let wreck = false;
      for (const w of this.wrecks) {
        const h = rayTank(w, x, y, z, ux, uy, uz, best);
        if (h) {
          best = h.t;
          hit = h;
          struck = null;
          wreck = true;
        }
      }
      const ex = x + ux * best;
      const ey = y + uy * best;
      const ez = z + uz * best;
      if (struck && hit) {
        this.endShell(p, Met.Tank, struck.body.cls, ex, ey, ez, hit.nx, hit.ny, hit.nz);
        this.strike(p, struck, hit, ex, ey, ez, ux, uz);
        if (p.type === Shell.He) this.blast(ex, ey, ez, p, struck);
        return false;
      }
      if (wreck && hit) {
        this.endShell(p, Met.Wreck, 0, ex, ey, ez, hit.nx, hit.ny, hit.nz);
        if (p.type === Shell.He) this.blast(ex, ey, ez, p, null);
        return false;
      }
      if (!wall) return p.age < 8 * TICK_RATE && Math.abs(p.x) < this.world.half + 128 && Math.abs(p.z) < this.world.half + 128;
      const met = wall.id >= 0 ? Met.Solid : this.world.plan.wet(ex, ey, ez) ? Met.Water : Met.Ground;
      const solid = wall.id >= 0 ? this.world.solids[wall.id]! : null;
      const kind = solid ? solid.kind : 0;
      if (p.type === Shell.He || !solid || RULES[kind]!.hp === Infinity || kind === Kind.Collapse || kind === Kind.Container) {
        this.endShell(p, met, kind, ex, ey, ez, wall.nx, wall.ny, wall.nz);
        const by = this.tankById(p.owner) ?? null;
        if (solid) this.hurtSolid(solid, p.type === Shell.He ? 320 : 130, ux, uz, Cause.Shell, by);
        if (p.type === Shell.He) this.blast(ex, ey, ez, p, null);
        return false;
      }
      // Armour-piercing shells punch through thin things and lose some force.
      this.endShell(p, met, kind, ex, ey, ez, wall.nx, wall.ny, wall.nz, true);
      this.hurtSolid(solid, 400, ux, uz, Cause.Shell, this.tankById(p.owner) ?? null);
      p.pen *= 0.8;
      p.damage *= 0.88;
      if (p.pen < 60) return false;
      x = ex;
      y = ey;
      z = ez;
      travel -= best;
      if (travel <= 0) return true;
    }
    return true;
  }

  private endShell(p: Projectile, met: Met, kind: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, through = false): void {
    this.emit({ k: 'end', id: through ? -1 : p.id, owner: p.owner, met, kind, x, y, z, nx, ny, nz, type: p.type });
  }

  private strike(p: Projectile, target: Tank, hit: NonNullable<ReturnType<typeof rayTank>>, x: number, y: number, z: number, ux: number, uz: number): void {
    const by = this.tankById(p.owner) ?? null;
    const friendly = p.team === target.team;
    const r = resolveHit(this.rng, target.body, hit, p);
    const share = this.harm(target, p.team);
    // With a single life, one unlucky hit in the ammunition must not end everything.
    r.damage = Math.round(r.outcome === Outcome.Rack && this.mode === Mode.Solo && target.seat ? SPECS[target.body.cls]!.hp * this.level.rack : r.damage * share);
    if (by?.seat && !friendly) by.seat.hits++;
    if (friendly || target.protect > 0) return;
    const before = target.hp;
    target.body.parts |= r.parts;
    this.emit({ k: 'hit', target: target.id, by: p.owner, outcome: r.outcome, damage: Math.min(r.damage, Math.max(0, Math.ceil(before))), parts: r.parts, x, y, z, fx: -ux, fz: -uz });
    // A hit rocks the target even when it does no harm.
    target.body.pitchV += clamp(-(ux * Math.sin(target.body.yaw) + uz * Math.cos(target.body.yaw)), -1, 1) * 0.35;
    this.hurt(target, r.damage, by, p.team, r.outcome === Outcome.Rack);
  }

  /** Share of its damage that a hit by this team does, which makes up for few players. */
  private harm(t: Tank, team: Team): number {
    if (t.site >= 0) {
      // Two teams should have time to meet at a command tank. Two friends need it softer than four.
      if (this.mode === Mode.Versus) return 0.65;
      return this.mode === Mode.Coop ? clamp(2.4 - this.seats.length * 0.22, 1.5, 2) : this.level.boss / (1 + this.mates * MATE.boss);
    }
    if (team !== Team.Machines || !t.seat) return 1;
    if (this.mode === Mode.Solo) return this.level.harm * (1 + this.anger * 0.3) * (1 + this.mates * MATE.harm);
    if (this.mode === Mode.Versus) return 0.52;
    return Math.min(0.6, 0.32 + this.seats.length * 0.07);
  }

  hurt(t: Tank, damage: number, by: Tank | null, team: Team, rack: boolean): void {
    if (t.dead || t.protect > 0) return;
    if (small(t)) damage *= ALLY.taken;
    if (t.dormant) this.wake(t);
    if (t.brain) {
      t.brain.hurtBy = by?.id ?? -1;
      t.brain.hurtAt = this.tick;
    }
    const real = Math.min(damage, t.hp);
    t.hp -= damage;
    if (by) {
      t.lastBy = by;
      t.lastName = by.seat?.name ?? SPECS[by.body.cls]!.name;
      t.lastTeam = by.team;
    }
    t.dealt[team] += real;
    if (t.site >= 0 && by?.seat) by.seat.command += real;
    if (t.hp <= 0) this.destroy(t, rack);
  }

  private blast(x: number, y: number, z: number, p: Projectile, direct: Tank | null): void {
    const spec = SHELLS[Shell.He]!;
    const by = this.tankById(p.owner) ?? null;
    this.explode(x, y, z, spec.splash, spec.splashDamage * (p.damage / spec.damage), by, p.team, direct);
  }

  /** Damages everything near a point. */
  private explode(x: number, y: number, z: number, radius: number, damage: number, by: Tank | null, team: Team, skip: Tank | null): void {
    for (const t of [...this.tanks]) {
      if (t === skip || (t.team === team && t !== by) || t.protect > 0) continue;
      const spec = SPECS[t.body.cls]!;
      const d = Math.max(0, Math.hypot(t.body.x - x, t.body.y + 1 - y, t.body.z - z) - spec.hx);
      if (d > radius) continue;
      const k = 1 - d / radius;
      const amount = Math.round(damage * k * clamp(55 / spec.armour.side, 0.3, 1.2) * this.harm(t, team));
      if (amount < 3) continue;
      const len = Math.hypot(x - t.body.x, z - t.body.z) || 1;
      this.emit({ k: 'hit', target: t.id, by: by?.id ?? -1, outcome: Outcome.Splash, damage: amount, parts: 0, x, y, z, fx: (x - t.body.x) / len, fz: (z - t.body.z) / len });
      this.hurt(t, amount, by, team, false);
    }
    const reach = radius * 0.62;
    const near: Solid[] = [];
    this.world.near(x, z, reach, (s) => near.push(s));
    for (const s of near) {
      if (s.y0 > y + reach || s.y1 < y - reach) continue;
      const dx = x - s.x;
      const dz = z - s.z;
      const lx = Math.max(0, Math.abs(dx * s.cos - dz * s.sin) - s.hx);
      const lz = Math.max(0, Math.abs(dx * s.sin + dz * s.cos) - s.hz);
      const d = Math.hypot(lx, lz);
      if (d > reach) continue;
      const len = Math.hypot(dx, dz) || 1;
      this.hurtSolid(s, damage * 1.5 * (1 - d / reach), -dx / len, -dz / len, Cause.Blast, by);
    }
  }

  private machineGun(t: Tank): void {
    const g = gunRay(t.body, this.ray);
    const spread = 0.011;
    const dx = g.dx + this.rng.range(-spread, spread);
    const dy = g.dy + this.rng.range(-spread, spread) * 0.7;
    const dz = g.dz + this.rng.range(-spread, spread);
    const len = Math.hypot(dx, dy, dz);
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    t.protect = 0;
    const range = 210;
    const wall = this.world.raycast(g.x, g.y, g.z, ux, uy, uz, range);
    let best = wall ? wall.t : range;
    let struck: Tank | null = null;
    const rewind = t.seat?.human && t.seat.connected ? clamp(this.tick - t.seat.seen, 0, MAX_REWIND_TICKS) : 0;
    for (const o of this.tanks) {
      if (o === t) continue;
      const h = rayTank(o.history[Math.min(rewind, o.history.length - 1)] ?? o.body, g.x, g.y, g.z, ux, uy, uz, best);
      if (h) {
        best = h.t;
        struck = o;
      }
    }
    if (struck) {
      if (struck.team === t.team || struck.protect > 0) return;
      // Bullets cannot beat armour, but they smash lamps and optics.
      if (struck.team === Team.Machines) struck.blind = Math.min(4, struck.blind + 0.35);
      struck.lights = struck.seat ? struck.lights : false;
      struck.cloak = Math.min(struck.cloak, 0.4);
      const thin = struck.body.cls === TankClass.Hound || struck.body.cls === TankClass.Stalker;
      this.hurt(struck, thin ? 3 : 0, t, t.team, false);
    } else if (wall && wall.id >= 0) {
      const s = this.world.solids[wall.id]!;
      if (s.kind !== Kind.Collapse) this.hurtSolid(s, 11, ux, uz, Cause.Mg, t);
    }
  }

  private launchSmoke(t: Tank): void {
    const b = t.body;
    const yaw = b.yaw + b.turret;
    for (let i = 0; i < 5; i++) {
      const a = yaw + (i - 2) * 0.42;
      const d = 13 + (i % 2) * 3;
      const hit = this.world.raycast(b.x, b.y + 2.4, b.z, Math.sin(a), 0, Math.cos(a), d);
      const far = hit ? Math.max(2, hit.t - 1) : d;
      const x = b.x + Math.sin(a) * far;
      const z = b.z + Math.cos(a) * far;
      const cloud: SmokeInfo = { id: this.nextId++, x, y: this.world.ground(x, z, b.y + 1), z, r: 6.2, born: this.tick };
      this.smokes.push(cloud);
      this.emit({ k: 'smoke', cloud });
    }
  }

  /** True when smoke hides one point from another. */
  smoked(ax: number, az: number, bx: number, bz: number): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz || 1;
    for (const s of this.smokes) {
      if (this.tick - s.born < TICK_RATE * 0.7) continue;
      const u = clamp(((s.x - ax) * dx + (s.z - az) * dz) / len2, 0, 1);
      const px = ax + dx * u - s.x;
      const pz = az + dz * u - s.z;
      if (px * px + pz * pz < s.r * s.r * 0.7) return true;
    }
    return false;
  }

  /** True when a crew in one tank could see another tank. */
  sees(a: Body, b: Body, eye = SPECS[a.cls]!.turretTop + 0.2): boolean {
    if (this.smoked(a.x, a.z, b.x, b.z)) return false;
    const h = SPECS[b.cls]!.turretTop;
    return this.world.clear(a.x, a.y + eye, a.z, b.x, b.y + h - 0.2, b.z) || this.world.clear(a.x, a.y + eye, a.z, b.x, b.y + h * 0.5, b.z);
  }

  // ---- destruction ----

  hurtSolid(s: Solid, damage: number, dx: number, dz: number, cause: Cause, by: Tank | null): void {
    if (this.world.state[s.id] || this.hp[s.id] === Infinity) return;
    this.hp[s.id]! -= damage;
    if (s.kind === Kind.Collapse) {
      const share = this.hp[s.id]! / RULES[s.kind]!.hp;
      const stage = share <= 0 ? 3 : share < 0.36 ? 2 : share < 0.72 ? 1 : 0;
      if (stage > this.world.buildingState[s.building]!) this.damageBuilding(s.building, stage);
      return;
    }
    if (this.hp[s.id]! <= 0) this.breakSolid(s, dx, dz, cause === Cause.Mg ? 1 : 9, cause, by);
  }

  private breakSolid(s: Solid, dx: number, dz: number, speed: number, cause: Cause, by: Tank | null): void {
    if (this.world.state[s.id]) return;
    if (s.kind === Kind.Tram) this.emit({ k: 'tram', n: s.variant, run: this.motormen!.wreck(s.variant, this.tick) });
    this.world.state[s.id] = 1;
    this.emit({ k: 'break', id: s.id, dx, dz, speed, cause });
    if (s.kind === Kind.Tanker || s.kind === Kind.Pump) {
      const big = s.kind === Kind.Tanker;
      this.after(cause === Cause.Blast ? 0.25 : 0.12, () => {
        this.emit({ k: 'boom', x: s.x, y: s.y0 + 1.5, z: s.z, size: big ? 2.4 : 1.3 });
        this.explode(s.x, s.y0 + 1.5, s.z, big ? 15 : 8, big ? 420 : 170, by, by?.team ?? Team.Machines, null);
      });
    }
    if (s.building >= 0) {
      const b = this.world.buildings[s.building]!;
      const left = (this.panelsLeft.get(b.id) ?? 1) - 1;
      this.panelsLeft.set(b.id, left);
      const state = this.world.buildingState[b.id]!;
      const share = left / b.count;
      // Losing enough walls brings the roof down after a moment of warning.
      if (share < 0.42 && state < 2) {
        this.damageBuilding(b.id, 2);
        this.after(2.5, () => this.damageBuilding(b.id, 3));
      } else if (share < 0.7 && state < 1) {
        this.damageBuilding(b.id, 1);
      }
    }
    if (RULES[s.kind]!.crush > 1.5) this.nav.rebuild(s.x, s.z, 6);
  }

  private damageBuilding(id: number, stage: number): void {
    const w = this.world;
    if (w.buildingState[id]! >= stage) return;
    w.buildingState[id] = stage;
    const b = w.buildings[id]!;
    if (stage === 3) for (let i = b.first; i < b.first + b.count; i++) w.state[i] = 1;
    this.emit({ k: 'building', id, state: stage });
    if (stage === 3) this.nav.rebuild(b.x, b.z, Math.max(b.hx, b.hz) + 6);
  }

  wake(t: Tank): void {
    if (!t.dormant) return;
    t.dormant = false;
    t.lights = true;
    t.idle = 0;
    this.emit({ k: 'wake', id: t.id, x: t.body.x, z: t.body.z });
  }

  private destroy(t: Tank, rack: boolean): void {
    if (t.dead) return;
    const b = t.body;
    this.removeTankKeepSeat(t);
    const wreck: WreckInfo = { id: this.nextId++, tank: t.id, cls: b.cls, team: t.team, x: b.x, y: b.y, z: b.z, yaw: b.yaw, pitch: b.pitch, roll: b.roll, turret: b.turret, blown: rack };
    this.wrecks.push(wreck);
    this.nav.setWreck(b.x, b.z, true);
    this.lain.set(wreck.id, { x: b.x, z: b.z, yaw: b.yaw, navX: b.x, navZ: b.z });
    this.emit({ k: 'wreck', wreck: { ...wreck } });
    if (this.wrecks.length > MAX_WRECKS) {
      const old = this.wrecks.shift()!;
      const at = this.lain.get(old.id)!;
      this.nav.setWreck(at.navX, at.navZ, false);
      this.lain.delete(old.id);
      this.emit({ k: 'unwreck', id: old.id });
    }
    this.emit({ k: 'kill', victim: t.seat?.name ?? SPECS[b.cls]!.name, victimTeam: t.team, cls: b.cls, by: t.lastName, byTeam: t.lastTeam, rack });
    if (t.lastBy?.seat && t.lastTeam !== t.team) t.lastBy.seat.kills++;
    this.seatsDirty = true;
    if (t.seat) {
      t.seat.deaths++;
      t.seat.tank = null;
      t.seat.respawn = RESPAWN_SECONDS;
      if (this.mode === Mode.Solo) {
        if (this.oneLife && t.seat === this.lead) this.finish(Team.Machines, this.goals.stage.wave ? `Your tank was destroyed in wave ${this.goals.stage.wave}` : 'Your tank was destroyed');
      }
      else if (this.mode === Mode.Versus && this.sudden && this.goal !== Goal.Flag && t.lastTeam !== Team.Machines && t.lastTeam !== t.team) this.finish(t.lastTeam, 'Decided by the last kill');
    }
    if (t.site >= 0) this.commandDown(t);
  }

  private removeTankKeepSeat(t: Tank): void {
    t.dead = true;
    this.tanks = this.tanks.filter((o) => o !== t);
  }

  /** A team has brought the other flag home. */
  captured(team: Team): void {
    if (this.score[team as 0 | 1] >= CAPTURES || this.sudden) this.finish(team, 'Flags captured');
  }

  private commandDown(t: Tank): void {
    // Credit goes to the team that did the most damage, not to the last shot.
    const team: Team = this.mode === Mode.Versus && t.dealt[1] > t.dealt[0] ? Team.B : Team.A;
    this.score[team === Team.B ? 1 : 0]++;
    this.destroyed++;
    this.emit({ k: 'command', site: t.site, team, score: [...this.score], left: COMMAND_TANKS - this.destroyed });
    if (this.mode === Mode.Versus) {
      if (this.score[0] >= VERSUS_TARGET || this.score[1] >= VERSUS_TARGET || this.sudden) this.finish(team, 'Command tanks destroyed');
    } else if (this.destroyed === COMMAND_TANKS) {
      this.finish(Team.A, 'All command tanks destroyed');
    }
  }

  /** Alone, one tank has to do, except on the hill. */
  private get oneLife(): boolean {
    return this.mode === Mode.Solo && this.goal !== Goal.Hill;
  }

  /** Fills all supply points. */
  restock(): void {
    for (const s of this.supplies) s.wait = 0;
  }

  private stepSupplies(): void {
    this.supplies.forEach((s, i) => {
      const spot = this.world.supplies[i]!;
      if (!s.ready) {
        s.wait -= DT;
        if (s.wait <= 0) {
          s.ready = true;
          this.emit({ k: 'supply', id: i, ready: true, by: -1 });
        }
        return;
      }
      for (const t of this.tanks) {
        if (!t.seat || Math.abs(t.body.x - spot.x) > 4.5 || Math.abs(t.body.z - spot.z) > 4.5) continue;
        const spec = SPECS[t.body.cls]!;
        if (spot.type === 0) {
          if (t.arms.ap > 20 && t.arms.he > 12 && t.arms.smoke > 1) continue;
          resupply(t.body.cls, t.arms);
        } else {
          if (t.hp > spec.hp * 0.92 && !t.body.parts) continue;
          t.hp = Math.min(spec.hp, t.hp + spec.hp * 0.45);
          t.body.parts = 0;
          t.burn = 0;
        }
        s.ready = false;
        s.wait = 45;
        this.emit({ k: 'supply', id: i, ready: false, by: t.id });
        break;
      }
    });
  }

  private judge(): void {
    if (this.over) return;
    const { exit } = this.world;
    if (exit && this.tanks.some((t) => t.seat?.human && t.team === Team.A && Math.hypot(t.body.x - exit.x, t.body.z - exit.z) < EXIT)) return this.finish(Team.A, 'You found the way out');
    if (this.limit === Infinity) return;
    if (this.mode === Mode.Coop) {
      if (this.time >= this.limit) this.finish(Team.Machines, 'Time ran out');
    } else if (this.sudden) {
      if (this.time < this.limit) return;
      // Nobody scored in the extra time, so the damage done to command tanks decides.
      const done = [0, 0];
      for (const s of this.seats) done[s.team]! += Math.round(s.command);
      const [a, b] = done as [number, number];
      this.finish(a > b ? Team.A : b > a ? Team.B : -1, a === b ? 'Nobody got ahead' : 'More damage to command tanks');
    } else if (this.time >= this.limit - overtimeOf(this.limit)) {
      const [a, b] = this.score;
      if (a !== b) this.finish(a > b ? Team.A : Team.B, this.goal === Goal.Flag ? 'Most flags when time ran out' : 'Most command tanks when time ran out');
      else this.sudden = true;
    }
  }

  finish(winner: Team | -1, reason: string): void {
    if (this.over) return;
    this.over = true;
    this.winner = winner;
    this.emit({ k: 'over', winner, reason, seats: this.seatInfo() });
  }

  seatInfo(): SeatInfo[] {
    return this.seats.map((s) => ({
      id: s.id, name: s.name, team: s.team, human: s.human, connected: s.connected, tank: s.tank?.id ?? -1,
      kills: s.kills, deaths: s.deaths, shots: s.shots, hits: s.hits, command: Math.round(s.command), air: s.air,
    }));
  }
}

/** True for team mates in single player, which drive a small tank. */
function small(t: Tank): boolean {
  return t.seat !== null && t.seat.cls === TankClass.Hound;
}

/** How hard a shot pushes the tank of the player. Bigger guns push more, and heavier tanks give way less. */
const RECOIL = 0.95;

export function recoilOf(cls: TankClass): number {
  return cls === TankClass.Hound ? 0.45 : cls === TankClass.Player || cls >= TankClass.Leopard ? Math.min(1.3, RECOIL * SPECS[cls]!.damageMul * (SPECS[TankClass.Player]!.mass / SPECS[cls]!.mass)) : 0.8;
}

export function wreckObstacle(w: WreckInfo): Obstacle {
  const s = SPECS[w.cls]!;
  return { x: w.x, y: w.y, z: w.z, yaw: w.yaw, hx: s.hx * 0.95, hz: s.hz * 0.95, wreck: w };
}
