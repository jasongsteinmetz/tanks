import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { Pipe } from '../src/client/link.ts';
import { NetGame } from '../src/client/netgame.ts';
import { Btn, DT, MapId, Mode, TankClass, Team, TICK_RATE } from '../src/shared/config.ts';
import type { GameEvent } from '../src/shared/events.ts';
import { Goal } from '../src/shared/goals.ts';
import { MAPS } from '../src/shared/maps.ts';
import { type ClientMessage, decodeInput, decodeState, encodeInput, encodeState, type Packed, packTank, PROTOCOL, roundAim, type ServerMessage, type TankView } from '../src/shared/protocol.ts';
import { Time, Weather } from '../src/shared/sky.ts';
import { cleanName } from '../src/server/names.ts';
import { serve } from '../src/server/main.ts';

/** A player without a screen. Its messages can be delayed in both directions. */
class Player {
  sock!: WebSocket;
  game: NetGame | null = null;
  lobby: Extract<ServerMessage, { t: 'lobby' }> | null = null;
  lobbies: Extract<ServerMessage, { t: 'lobbies' }>['list'] = [];
  token = '';
  errors: string[] = [];
  events: GameEvent[] = [];
  over: Extract<GameEvent, { k: 'over' }> | null = null;
  worst = 0;
  notes: string[] = [];
  bytes = 0;
  drive: (p: Player) => { buttons: number; yaw: number; pitch: number } = () => ({ buttons: 0, yaw: 0, pitch: 0 });
  private timer: NodeJS.Timeout | null = null;
  private readonly pipes: Pipe[];
  private due = 0;
  readonly name: string;
  private readonly port: number;

  constructor(name: string, port: number, delay = 0) {
    this.name = name;
    this.port = port;
    const how = { delay, jitter: delay ? 15 : 0, loss: delay ? 0.02 : 0 };
    this.pipes = [new Pipe(how), new Pipe(how)];
  }

  private pass(way: 0 | 1, run: () => void): void {
    this.pipes[way]!.pass(run);
  }

  async connect(): Promise<this> {
    this.sock = new WebSocket(`ws://127.0.0.1:${this.port}/ws`);
    this.sock.binaryType = 'arraybuffer';
    this.sock.on('message', (data, binary) => this.pass(0, () => this.receive(binary ? (data as ArrayBuffer) : String(data))));
    await new Promise((done, fail) => this.sock.once('open', done).once('error', fail));
    this.send({ t: 'hello', v: PROTOCOL, name: this.name, token: this.token || undefined });
    await until(() => this.token !== '', 'a welcome');
    return this;
  }

  send(msg: ClientMessage | ArrayBuffer): void {
    this.pass(1, () => this.sock.readyState === WebSocket.OPEN && this.sock.send(msg instanceof ArrayBuffer ? msg : JSON.stringify(msg)));
  }

  private receive(data: string | ArrayBuffer): void {
    if (typeof data !== 'string') {
      this.bytes += data.byteLength;
      if (!this.game) return;
      const had = this.game.own ? { ...this.game.own.body } : null;
      this.game.receiveState(data);
      if (!had || !this.game.own) return;
      const c = this.game.correction;
      if (c > 0.3) {
        const b = this.game.own.body;
        const near = [...this.game.remotes.values()].map((r) => Math.hypot(r.now.x - b.x, r.now.z - b.z)).sort((p, q) => p - q)[0];
        this.notes.push(`moved ${c.toFixed(2)} at ${b.x.toFixed(1)},${b.z.toFixed(1)} v ${had.v.toFixed(2)}>${b.v.toFixed(2)} press ${had.press.toFixed(2)}>${b.press.toFixed(2)} parts ${had.parts}>${b.parts} nearest tank ${near?.toFixed(1)}`);
      }
      this.worst = Math.max(this.worst, c);
      return;
    }
    this.bytes += data.length;
    const msg = JSON.parse(data) as ServerMessage;
    if (msg.t === 'welcome') this.token = msg.token;
    else if (msg.t === 'lobby') this.lobby = msg;
    else if (msg.t === 'lobbies') this.lobbies = msg.list;
    else if (msg.t === 'left') this.lobby = null;
    else if (msg.t === 'error') this.errors.push(msg.text);
    else if (msg.t === 'start') {
      this.game = new NetGame(msg);
      this.over = null;
      this.due = performance.now();
      if (!this.timer) this.timer = setInterval(() => this.catchUp(), 5);
    } else if (msg.t === 'ev') {
      this.events.push(...msg.e);
      this.over = msg.e.find((e) => e.k === 'over') ?? this.over;
      this.game?.receiveEvents(msg.e);
    }
  }

  /** Timers run late on some systems, so count time instead of calls. */
  private catchUp(): void {
    for (; this.due <= performance.now(); this.due += DT * 1000) this.tick();
  }

  private tick(): void {
    if (!this.game || this.over) return;
    this.game.updateRemotes();
    const c = this.drive(this);
    const f = this.game.tick(c.buttons, c.yaw, c.pitch);
    if (f) this.send(f);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.sock.terminate();
  }
}

async function until(ok: () => boolean, what: string, ms = 4000): Promise<void> {
  const end = performance.now() + ms;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(10);
  }
}

const logs: string[] = [];
const servers: Awaited<ReturnType<typeof serve>>[] = [];
const players: Player[] = [];

/** Each test gets its own server, so that they can run at the same time. */
async function host(opt: Partial<Parameters<typeof serve>[0]> = {}): Promise<{ port: number; join: (name: string, delay?: number) => Promise<Player> }> {
  const s = await serve({ port: 0, host: '127.0.0.1', seed: 5, log: (t) => logs.push(t), ...opt });
  servers.push(s);
  return {
    port: s.port,
    join: async (name, delay = 0) => {
      const p = await new Player(name, s.port, delay).connect();
      players.push(p);
      return p;
    },
  };
}

after(async () => {
  for (const p of players) p.stop();
  await Promise.all(servers.map((s) => s.close()));
  assert.deepEqual(logs, [], 'the server reported errors');
});

describe('network', { concurrency: true }, () => {
test('messages survive the trip', () => {
  const f = roundAim({ seq: 70000, seen: 1234, buttons: Btn.Fire | Btn.He | 31 * Btn.Ease, aimYaw: -2.5, aimPitch: 0.21 });
  assert.deepEqual(decodeInput(encodeInput(f)), f);
  assert.equal(decodeInput(new ArrayBuffer(3)), null);

  const tank: TankView = { id: 9, cls: 5, team: Team.Machines, x: -200.5, y: 3.25, z: 280, yaw: -3, pitch: 0.1, roll: -0.05, turret: 2, gun: -0.1, v: -3.5, hp: 0.5, flags: 5, parts: 33, cloak: 1 };
  const mine = new Map<number, Packed>();
  const theirs = new Map<number, Packed>();
  const base = { tick: 5, ack: 2, focus: -1, respawn: 3, sudden: true, own: null, contacts: [{ x: -100, z: 50, team: Team.B, cls: 3, seen: true }] };
  const first = encodeState({ ...base, tanks: [{ id: 9, packed: packTank(tank) }] }, mine);
  const got = decodeState(first, theirs)!;
  assert.deepEqual(got.contacts, base.contacts);
  assert.ok(got.sudden && got.respawn === 3);
  for (const k of Object.keys(tank) as (keyof TankView)[]) assert.ok(Math.abs(got.tanks[0]![k] - tank[k]) < 0.005, `${k}: ${got.tanks[0]![k]} for ${tank[k]}`);
  const again = encodeState({ ...base, tick: 7, tanks: [{ id: 9, packed: packTank({ ...tank, x: -201 }) }] }, mine);
  assert.ok(again.byteLength < first.byteLength - 15, 'only changes are sent');
  const moved = decodeState(again, theirs)!.tanks[0]!;
  assert.equal(moved.x, -201);
  assert.equal(moved.cls, 5);
});

test('names are cleaned', () => {
  assert.equal(cleanName('  Caleb  <b> '), 'Caleb b');
  assert.equal(cleanName('x'.repeat(40)).length, 14);
  assert.equal(cleanName('Sh1t'), 'Gunner');
  assert.equal(cleanName(null), 'Gunner');
});

test('friends can find, join and leave lobbies', async () => {
  const { join } = await host();
  const a = await join('Caleb');
  const b = await join('Max');
  a.send({ t: 'create', mode: Mode.Versus, map: MapId.Desert, private: false });
  await until(() => a.lobby !== null && b.lobbies.length === 1, 'the lobby to be listed');
  b.send({ t: 'join', code: a.lobby!.code.toLowerCase() });
  await until(() => a.lobby?.members.length === 2, 'the second player');
  assert.deepEqual(a.lobby!.members.map((m) => m.team), [Team.A, Team.B]);
  a.send({ t: 'start' });
  await until(() => a.errors.length === 1, 'a refusal while Max is not ready');
  b.send({ t: 'start' });
  b.send({ t: 'mode', mode: Mode.Coop });
  await sleep(50);
  assert.equal(a.lobby!.mode, Mode.Versus, 'only the host may change the mode');
  a.send({ t: 'mode', mode: Mode.Versus, goal: Goal.Flag });
  await until(() => b.lobby?.goal === Goal.Flag, 'the flags');
  a.send({ t: 'mode', mode: Mode.Coop, goal: Goal.Flag });
  await until(() => b.lobby?.mode === Mode.Coop, 'co-op');
  assert.equal(b.lobby!.goal, Goal.Command, 'flags need two teams');
  a.send({ t: 'mode', mode: Mode.Versus, goal: Goal.Waves });
  await until(() => b.lobby?.mode === Mode.Versus, 'versus');
  assert.equal(b.lobby!.goal, Goal.Command, 'waves are for single player');
  a.send({ t: 'leave' });
  await until(() => a.lobby === null && b.lobby?.members.length === 1, 'Caleb to leave');
  assert.equal(b.lobby!.host, b.lobby!.you, 'the next player becomes host');
  b.send({ t: 'join', code: 'ZZZZ' });
  b.send({ t: 'leave' });
  await until(() => a.lobbies.length === 0, 'the empty lobby to close');
  a.send({ t: 'join', code: 'ZZZZ' });
  await until(() => a.errors.length === 2, 'an unknown code to be refused');
});

test('a lobby is on the public list only when its host asks for that', async () => {
  const { join } = await host();
  const [a, b, c] = [await join('Quiet'), await join('Open'), await join('Guest')];
  // An older page or a hand-made message may leave the choice out.
  a.send({ t: 'create', mode: Mode.Coop, map: MapId.Desert } as never);
  await until(() => a.lobby !== null, 'the first lobby');
  b.send({ t: 'create', mode: Mode.Coop, map: MapId.Desert, private: false });
  await until(() => c.lobbies.length > 0, 'the list');
  assert.equal(a.lobby!.private, true);
  assert.deepEqual(c.lobbies.map((l) => l.code), [b.lobby!.code]);
});

test('driving stays smooth and exact with 150 ms of delay and late messages', async () => {
  const { join } = await host();
  const a = await join('Laggy', 150);
  const b = await join('Quick');
  a.send({ t: 'create', mode: Mode.Coop, map: MapId.Desert, private: true });
  await until(() => a.lobby !== null, 'a lobby');
  assert.equal(b.lobbies.length, 0, 'private lobbies are not listed');
  b.send({ t: 'join', code: a.lobby!.code });
  await until(() => b.lobby !== null, 'Quick to join');
  b.send({ t: 'ready', on: true });
  await until(() => a.lobby!.members[1]?.ready === true, 'everyone to be ready');
  a.send({ t: 'start' });
  await until(() => !!a.game?.own && !!b.game?.own, 'the match');
  let n = 0;
  a.drive = () => ({ buttons: Btn.Forward | (n++ % 160 < 40 ? Btn.Left : n % 160 < 80 ? Btn.Right : 0), yaw: 1, pitch: 0 });
  await sleep(1200);
  a.worst = 0;
  a.notes.length = 0;
  await sleep(3500);
  assert.ok(Math.abs(a.game!.own!.body.v) > 1 || a.worst > 0, 'the tank drives');
  assert.ok(a.worst < 0.6, `corrected by up to ${a.worst.toFixed(3)} m\n${a.notes.slice(0, 12).join('\n')}`);
  const seen = b.game!.remotes.get(a.game!.seat!.tank);
  assert.ok(seen, 'Quick sees Laggy');
  assert.ok(Math.hypot(seen.now.x - a.game!.own!.body.x, seen.now.z - a.game!.own!.body.z) < 9);
  console.log(`worst correction ${a.worst.toFixed(3)} m, ${(b.bytes / 4.7 / 1024).toFixed(1)} KB/s per player\n${a.notes.join("\n")}`);
  a.send({ t: 'leave' });
  b.send({ t: 'leave' });
});

test('a player can lose the connection and return to the same tank, and others can join late', async () => {
  const { join, port } = await host();
  const a = await join('Anna');
  a.send({ t: 'create', mode: Mode.Versus, map: MapId.Desert, private: false });
  await until(() => a.lobby !== null, 'a lobby');
  a.send({ t: 'start' });
  await until(() => !!a.game?.own, 'the match');
  assert.equal(a.game!.seats.length, 8, 'computer drivers fill the empty places');
  const tank = a.game!.seat!.tank;
  a.sock.terminate();
  await sleep(400);
  const again = new Player('Anna', port);
  again.token = a.token;
  players.push(again);
  await again.connect();
  await until(() => !!again.game?.own, 'the match to resume');
  assert.equal(again.game!.seat!.tank, tank);

  const late = await join('Ben');
  late.send({ t: 'join', code: again.lobby!.code });
  await until(() => !!late.game?.own, 'the late player to appear');
  await until(() => late.game!.seats.length === 8 && late.game!.seats.filter((s) => s.human).length === 2, 'Ben to replace a computer driver');
  assert.notEqual(late.game!.seat!.team, again.game!.seat!.team, 'the teams stay even');
  assert.deepEqual(late.game!.world.state, again.game!.world.state, 'both see the same city');
  again.send({ t: 'leave' });
  late.send({ t: 'leave' });
});

test('after a match everyone is back in the same lobby and can play again', async () => {
  const { join } = await host({ seed: 6, matchSeconds: 3 });
  const [a, b] = await Promise.all([join('One'), join('Two')]);
  a.send({ t: 'create', mode: Mode.Coop, map: MapId.Desert, private: false });
  await until(() => a.lobby !== null, 'a lobby');
  b.send({ t: 'join', code: a.lobby!.code });
  for (let round = 0; round < 2; round++) {
    await until(() => b.lobby !== null && !b.lobby.playing, 'the lobby');
    b.send({ t: 'ready', on: true });
    await until(() => a.lobby!.members[1]?.ready === true, 'everyone to be ready');
    const old = a.game;
    a.send({ t: 'start' });
    await until(() => a.game !== old && a.over === null, 'a new match');
    await until(() => a.over !== null && b.over !== null, 'the end', 6000);
    assert.equal(a.over!.winner, Team.Machines);
    assert.deepEqual(a.over, b.over);
    await until(() => !a.lobby!.playing, 'the return to the lobby');
    assert.equal(a.lobby!.members.length, 2);
  }
});

test('the host picks the map, and everyone plays on it, also after joining late, coming back and playing again', async () => {
  const { join, port } = await host({ matchSeconds: 5 });
  const a = await join('Anna');
  const b = await join('Ben');
  a.send({ t: 'create', mode: Mode.Versus, map: MapId.Desert, private: false });
  await until(() => b.lobbies.length === 1, 'the lobby to be listed');
  b.send({ t: 'join', code: b.lobbies[0]!.code });
  await until(() => a.lobby?.members.length === 2, 'Ben');
  b.send({ t: 'ready', on: true });
  await until(() => a.lobby!.members[1]!.ready, 'Ben to be ready');
  b.send({ t: 'map', map: MapId.Village });
  a.send({ t: 'map', map: 'nowhere' as unknown as MapId });
  await sleep(60);
  assert.equal(a.lobby!.map, MapId.Desert, 'only the host may choose, and only a map that exists');
  const watcher = await join('Cleo');
  a.send({ t: 'map', map: MapId.Village });
  await until(() => b.lobby!.map === MapId.Village && watcher.lobbies[0]?.map === MapId.Village, 'everyone to see the village');
  assert.equal(a.lobby!.members[1]!.ready, false, 'a new map has to be accepted again');
  assert.deepEqual(b.lobby!.sky, MAPS[MapId.Village]!.sky, 'without a wish the village has its usual sky');
  const snowy = { time: Time.Dusk, weather: Weather.Snow };
  b.send({ t: 'map', map: MapId.Village, sky: { time: Time.Day, weather: Weather.Fog } });
  a.send({ t: 'map', map: MapId.Village, sky: { time: Time.Dusk, weather: Weather.Dust } });
  await until(() => b.lobby!.sky.time === Time.Dusk, 'the evening');
  assert.equal(b.lobby!.sky.weather, Weather.Storm, 'no dust storm in a village, and no say for guests');
  a.send({ t: 'map', map: MapId.Village, sky: snowy });
  await until(() => b.lobby!.sky.weather === Weather.Snow, 'the snow');
  b.send({ t: 'ready', on: true });
  await until(() => a.lobby!.members[1]!.ready, 'Ben to be ready again');
  a.send({ t: 'start' });
  await until(() => !!a.game?.own && !!b.game?.own, 'the match');
  a.send({ t: 'map', map: MapId.Desert });
  watcher.send({ t: 'join', code: a.lobby!.code });
  b.sock.terminate();
  await sleep(200);
  const again = new Player('Ben', port);
  again.token = b.token;
  players.push(again);
  await again.connect();
  await until(() => !!watcher.game?.own && !!again.game?.own, 'the late player and the returning one');
  for (const p of [a, watcher, again]) {
    assert.equal(p.game!.world.map, MapId.Village);
    assert.deepEqual(p.game!.world.sky, snowy);
    assert.equal(p.game!.world.solids.length, a.game!.world.solids.length);
  }
  assert.equal(a.lobby!.map, MapId.Village, 'the map stays during a match');

  await until(() => a.over !== null && !a.lobby!.playing && !again.lobby!.playing && !watcher.lobby!.playing, 'the end', 9000);
  again.send({ t: 'ready', on: true });
  watcher.send({ t: 'ready', on: true });
  await until(() => a.lobby!.members.length === 3 && a.lobby!.members.slice(1).every((m) => m.ready), 'everyone to be ready');
  const old = a.game;
  a.send({ t: 'start' });
  await until(() => a.game !== old && !!a.game?.own && watcher.game?.world.seed === a.game.world.seed, 'the next match');
  assert.equal(watcher.game!.world.map, MapId.Village, 'the next match is on the same map');
});

test('floods and nonsense do not disturb the server', async () => {
  const { join, port } = await host();
  const p = await join('Noise');
  p.sock.send('not json');
  p.sock.send('null');
  p.sock.send(JSON.stringify({ t: 'team', team: 'x' }));
  p.sock.send(Buffer.from([1, 2, 3]));
  for (let i = 0; i < 400; i++) p.sock.send(JSON.stringify({ t: 'create', mode: Mode.Coop, map: MapId.Desert, private: true }));
  await sleep(200);
  const health = (await (await fetch(`http://127.0.0.1:${port}/healthz`)).json()) as { ok: boolean; lobbies: number };
  assert.ok(health.ok);
  assert.ok(health.lobbies <= 2, `${health.lobbies} lobbies`);
  const other = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: 'https://elsewhere.example' });
  const refused = await new Promise((done) => other.once('open', () => done(false)).once('error', () => done(true)));
  assert.ok(refused, 'other sites cannot connect');
  assert.equal(TICK_RATE, 40);
});
});

test('everyone sees which tank a friend chose, and it is the one they drive', async () => {
  const { join } = await host();
  const a = await join('Caleb');
  const b = await join('Max');
  a.send({ t: 'create', mode: Mode.Coop, map: MapId.Desert, private: true, tank: TankClass.Leopard });
  await until(() => a.lobby !== null, 'the lobby');
  b.send({ t: 'join', code: a.lobby!.code, tank: TankClass.Command });
  await until(() => a.lobby?.members.length === 2, 'the second player');
  assert.deepEqual(a.lobby!.members.map((m) => m.tank), [TankClass.Leopard, TankClass.Player], 'only tanks for players are given out');
  b.send({ t: 'tank', tank: TankClass.Sherman });
  await until(() => a.lobby!.members[1]!.tank === TankClass.Sherman, 'the other tank');
  b.send({ t: 'ready', on: true });
  await until(() => a.lobby!.members[1]!.ready, 'Max to be ready');
  a.send({ t: 'start' });
  await until(() => b.game?.own != null && a.game?.own != null, 'the match');
  assert.equal(a.game!.own!.body.cls, TankClass.Leopard);
  assert.equal(b.game!.own!.body.cls, TankClass.Sherman);
});
