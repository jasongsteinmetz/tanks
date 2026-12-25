// The browser's side of a match: predicts the player's own tank, smooths everyone
// else, and keeps its copy of the city in step. It draws nothing itself.

import type { Stage } from '../shared/goals.ts';
import { Act, type Arms, MEND_BELOW, newArms, stepArms } from '../shared/arms.ts';
import { DT, Mode, SPECS, type TankClass, Team, TICK_RATE } from '../shared/config.ts';
import type { GameEvent, SeatInfo, SmokeInfo, WreckInfo } from '../shared/events.ts';
import { type InputFrame, recoilOf, wreckObstacle } from '../shared/match.ts';
import { clamp, lerp, lerpAngle } from '../shared/math.ts';
import { type Contact, decodeState, encodeInput, type MatchStart, type Packed, roundAim, type StateMessage, type TankView } from '../shared/protocol.ts';
import { luckOf, scatter, spreadOf } from '../shared/aim.ts';
import { applyRecoil, type Body, gunRay, type GunRay, newBody, type Obstacle, stepTank, type Hulk } from '../shared/tank.ts';
import { follow, type Run } from '../shared/tram.ts';
import { World } from '../shared/world.ts';

interface Sample {
  tick: number;
  v: TankView;
}

export interface Remote {
  id: number;
  samples: Sample[];
  /** Smoothed state for this frame. */
  now: TankView;
  /** Last time it was part of an update. */
  heardAt: number;
}

export interface OwnTank {
  body: Body;
  arms: Arms;
  hp: number;
  protect: number;
  burning: boolean;
}

/** Things the player's own controls cause at once, without waiting for the server. */
export type LocalEvent = { k: 'fire'; ray: GunRay } | { k: 'mg' } | { k: 'smoke' } | { k: 'break'; id: number; dx: number; dz: number; speed: number } | { k: 'unbreak'; id: number };

const copyBody = (from: Body, to: Body): Body => Object.assign(to, from);

type Lie = Omit<Hulk, 'cls'>;

function lay(from: Lie, to: Lie): void {
  to.x = from.x;
  to.y = from.y;
  to.z = from.z;
  to.yaw = from.yaw;
  to.pitch = from.pitch;
  to.roll = from.roll;
}

export class NetGame {
  readonly world: World;
  readonly start: MatchStart;
  readonly mode: Mode;
  readonly team: Team;
  own: OwnTank | null = null;
  /** The player's tank last tick, for smooth drawing between ticks. */
  private previous: Body = newBody(0, 0, 0, 0, 0);
  readonly remotes = new Map<number, Remote>();
  wrecks: WreckInfo[];
  /** Where the match says each wreck lies. The player's own pushing is added on top. */
  private readonly lying = new Map<number, Hulk>();
  smokes: SmokeInfo[];
  supplies: boolean[];
  seats: SeatInfo[];
  score: [number, number];
  destroyed: number;
  sitesDown: number[];
  /** How far the goal of the match is, where it is not about command tanks. */
  stage: Stage;
  contacts: Contact[] = [];
  /** How each streetcar moves. */
  private readonly trams: Run[];
  /** Metres by which each streetcar is drawn away from its true place, so that news about it does not make it jump. */
  private readonly tramSlip: number[] = [];
  focus = -1;
  respawn = 0;
  sudden = false;
  /** Latest tick heard from the match. */
  latest: number;
  /** Round trip in milliseconds, and how unsteady updates are. */
  ping = 0;
  jitter = 0;
  lastMessageAt = performance.now();
  /** How far the last correction moved the tank, for the debug panel. */
  correction = 0;
  onEvents: (events: GameEvent[]) => void = () => {};
  onLocal: (e: LocalEvent) => void = () => {};

  private readonly known = new Map<number, Packed>();
  private pending: InputFrame[] = [];
  private seq = 0;
  /** Match time minus this machine's clock, in seconds. */
  private offset: number | null = null;
  private delay = 0.1;
  private readonly smoothing = { x: 0, y: 0, z: 0, yaw: 0, turret: 0 };
  private readonly guessed = new Map<number, number>();
  /** True once the match is over and nothing moves any more. */
  private ended = false;
  private readonly blockers: Obstacle[] = [];
  private readonly ray: GunRay = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };

  constructor(start: MatchStart) {
    this.start = start;
    this.mode = start.mode;
    this.team = start.team;
    this.world = new World(start.seed, start.map, start.sky);
    for (const id of start.broken) this.world.state[id] = 1;
    for (const [id, s] of start.buildings) this.world.buildingState[id] = s;
    this.wrecks = [...start.wrecks];
    for (const w of this.wrecks) this.lying.set(w.id, { ...w });
    this.smokes = [...start.smokes];
    this.supplies = [...start.supplies];
    this.seats = start.seats;
    this.score = start.score;
    this.destroyed = start.destroyed;
    this.sitesDown = [...start.sites];
    this.stage = start.stage;
    this.latest = start.tick;
    this.trams = [...start.trams];
    // Broken ones too: they lie where they were hit.
    this.trams.forEach((r, i) => this.world.moveTram(i, follow(r, start.tick).u));
  }

  get seat(): SeatInfo | undefined {
    return this.seats.find((s) => s.id === this.start.you);
  }

  // ---- receiving ----

  receiveState(data: ArrayBuffer): void {
    const s = decodeState(data, this.known);
    if (!s) return;
    const now = performance.now() / 1000;
    this.lastMessageAt = now * 1000;
    this.latest = s.tick;
    this.keepTime(s.tick * DT - now);
    this.focus = s.focus;
    this.respawn = s.respawn;
    this.sudden = s.sudden;
    if (s.contacts) this.contacts = s.contacts;
    this.reconcile(s);
    const seen = new Set<number>();
    for (const v of s.tanks) {
      seen.add(v.id);
      let r = this.remotes.get(v.id);
      if (!r) {
        r = { id: v.id, samples: [], now: { ...v }, heardAt: now };
        this.remotes.set(v.id, r);
      }
      r.heardAt = now;
      r.samples.push({ tick: s.tick, v });
      if (r.samples.length > 24) r.samples.shift();
    }
    for (const [id, r] of this.remotes) if (!seen.has(id) && now - r.heardAt > this.delay + 0.05) this.remotes.delete(id);
  }

  private keepTime(sample: number): void {
    if (this.offset === null || Math.abs(sample - this.offset) > 0.6) {
      this.offset = sample;
      return;
    }
    // Late messages make the sample smaller, so rise quickly and sink slowly.
    const late = this.offset - sample;
    this.jitter = lerp(this.jitter, Math.abs(late), 0.06);
    this.offset += (sample - this.offset) * (late < 0 ? 0.2 : 0.012);
    this.delay = lerp(this.delay, clamp(0.075 + this.jitter * 2.2, 0.08, 0.3), 0.02);
  }

  /** Match time now, in seconds, as best this browser can tell. */
  get time(): number {
    return this.offset === null ? this.latest * DT : performance.now() / 1000 + this.offset;
  }

  /** Point in time at which other tanks are drawn. */
  get viewTime(): number {
    return this.time - this.delay;
  }

  /** Call after a pause, during which this computer's clock ran on. */
  resumed(): void {
    this.offset = null;
    this.lastMessageAt = performance.now();
  }

  receiveEvents(events: GameEvent[]): void {
    for (const e of events) {
      switch (e.k) {
        case 'break':
          this.world.state[e.id] = 1;
          break;
        case 'building': {
          this.world.buildingState[e.id] = e.state;
          const b = this.world.buildings[e.id]!;
          if (e.state === 3) for (let i = b.first; i < b.first + b.count; i++) {
            this.world.state[i] = 1;
            // A wall that this browser only guessed to be broken is gone for good now.
            this.guessed.delete(i);
          }
          break;
        }
        case 'wreck':
          this.wrecks.push(e.wreck);
          this.lying.set(e.wreck.id, { ...e.wreck });
          break;
        case 'unwreck':
          this.wrecks = this.wrecks.filter((w) => w.id !== e.id);
          this.lying.delete(e.id);
          break;
        case 'pushed': {
          const at = this.lying.get(e.id);
          if (at) lay(e, at);
          break;
        }
        case 'tram': {
          const at = this.time / DT;
          const slip = follow(this.trams[e.n]!, at).u + (this.tramSlip[e.n] ?? 0) - follow(e.run, at).u;
          this.tramSlip[e.n] = Math.abs(slip) < 4 ? slip : 0;
          this.trams[e.n] = e.run;
          this.world.moveTram(e.n, follow(e.run, at).u);
          break;
        }
        case 'smoke':
          this.smokes.push(e.cloud);
          break;
        case 'supply':
          this.supplies[e.id] = e.ready;
          break;
        case 'seats':
          this.seats = e.seats;
          break;
        case 'stage':
          this.stage = e.stage;
          break;
        case 'flag':
          this.score = e.score;
          break;
        case 'command':
          this.score = e.score;
          this.destroyed++;
          this.sitesDown.push(e.site);
          break;
        case 'over':
          this.seats = e.seats;
          this.ended = true;
          break;
      }
    }
    // Walls that this browser already showed as broken must not break twice.
    const fresh = events.filter((e) => !(e.k === 'break' && this.guessed.delete(e.id)));
    if (fresh.length) this.onEvents(fresh);
    // The match stands still now, so what it has not confirmed never happened.
    if (this.ended) {
      this.pending.length = 0;
      for (const w of this.wrecks) lay(this.lying.get(w.id)!, w);
      for (const id of [...this.guessed.keys()]) this.unguess(id);
    }
  }

  /** Puts the streetcars where they are now. Broken ones stay where they were hit. */
  moveTrams(): void {
    this.trams.forEach((r, i) => {
      if (!this.world.state[this.world.trams[i]!.id]) this.world.moveTram(i, follow(r, this.time / DT).u);
    });
  }

  /** Way and speed of a streetcar for drawing. */
  tram(i: number, dt: number): { u: number; v: number } {
    this.tramSlip[i] = (this.tramSlip[i] ?? 0) * Math.exp(-dt * 5);
    const { u, v } = follow(this.trams[i]!, this.time / DT);
    return { u: u + this.tramSlip[i]!, v };
  }

  // ---- own tank ----

  private reconcile(s: StateMessage): void {
    for (const w of this.wrecks) lay(this.lying.get(w.id)!, w);
    if (!s.own) {
      this.own = null;
      this.pending.length = 0;
      return;
    }
    const fresh = !this.own;
    const before = this.own ? { x: this.own.body.x, y: this.own.body.y, z: this.own.body.z, yaw: this.own.body.yaw, turret: this.own.body.turret } : null;
    const own: OwnTank = this.own ?? { body: newBody(s.own.body.cls, 0, 0, 0, 0), arms: newArms(s.own.body.cls as TankClass), hp: 0, protect: 0, burning: false };
    this.own = own;
    copyBody(s.own.body, own.body);
    Object.assign(own.arms, s.own.arms);
    own.hp = s.own.hp;
    own.protect = s.own.protect;
    own.burning = s.own.burning;
    this.pending = this.pending.filter((f) => f.seq > s.ack);
    // Walls broken only in prediction must stand again while the moves are repeated.
    for (const id of this.guessed.keys()) this.world.state[id] = 0;
    for (const f of this.pending) this.simulate(f, false);
    for (const id of this.guessed.keys()) this.world.state[id] = 1;
    if (fresh || !before) {
      copyBody(own.body, this.previous);
      Object.assign(this.smoothing, { x: 0, y: 0, z: 0, yaw: 0, turret: 0 });
      return;
    }
    const dx = before.x - own.body.x;
    const dy = before.y - own.body.y;
    const dz = before.z - own.body.z;
    this.correction = Math.hypot(dx, dy, dz);
    const sm = this.smoothing;
    if (this.correction > 6) {
      Object.assign(sm, { x: 0, y: 0, z: 0, yaw: 0, turret: 0 });
      copyBody(own.body, this.previous);
      return;
    }
    // Keep drawing the old position and slide to the corrected one.
    const yaw = lerpAngle(0, before.yaw - own.body.yaw, 1);
    const turret = lerpAngle(0, before.turret - own.body.turret, 1);
    sm.x += dx;
    sm.y += dy;
    sm.z += dz;
    sm.yaw += yaw;
    sm.turret += turret;
    this.previous.x -= dx;
    this.previous.y -= dy;
    this.previous.z -= dz;
    this.previous.yaw -= yaw;
    this.previous.turret -= turret;
  }

  private obstacles(b: Body): Obstacle[] {
    const out = this.blockers;
    out.length = 0;
    const lead = this.time - this.viewTime;
    for (const r of this.remotes.values()) {
      const v = r.now;
      if (Math.abs(v.x - b.x) > 13 || Math.abs(v.z - b.z) > 13) continue;
      const spec = SPECS[v.cls]!;
      const vx = Math.sin(v.yaw) * v.v;
      const vz = Math.cos(v.yaw) * v.v;
      out.push({ x: v.x + vx * lead, y: v.y, z: v.z + vz * lead, yaw: v.yaw, hx: spec.hx, hz: spec.hz, cls: v.cls as TankClass, vx, vz });
    }
    for (const w of this.wrecks) if (Math.abs(w.x - b.x) < 13 && Math.abs(w.z - b.z) < 13) out.push(wreckObstacle(w));
    return out;
  }

  private simulate(f: InputFrame, live: boolean): void {
    const own = this.own!;
    const b = own.body;
    stepTank(this.world, b, f, this.obstacles(b), (s, speed) => {
      this.world.state[s.id] = 1;
      // Repeated moves can run into something new after a correction. That is a guess like any other.
      if (this.guessed.has(s.id)) return;
      this.guessed.set(s.id, performance.now());
      const sign = Math.sign(b.v || 1);
      this.onLocal({ k: 'break', id: s.id, dx: Math.sin(b.yaw) * sign, dz: Math.cos(b.yaw) * sign, speed });
    });
    const acts = stepArms(b.cls as TankClass, own.arms, b.parts, f.buttons, b.v, own.hp < SPECS[b.cls]!.hp * MEND_BELOW);
    if (acts & Act.Fire) {
      if (live) this.onLocal({ k: 'fire', ray: { ...scatter(gunRay(b, this.ray), spreadOf(b), luckOf(f.seq)) } });
      applyRecoil(b, recoilOf(b.cls));
    }
    if (live && acts & Act.Mg) this.onLocal({ k: 'mg' });
    if (live && acts & Act.Smoke) this.onLocal({ k: 'smoke' });
  }

  private unguess(id: number): void {
    this.guessed.delete(id);
    this.world.state[id] = 0;
    this.onLocal({ k: 'unbreak', id });
  }

  /** Runs one tick of the player's controls and returns the message to send. */
  tick(buttons: number, aimYaw: number, aimPitch: number): ArrayBuffer | null {
    const now = performance.now();
    this.moveTrams();
    for (const [id, at] of this.guessed) {
      // The match never confirmed it, so the wall still stands.
      if (now - at < 1500 + this.ping) continue;
      this.unguess(id);
    }
    const horizon = this.latest - 16 * TICK_RATE;
    while (this.smokes.length && this.smokes[0]!.born < horizon) this.smokes.shift();
    if (!this.own) return null;
    if (this.ended) {
      copyBody(this.own.body, this.previous);
      return null;
    }
    const f = roundAim({ seq: ++this.seq, seen: Math.max(0, Math.round(this.viewTime * TICK_RATE)), buttons, aimYaw, aimPitch });
    copyBody(this.own.body, this.previous);
    this.simulate(f, true);
    this.pending.push(f);
    if (this.pending.length > 120) this.pending.shift();
    const k = Math.exp(-DT * 9);
    const sm = this.smoothing;
    sm.x *= k;
    sm.y *= k;
    sm.z *= k;
    sm.yaw *= k;
    sm.turret *= k;
    return encodeInput(f);
  }

  /** The player's tank as it should be drawn, `alpha` of the way to the next tick. */
  drawOwn(alpha: number, out: Body): Body | null {
    if (!this.own) return null;
    const a = this.previous;
    const b = this.own.body;
    const s = this.smoothing;
    copyBody(b, out);
    out.x = lerp(a.x, b.x, alpha) + s.x;
    out.y = lerp(a.y, b.y, alpha) + s.y;
    out.z = lerp(a.z, b.z, alpha) + s.z;
    out.yaw = lerpAngle(a.yaw, b.yaw, alpha) + s.yaw;
    out.pitch = lerp(a.pitch, b.pitch, alpha);
    out.roll = lerp(a.roll, b.roll, alpha);
    out.turret = lerpAngle(a.turret, b.turret, alpha) + s.turret;
    out.gun = lerp(a.gun, b.gun, alpha);
    return out;
  }

  /** Moves the other tanks to where they should be drawn now. */
  updateRemotes(): void {
    const at = this.viewTime * TICK_RATE;
    for (const r of this.remotes.values()) {
      const list = r.samples;
      while (list.length > 2 && list[1]!.tick <= at) list.shift();
      const a = list[0]!;
      const b = list[1];
      const out = r.now;
      if (!b) {
        // Nothing newer has arrived. Coast briefly instead of freezing.
        const ahead = clamp((at - a.tick) * DT, 0, 0.25);
        Object.assign(out, a.v);
        out.x += Math.sin(a.v.yaw) * a.v.v * ahead;
        out.z += Math.cos(a.v.yaw) * a.v.v * ahead;
        continue;
      }
      const t = clamp((at - a.tick) / (b.tick - a.tick), 0, 1);
      Object.assign(out, t < 0.5 ? a.v : b.v);
      if (Math.hypot(b.v.x - a.v.x, b.v.z - a.v.z) > 12) continue;
      out.x = lerp(a.v.x, b.v.x, t);
      out.y = lerp(a.v.y, b.v.y, t);
      out.z = lerp(a.v.z, b.v.z, t);
      out.yaw = lerpAngle(a.v.yaw, b.v.yaw, t);
      out.pitch = lerp(a.v.pitch, b.v.pitch, t);
      out.roll = lerp(a.v.roll, b.v.roll, t);
      out.turret = lerpAngle(a.v.turret, b.v.turret, t);
      out.gun = lerp(a.v.gun, b.v.gun, t);
      out.v = lerp(a.v.v, b.v.v, t);
      out.hp = lerp(a.v.hp, b.v.hp, t);
      out.cloak = lerp(a.v.cloak, b.v.cloak, t);
    }
  }
}
