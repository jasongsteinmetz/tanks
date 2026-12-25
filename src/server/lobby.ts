// Lobbies, players and running matches. Everything lives in memory.

import { Goal } from '../shared/goals.ts';
import { randomBytes, randomInt } from 'node:crypto';
import type { WebSocket } from 'ws';
import { DT, type MapId, MAX_COOP, MAX_PLAYERS, Mode, RECONNECT_SECONDS, TankClass, tankOf, Team, teamSize } from '../shared/config.ts';
import { mapOf, MAPS } from '../shared/maps.ts';
import type { Seat } from '../shared/match.ts';
import { type ClientMessage, decodeInput, PROTOCOL, type ServerMessage } from '../shared/protocol.ts';
import { fillTeams, Session } from '../shared/session.ts';
import { sameSky, type Sky, skyOf } from '../shared/sky.ts';
import { Bucket } from './limits.ts';
import { cleanName } from './names.ts';

const LOBBY_GRACE_MS = 12_000;
const MAX_ROOMS = 8;
const BUSY_BYTES = 48 * 1024;
const DEAD_BYTES = 2 * 1024 * 1024;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

interface Client {
  id: number;
  token: string;
  name: string;
  sock: WebSocket | null;
  goneAt: number;
  room: Room | null;
  team: Team;
  /** What this player drives in the next match. */
  tank: TankClass;
  ready: boolean;
  seat: Seat | null;
  frames: Bucket;
  talk: Bucket;
  creates: Bucket;
}

interface Room {
  code: string;
  mode: Mode;
  /** Versus is about command tanks or about flags. */
  goal: Goal;
  private: boolean;
  host: Client;
  members: Client[];
  /** Map of the next match and its seed. Browsers build it while everybody gets ready. */
  map: MapId;
  sky: Sky;
  seed: number;
  session: Session | null;
}

export interface HubOptions {
  /** Shortens matches in tests. */
  matchSeconds?: number;
  /** Fixes the seed of the map in tests. */
  seed?: number;
  log?: (text: string) => void;
}

const goalOf = (mode: Mode, goal: unknown): Goal => (mode === Mode.Versus && goal === Goal.Flag ? Goal.Flag : Goal.Command);
const capacity = (mode: Mode): number => (mode === Mode.Versus ? MAX_PLAYERS : MAX_COOP);

export class Hub {
  private readonly clients = new Map<string, Client>();
  private readonly rooms = new Map<string, Room>();
  private readonly opt: HubOptions;
  private nextId = 1;
  private due = performance.now();
  private timer: NodeJS.Timeout | null = null;
  private sweepAt = 0;
  /** Recent tick costs in milliseconds, for the health page. */
  private readonly costs = new Float32Array(400);
  private costAt = 0;
  private late = 0;

  constructor(opt: HubOptions = {}) {
    this.opt = opt;
  }

  start(): void {
    // Make the land of every map now, so that no first match has to wait for it.
    for (const m of MAPS) m.height(0, 0);
    this.due = performance.now();
    this.schedule();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    for (const c of this.clients.values()) c.sock?.close(1001, 'Server stopping');
  }

  stats(): { players: number; lobbies: number; matches: number; tickMs: number; worstMs: number; late: number; sent: number } {
    let sum = 0;
    let worst = 0;
    for (const c of this.costs) {
      sum += c;
      worst = Math.max(worst, c);
    }
    const running = [...this.rooms.values()].filter((r) => r.session);
    return {
      players: [...this.clients.values()].filter((c) => c.sock).length, lobbies: this.rooms.size, matches: running.length,
      tickMs: +(sum / this.costs.length).toFixed(3), worstMs: +worst.toFixed(2), late: this.late, sent: running.reduce((n, r) => n + r.session!.sent, 0),
    };
  }

  private schedule(): void {
    this.timer = setTimeout(() => this.loop(), Math.max(0, this.due - performance.now()));
  }

  private loop(): void {
    let steps = 0;
    while (performance.now() >= this.due && steps < 6) {
      const t0 = performance.now();
      for (const room of this.rooms.values()) if (room.session) this.stepRoom(room);
      this.costs[this.costAt++ % this.costs.length] = performance.now() - t0;
      this.due += DT * 1000;
      steps++;
    }
    if (performance.now() - this.due > 250) {
      // The machine paused. Carry on from now instead of racing to catch up.
      this.late++;
      this.due = performance.now();
    }
    if (performance.now() > this.sweepAt) {
      this.sweepAt = performance.now() + 1000;
      this.sweep();
    }
    this.schedule();
  }

  private stepRoom(room: Room): void {
    try {
      room.session!.step();
    } catch (err) {
      this.opt.log?.(`match ${room.code} failed: ${err instanceof Error ? err.stack : String(err)}`);
      this.endMatch(room);
      for (const c of room.members) this.tell(c, { t: 'error', text: 'The match stopped because of a server error.' });
      return;
    }
    if (room.session!.match.over) this.endMatch(room);
  }

  private newSeed(): number {
    return this.opt.seed ?? randomInt(1, 2 ** 31);
  }

  private endMatch(room: Room): void {
    room.session = null;
    room.seed = this.newSeed();
    for (const c of room.members) {
      c.seat = null;
      c.ready = false;
    }
    this.announce(room);
  }

  /** Forgets players and lobbies whose time to return has passed. */
  private sweep(): void {
    const now = performance.now();
    for (const c of [...this.clients.values()]) {
      if (c.sock) continue;
      const grace = c.room?.session ? RECONNECT_SECONDS * 1000 : LOBBY_GRACE_MS;
      if (now - c.goneAt < grace) continue;
      if (c.room) this.leave(c, false);
      this.clients.delete(c.token);
    }
  }

  // ---- connections ----

  connect(sock: WebSocket): void {
    let me: Client | null = null;
    const strangers = new Bucket(4, 8);
    const hello = setTimeout(() => !me && sock.close(4000, 'No greeting'), 10_000);

    sock.on('message', (data, binary) => {
      if (binary) {
        if (!me || !me.frames.take()) return;
        const buf = data as Buffer;
        const f = decodeInput(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
        if (f && me.seat && me.room?.session) me.room.session.input(me.seat, f);
        return;
      }
      if (!(me ? me.talk : strangers).take()) return;
      let msg: ClientMessage;
      try {
        msg = JSON.parse(String(data)) as ClientMessage;
      } catch {
        return;
      }
      if (typeof msg !== 'object' || msg === null) return;
      if (msg.t === 'hello') {
        if (me) return;
        if (msg.v !== PROTOCOL) {
          sock.send(JSON.stringify({ t: 'error', text: 'The game was updated. Reload the page.' } satisfies ServerMessage));
          return sock.close(4001, 'Old version');
        }
        me = this.greet(sock, msg.name, msg.token);
        clearTimeout(hello);
      } else if (me) {
        this.handle(me, msg);
      }
    });
    sock.on('close', () => {
      clearTimeout(hello);
      if (me && me.sock === sock) this.lost(me);
    });
    sock.on('error', () => sock.terminate());
  }

  private greet(sock: WebSocket, name: unknown, token: unknown): Client {
    const known = typeof token === 'string' ? this.clients.get(token) : undefined;
    if (known) {
      const old = known.sock;
      known.sock = sock;
      old?.close(4002, 'Opened elsewhere');
      this.tell(known, { t: 'welcome', id: known.id, token: known.token, name: known.name });
      if (known.room) {
        const { session } = known.room;
        if (session && known.seat?.human) {
          session.match.returnSeat(known.seat);
          this.watch(known, session);
        }
        this.announce(known.room);
      }
      return known;
    }
    const c: Client = {
      id: this.nextId++, token: randomBytes(16).toString('hex'), name: cleanName(name), sock, goneAt: 0, room: null, team: Team.A, tank: TankClass.Player, ready: false, seat: null,
      frames: new Bucket(90, 180), talk: new Bucket(8, 24), creates: new Bucket(0.2, 3),
    };
    this.clients.set(c.token, c);
    this.tell(c, { t: 'welcome', id: c.id, token: c.token, name: c.name });
    this.sendList(c);
    return c;
  }

  private lost(c: Client): void {
    c.sock = null;
    c.goneAt = performance.now();
    if (c.seat && c.room?.session) {
      c.room.session.unwatch(c.seat);
      c.room.session.match.dropSeat(c.seat);
    }
    if (c.room) this.announce(c.room);
  }

  private watch(c: Client, session: Session): void {
    session.watch(
      c.seat!,
      (data) => {
        const sock = c.sock;
        if (!sock || sock.readyState !== sock.OPEN) return;
        if (sock.bufferedAmount > DEAD_BYTES) return sock.terminate();
        sock.send(data);
      },
      () => (c.sock?.bufferedAmount ?? 0) > BUSY_BYTES,
    );
  }

  private tell(c: Client, msg: ServerMessage): void {
    if (c.sock && c.sock.readyState === c.sock.OPEN) c.sock.send(JSON.stringify(msg));
  }

  // ---- lobbies ----

  private handle(c: Client, msg: ClientMessage): void {
    const room = c.room;
    switch (msg.t) {
      case 'lag':
        return this.tell(c, { t: 'lag', n: Number(msg.n) || 0 });
      case 'list':
        return this.sendList(c);
      case 'create': {
        if (room) return;
        if (!c.creates.take() || this.rooms.size >= MAX_ROOMS) return this.tell(c, { t: 'error', text: 'Too many lobbies right now. Try again in a moment.' });
        const mode = msg.mode === Mode.Versus ? Mode.Versus : Mode.Coop;
        const made: Room = { code: this.newCode(), mode, goal: goalOf(mode, msg.goal), map: mapOf(msg.map), sky: skyOf(MAPS[mapOf(msg.map)]!, msg.sky), private: msg.private !== false, host: c, members: [], seed: this.newSeed(), session: null };
        this.rooms.set(made.code, made);
        c.tank = tankOf(msg.tank);
        return this.enter(c, made);
      }
      case 'join': {
        if (room) return;
        const found = this.rooms.get(String(msg.code).toUpperCase().trim());
        if (!found) return this.tell(c, { t: 'error', text: 'That lobby does not exist any more.' });
        if (found.members.length >= capacity(found.mode)) return this.tell(c, { t: 'error', text: 'That lobby is full.' });
        c.tank = tankOf(msg.tank);
        return this.enter(c, found);
      }
      case 'leave':
        if (room) this.leave(c, true);
        return;
      case 'team': {
        if (!room || room.session || room.mode !== Mode.Versus) return;
        const team = msg.team === Team.B ? Team.B : Team.A;
        if (team !== c.team && room.members.filter((m) => m.team === team).length < MAX_PLAYERS / 2) c.team = team;
        return this.announce(room);
      }
      case 'tank':
        if (!room || room.session) return;
        c.tank = tankOf(msg.tank);
        return this.announce(room);
      case 'ready':
        if (!room || room.session) return;
        c.ready = msg.on === true;
        return this.announce(room);
      case 'mode': {
        if (!room || room.session || room.host !== c) return;
        const mode = msg.mode === Mode.Versus ? Mode.Versus : Mode.Coop;
        if (room.members.length > capacity(mode)) return this.tell(c, { t: 'error', text: 'There are too many players for co-op.' });
        room.mode = mode;
        room.goal = goalOf(mode, msg.goal);
        room.members.forEach((m, i) => {
          m.team = mode === Mode.Versus && i % 2 ? Team.B : Team.A;
          m.ready = false;
        });
        return this.announce(room);
      }
      case 'map': {
        if (!room || room.session || room.host !== c) return;
        if (!MAPS.some((m) => m.id === msg.map)) return;
        const map = mapOf(msg.map);
        const sky = skyOf(MAPS[map]!, msg.sky);
        if (map === room.map && sameSky(sky, room.sky)) return;
        room.map = map;
        room.sky = sky;
        for (const m of room.members) m.ready = false;
        return this.announce(room);
      }
      case 'start':
        if (!room || room.session || room.host !== c) return;
        if (room.members.some((m) => m !== c && m.sock && !m.ready)) return this.tell(c, { t: 'error', text: 'Everyone has to be ready first.' });
        return this.begin(room);
      case 'say':
        if (room?.session && c.seat) room.session.say(c.seat, Number(msg.line));
        return;
      case 'mark':
        if (room?.session && c.seat) room.session.mark(c.seat, Number(msg.x), Number(msg.z));
        return;
      case 'air':
        if (room?.session && c.seat) room.session.air(c.seat, Number(msg.x), Number(msg.z));
        return;
    }
  }

  private newCode(): string {
    for (;;) {
      const code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
      if (!this.rooms.has(code)) return code;
    }
  }

  private enter(c: Client, room: Room): void {
    c.room = room;
    c.ready = false;
    c.team = Team.A;
    if (room.mode === Mode.Versus) {
      const count = (team: Team): number => room.members.filter((m) => m.team === team).length;
      c.team = count(Team.B) < count(Team.A) ? Team.B : Team.A;
    }
    room.members.push(c);
    if (room.session) this.seatIn(c, room.session);
    this.announce(room);
  }

  /** Puts a player into the running match, in place of a computer driver if there is one. */
  private seatIn(c: Client, session: Session): void {
    const m = session.match;
    const spare = m.seats.find((s) => !s.human && s.team === c.team);
    if (spare) m.takeSeat(spare, c.name, c.tank);
    c.seat = spare ?? m.addSeat(c.id, c.name, c.team, true, c.tank);
    this.watch(c, session);
  }

  private begin(room: Room): void {
    const session = new Session({ seed: room.seed, map: room.map, sky: room.sky, mode: room.mode, goal: room.goal, seconds: this.opt.matchSeconds });
    room.session = session;
    // Everybody needs a seat before the first update, so that all of them see the same teams.
    for (const c of room.members) c.seat = session.match.addSeat(c.id, c.name, c.team, true, c.tank);
    if (room.mode === Mode.Versus) fillTeams(session.match, teamSize(session.match.world.half), () => this.nextId++);
    for (const c of room.members) {
      if (c.sock) this.watch(c, session);
      else session.match.dropSeat(c.seat!);
    }
    this.announce(room);
  }

  private leave(c: Client, tell: boolean): void {
    const room = c.room;
    if (!room) return;
    if (c.seat && room.session) {
      const m = room.session.match;
      room.session.unwatch(c.seat);
      if (room.mode === Mode.Versus) {
        // A computer keeps the place filled.
        m.dropSeat(c.seat);
        c.seat.human = false;
        c.seat.name = `${c.name.slice(0, 9)} (AI)`;
      } else {
        m.removeSeat(c.seat);
      }
    }
    c.seat = null;
    c.room = null;
    c.ready = false;
    room.members = room.members.filter((m) => m !== c);
    if (tell) this.tell(c, { t: 'left', reason: '' });
    if (!room.members.length) {
      this.rooms.delete(room.code);
    } else {
      if (room.host === c) room.host = room.members.find((m) => m.sock) ?? room.members[0]!;
      this.announce(room);
    }
    this.listAll();
  }

  private announce(room: Room): void {
    const members = room.members.map((m) => ({ id: m.id, name: m.name, team: m.team, ready: m.ready, tank: m.tank, connected: m.sock !== null }));
    for (const c of room.members) {
      this.tell(c, { t: 'lobby', code: room.code, private: room.private, seed: room.seed, map: room.map, sky: room.sky, mode: room.mode, goal: room.goal, host: room.host.id, you: c.id, playing: room.session !== null, members });
    }
    this.listAll();
  }

  private list(): ServerMessage {
    const open = [...this.rooms.values()].filter((r) => !r.private);
    return { t: 'lobbies', list: open.map((r) => ({ code: r.code, mode: r.mode, goal: r.goal, map: r.map, players: r.members.length, max: capacity(r.mode), playing: r.session !== null })) };
  }

  private sendList(c: Client): void {
    this.tell(c, this.list());
  }

  private listAll(): void {
    const list = this.list();
    for (const c of this.clients.values()) if (!c.room) this.tell(c, list);
  }
}
