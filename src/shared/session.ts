// Runs a match and decides what each player is told about it. The server and the
// single-player worker both use this, so a browser cannot tell them apart.

import { callAir } from './airstrike.ts';
import { Btn, SNAPSHOT_EVERY, SPECS, TankClass, Team, TICK_RATE } from './config.ts';
import { type GameEvent, SAY_LINES } from './events.ts';
import { Goal } from './goals.ts';
import { type InputFrame, Match, type MatchOptions, type Seat, type Tank } from './match.ts';
import { clamp } from './math.ts';
import { type Contact, encodeState, Flag, type MatchStart, type Packed, packTank, type ServerMessage, type TankView } from './protocol.ts';
import { VISION } from './sky.ts';

export type Send = (data: string | ArrayBuffer) => void;

/** Longest distance at which a tank is drawn. */
const VIEW_RANGE = 270;
/** On open maps tanks fight from farther away, and so they are shown from farther away. */
const viewRange = (m: Match): number => Math.max(VIEW_RANGE, m.world.plan.fight[1] * 1.15);
/** Seconds that a tank stays known after it was last seen or heard. */
const LINGER = 1.1;
const CONTACT_SECONDS = 5;

interface Viewer {
  seat: Seat;
  send: Send;
  /** True while the connection cannot take more data. */
  busy: () => boolean;
  known: Map<number, Packed>;
  /** Tick until which each tank stays visible to this player. */
  until: Map<number, number>;
  nextSay: number;
}

interface Noted extends Contact {
  at: number;
}

export class Session {
  readonly match: Match;
  private readonly viewers = new Map<number, Viewer>();
  /** What each team has noticed lately, by tank. */
  private readonly noted: [Map<number, Noted>, Map<number, Noted>] = [new Map(), new Map()];
  private readonly sitesDown: number[] = [];
  /** Bytes sent since the start, for measurements. */
  sent = 0;

  constructor(opt: MatchOptions) {
    this.match = new Match(opt);
    // Without command tanks there is nothing at their places.
    if (this.match.goal !== Goal.Command) this.sitesDown.push(...this.match.world.commandSites.keys());
  }

  /** Connects a player to a seat and sends them the current state of the city. */
  watch(seat: Seat, send: Send, busy: () => boolean = () => false): void {
    this.viewers.set(seat.id, { seat, send, busy, known: new Map(), until: new Map(), nextSay: 0 });
    this.post(this.viewers.get(seat.id)!, this.startMessage(seat));
  }

  unwatch(seat: Seat): void {
    this.viewers.delete(seat.id);
  }

  input(seat: Seat, f: InputFrame): void {
    this.match.pushInput(seat, f);
  }

  say(seat: Seat, line: number): void {
    if (Number.isInteger(line) && line >= 0 && line < SAY_LINES.length) this.toTeam(seat, { k: 'say', seat: seat.id, line });
  }

  mark(seat: Seat, x: number, z: number): void {
    if (Number.isFinite(x) && Number.isFinite(z)) this.toTeam(seat, { k: 'ping', seat: seat.id, x: clamp(x, -this.match.world.half, this.match.world.half), z: clamp(z, -this.match.world.half, this.match.world.half) });
  }

  /** Calls air support for a player. */
  air(seat: Seat, x: number, z: number): void {
    if (this.viewers.has(seat.id)) callAir(this.match, seat, x, z);
  }

  private toTeam(seat: Seat, e: GameEvent): void {
    const from = this.viewers.get(seat.id);
    if (!from || this.match.tick < from.nextSay) return;
    from.nextSay = this.match.tick + TICK_RATE * 0.8;
    for (const v of this.viewers.values()) if (v.seat.team === seat.team) this.post(v, { t: 'ev', tick: this.match.tick, e: [e] });
  }

  private post(v: Viewer, msg: ServerMessage): void {
    const text = JSON.stringify(msg);
    this.sent += text.length;
    v.send(text);
  }

  private startMessage(seat: Seat): MatchStart {
    const m = this.match;
    const broken: number[] = [];
    m.world.state.forEach((s, i) => s && broken.push(i));
    const buildings: [number, number][] = [];
    m.world.buildingState.forEach((s, i) => s && buildings.push([i, s]));
    return {
      t: 'start', seed: m.seed, map: m.world.map, sky: m.world.sky, mode: m.mode, tick: m.tick, limit: Number.isFinite(m.limit) ? m.limit : 0, you: seat.id, team: seat.team, broken, buildings,
      wrecks: m.wrecks, smokes: m.smokes, supplies: m.supplies.map((s) => s.ready), seats: m.seatInfo(), score: m.score, destroyed: m.destroyed, sites: this.sitesDown, trams: m.motormen?.runs ?? [],
      goal: m.goal, stage: m.goals.stage,
    };
  }

  step(): void {
    const m = this.match;
    m.step();
    // In step with the tanks, so that a browser can repeat its own moves from the same moment.
    if (m.tick % SNAPSHOT_EVERY === 0 || m.over) m.reportPushed();
    for (const e of m.events) if (e.k === 'command') this.sitesDown.push(e.site);
    if (m.tick % 5 === 0) this.look();
    if (m.events.length) {
      for (const v of this.viewers.values()) {
        const e = m.events.filter((x) => this.concerns(v, x));
        if (e.length) this.post(v, { t: 'ev', tick: m.tick, e });
      }
      m.events.length = 0;
    }
    if (m.tick % SNAPSHOT_EVERY === 0 || m.over) for (const v of this.viewers.values()) this.update(v);
  }

  /** The tank whose surroundings a player sees. */
  private focus(v: Viewer): Tank | null {
    if (v.seat.tank) return v.seat.tank;
    for (const s of this.match.seats) if (s.team === v.seat.team && s.tank) return s.tank;
    return null;
  }

  private look(): void {
    const m = this.match;
    const linger = Math.round(LINGER * TICK_RATE);
    const far = Math.min(m.world.plan.fight[1], VISION[m.world.sky.weather]!);
    const range = viewRange(m);
    for (const v of this.viewers.values()) {
      const me = this.focus(v);
      if (!me) continue;
      const a = me.body;
      for (const t of m.tanks) {
        if (t.team === v.seat.team) continue;
        const b = t.body;
        const d = Math.hypot(b.x - a.x, b.z - a.z);
        if (d > range) continue;
        const near = d < 26;
        const heard = t.noise * 0.8 > d;
        // The camera sits above the tank, and the target may step out before the next look.
        const spec = SPECS[b.cls]!;
        const ahead = 0.35 * b.v;
        const top = b.y + spec.turretTop;
        const seen = near
          || m.world.clear(a.x, a.y + 4.6, a.z, b.x, top, b.z)
          || m.world.clear(a.x, a.y + 2.6, a.z, b.x + Math.sin(b.yaw) * (spec.hz + ahead), top, b.z + Math.cos(b.yaw) * (spec.hz + ahead))
          || m.world.clear(a.x, a.y + 4.6, a.z, b.x - Math.sin(b.yaw) * spec.hz, top, b.z - Math.cos(b.yaw) * spec.hz);
        if (!seen && !heard) continue;
        v.until.set(t.id, m.tick + linger);
        // Hidden machines may be drawn, but they are not pointed out on the map.
        const obvious = (seen && !t.dormant && t.cloak < 0.5 && !m.smoked(a.x, a.z, b.x, b.z) && d < far) || (heard && !t.dormant);
        if (!obvious) continue;
        const clear = seen && d < far;
        const blur = clear ? 0 : d * 0.1;
        const old = this.noted[v.seat.team as 0 | 1].get(t.id);
        if (old && old.seen && !clear && m.tick - old.at < TICK_RATE) continue;
        this.noted[v.seat.team as 0 | 1].set(t.id, {
          x: Math.round(b.x + ((t.id * 37) % 11 - 5) * 0.2 * blur), z: Math.round(b.z + ((t.id * 53) % 11 - 5) * 0.2 * blur), team: t.team, cls: clear ? b.cls : 0, seen: clear, at: m.tick,
        });
      }
    }
    for (const list of this.noted) for (const [id, n] of list) if (m.tick - n.at > CONTACT_SECONDS * TICK_RATE || !m.tankById(id)) list.delete(id);
  }

  /** Whether a player is allowed, and near enough, to learn about an event. */
  private concerns(v: Viewer, e: GameEvent): boolean {
    const me = this.focus(v)?.body;
    const within = (x: number, z: number, r: number): boolean => !!me && Math.hypot(me.x - x, me.z - z) < r;
    switch (e.k) {
      case 'shell':
      case 'end':
        return e.owner === v.seat.tank?.id || within(e.x, e.z, viewRange(this.match) + 60);
      case 'round':
        return within(e.x, e.z, viewRange(this.match) + 150);
      case 'hit':
        return e.by === v.seat.tank?.id || e.target === v.seat.tank?.id || within(e.x, e.z, 200);
      case 'wake':
        return within(e.x, e.z, 140);
      case 'repaired':
        return v.until.has(e.id) || e.id === v.seat.tank?.id;
      default:
        return true;
    }
  }

  private update(v: Viewer): void {
    // A slow connection gets fewer updates instead of older ones.
    if (v.busy() && !this.match.over) return;
    const m = this.match;
    const focus = this.focus(v);
    const own = v.seat.tank;
    const tanks: { id: number; packed: Packed }[] = [];
    for (const t of m.tanks) {
      if (t === own) continue;
      if (t.team !== v.seat.team && (v.until.get(t.id) ?? -1) < m.tick) continue;
      tanks.push({ id: t.id, packed: packTank(viewOf(t)) });
    }
    for (const [id, tick] of v.until) if (tick < m.tick - 200) v.until.delete(id);
    const data = encodeState({
      tick: m.tick, ack: v.seat.lastSeq, focus: focus?.id ?? -1, respawn: own ? 0 : v.seat.respawn, sudden: m.sudden,
      own: own ? { body: own.body, arms: own.arms, hp: own.hp, protect: own.protect, burning: own.burn > 0 } : null,
      tanks, contacts: m.tick % 10 === 0 ? [...this.noted[v.seat.team as 0 | 1].values()].slice(0, 60) : null,
    }, v.known);
    this.sent += data.byteLength;
    v.send(data);
  }
}

function viewOf(t: Tank): TankView {
  const b = t.body;
  let flags = 0;
  if (t.lights) flags |= Flag.Lights;
  if (t.mgOn) flags |= Flag.Mg;
  if (t.idle > 3.5) flags |= Flag.Quiet;
  if (t.dormant) flags |= Flag.Dormant;
  if (t.protect > 0) flags |= Flag.Protected;
  if (t.input.buttons & Btn.Surge && !b.hot) flags |= Flag.Surging;
  return {
    id: t.id, cls: b.cls, team: t.team, x: b.x, y: b.y, z: b.z, yaw: b.yaw, pitch: b.pitch, roll: b.roll, turret: b.turret, gun: b.gun, v: b.v,
    hp: t.hp / SPECS[b.cls]!.hp, flags, parts: b.parts, cloak: t.cloak,
  };
}

const NAMES = ['Anvil', 'Badger', 'Cinder', 'Dozer', 'Ember', 'Flint', 'Grizzly', 'Hammer'];
/** Most team mates in single player. */
export const MAX_MATES = 3;

/** Adds computer-controlled team mates to a single-player match. */
export function addMates(m: Match, count: number): void {
  const lead = m.lead!.tank!.body;
  for (let i = 0; i < Math.min(count, MAX_MATES); i++) {
    const { tank } = m.addSeat(i + 2, `${NAMES[i]!} (AI)`, Team.A, false, TankClass.Hound);
    // They start beside or behind the player, never on the road ahead.
    for (const [turn, far] of [[2.4, 15], [-2.4, 15], [Math.PI, 17], [1.6, 13], [-1.6, 13], [Math.PI, 30], [2.4, 28], [-2.4, 28]] as const) {
      const x = lead.x + Math.sin(lead.yaw + turn) * far;
      const z = lead.z + Math.cos(lead.yaw + turn) * far;
      const p = m.nav.snap(x, z);
      if (Math.hypot(p.x - x, p.z - z) > 4 || m.tanks.some((o) => o !== tank && Math.hypot(o.body.x - p.x, o.body.z - p.z) < 9)) continue;
      Object.assign(tank!.body, { x: p.x, z: p.z, y: m.world.terrain(p.x, p.z), yaw: lead.yaw });
      break;
    }
  }
}

/** Fills the empty places in a versus match with computer-controlled tanks. */
export function fillTeams(m: Match, perTeam: number, nextId: () => number): void {
  let n = 0;
  for (const team of [Team.A, Team.B]) {
    while (m.seats.filter((s) => s.team === team).length < perTeam) m.addSeat(nextId(), `${NAMES[n++ % NAMES.length]!} (AI)`, team, false);
  }
}
