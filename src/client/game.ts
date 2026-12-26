// One match on screen: ties the controls, the match, the picture and the sound together.

import * as THREE from 'three/webgpu';
import { guessHit, Outcome, rayTank, solveElevation } from '../shared/ballistics.ts';
import { Btn, COMMAND_TANKS, DT, GRAVITY, Mode, Part, Shell, SHELLS, SPECS, TankClass, Team, TICK_RATE } from '../shared/config.ts';
import { Cause, type GameEvent, Met, SAY_LINES } from '../shared/events.ts';
import { clamp, hashInt, lerp } from '../shared/math.ts';
import { Flag, type MatchStart, type ServerMessage } from '../shared/protocol.ts';
import { type Body, gunRay, type GunRay, newBody } from '../shared/tank.ts';
import { Kind, RULES, Style } from '../shared/world.ts';
import { AIR_LEAD, AIR_RANGE, inRun } from '../shared/airstrike.ts';
import { Actor, Wreck } from './actors.ts';
import { AirSupport } from './airsupport.ts';
import type { Sound } from './audio.ts';
import { Director } from './director.ts';
import type { Hull } from './debris.ts';
import type { FlyingShell } from './gfx/effects.ts';
import { env } from './gfx/env.ts';
import { sheltered } from './gfx/scenery.ts';
import { Hud } from './hud.ts';
import type { Input, Key } from './input.ts';
import { Touch } from './touch.ts';
import type { Link } from './link.ts';
import { type LocalEvent, NetGame } from './netgame.ts';
import { type CameraView, Rig, VIEW_NAMES, ZOOMS } from './rig.ts';
import { change, settings } from './settings.ts';
import { Streetcars } from './streetcars.ts';
import type { View } from './view.ts';

type Over = Extract<GameEvent, { k: 'over' }>;

const FLAMMABLE = new Set<number>([Kind.Car, Kind.Van, Kind.Humvee, Kind.Bus, Kind.Tram, Kind.Cart, Kind.Hay]);
const BIG = new Set<number>([Kind.Brick, Kind.Bus, Kind.Tram, Kind.Tanker, Kind.Column, Kind.Metal, Kind.Barrier, Kind.Plank]);

/** Seconds to look at the whole map of a maze. */
const PREVIEW = 5;

/** Steps of 0.09 s in which the path of the next shell is followed, enough for 450 metres. */
const STEPS = 24;

export class Game {
  readonly net: NetGame;
  readonly rig = new Rig();
  readonly hud: Hud;
  private readonly touch: Touch;
  readonly view: View;
  readonly sound: Sound;
  readonly director: Director;
  over: Over | null = null;
  paused = false;
  /** Seconds for which a maze is still shown as a whole before the match begins. */
  preview = 0;
  onReady: () => void = () => {};
  /** True while a menu covers the match. The tank then ignores the controls. */
  menu = false;
  /** Where a shell fired now would land. */
  readonly gunPoint = new THREE.Vector3();
  gunGuess: -1 | 0 | 1 | 2 = -1;
  /** Tank the player looks at, for its name and health. */
  target = -1;
  onOver: (e: Over) => void = () => {};
  onMenu: () => void = () => {};
  readonly pings: { seat: number; x: number; y: number; z: number; until: number }[] = [];
  /** Planes in the air. */
  readonly planes: AirSupport[] = [];
  /** Until when a second press of the key calls the plane. */
  airUntil = 0;
  readonly drawn: Body = newBody(0, 0, 0, 0, 0);
  /** Frame time in milliseconds, for the debug panel. */
  frameMs = 16;

  private readonly link: Link;
  readonly input: Input;
  private readonly actors = new Map<number, Actor>();
  private readonly wrecks = new Map<number, Wreck>();
  /** Metres until a pushed wreck is heard again. */
  private scraped = 0;
  private own: Actor | null = null;
  private ownId = -1;
  private readonly queue: { tick: number; e: GameEvent }[] = [];
  private tickNow = 0;
  private owed = 0;
  private shotSeq = -1;
  private readonly shown: { x: number; y: number; z: number; at: number }[] = [];
  private readonly pierced = new WeakMap<FlyingShell, Set<number>>();
  private readonly mgOwed = new Map<number, number>();
  private readonly ray: GunRay = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 };
  private readonly sayAt = new Map<number, number>();
  private roof = 0;
  private dropsOwed = 0;
  private lagAt = 0;
  private lagSent = 0;
  private lagNo = 0;
  private lastFocus = -1;
  private readonly stood = new THREE.Vector3();
  private readonly spot = new THREE.Vector3();
  private closed = false;
  private readonly trams: Streetcars | null;

  constructor(view: View, sound: Sound, input: Input, link: Link, start: MatchStart, ui: HTMLElement) {
    this.view = view;
    this.sound = sound;
    this.input = input;
    this.link = link;
    this.net = new NetGame(start);
    const { world } = this.net;
    const city = view.load(world);
    for (const id of start.broken) city.breakSolid(id, 0.6, 0.8, 3, 0, true);
    view.stage.wide?.again(0.2, 1);
    for (const [id, s] of start.buildings) city.building(id, s, 0.6, 0.8, true);
    for (const w of start.wrecks) this.wrecks.set(w.id, new Wreck(view, world, w, null, true));
    for (const c of start.smokes) if (start.tick - c.born < 14 * TICK_RATE) view.effects.smokeScreen(c);
    this.trams = world.line && new Streetcars(view, sound, this.net);
    this.hud = new Hud(ui, this);
    this.touch = new Touch(this, input);
    this.hud.under(this.touch.root);
    this.director = new Director(view, sound, this.rig, world, (x, z) => this.tankNear(x, z));
    this.net.onEvents = (list) => {
      for (const e of list) this.sort(e);
    };
    this.net.onLocal = (e) => this.local(e);
    input.he = false;
    input.lights = true;
    input.onKey = (k, down) => this.key(k, down);
    const spawn = world.spawns[start.team === Team.B ? 1 : 0][0]!;
    this.drawn.x = spawn.x;
    this.drawn.z = spawn.z;
    this.drawn.y = world.ground(spawn.x, spawn.z, 2);
    this.rig.view = (VIEW_NAMES[settings.view] ? settings.view : 0) as CameraView;
    this.rig.face(spawn.yaw);
    env.dark.value = start.destroyed / COMMAND_TANKS;
    if (world.exit) this.preview = PREVIEW;
    view.mark(world, start.stage);
  }

  /** The model of another tank, if it is on screen. */
  actor(id: number): Actor | undefined {
    return this.actors.get(id);
  }

  // ---- messages ----

  receive(msg: ServerMessage): void {
    if (msg.t === 'ev') {
      this.tickNow = msg.tick;
      this.net.receiveEvents(msg.e);
    } else if (msg.t === 'lag' && msg.n === this.lagNo) {
      const rtt = performance.now() - this.lagSent;
      this.net.ping = this.net.ping ? lerp(this.net.ping, rtt, 0.3) : rtt;
    }
  }

  receiveState(data: ArrayBuffer): void {
    this.net.receiveState(data);
  }

  private tankNear(x: number, z: number): boolean {
    if (this.net.own && Math.hypot(this.drawn.x - x, this.drawn.z - z) < 4) return true;
    for (const r of this.net.remotes.values()) if (Math.hypot(r.now.x - x, r.now.z - z) < 4) return true;
    return false;
  }

  /** Things that concern the player happen at once. The rest waits until the other tanks are drawn at that moment. */
  private sort(e: GameEvent): void {
    const me = this.net.seat?.tank ?? -1;
    const mine = (e.k === 'shell' || e.k === 'end') ? e.owner === me && me >= 0
      : e.k === 'hit' ? e.by === me && me >= 0
      : e.k !== 'break' && e.k !== 'building' && e.k !== 'boom' && e.k !== 'wreck' && e.k !== 'smoke' && e.k !== 'round' && e.k !== 'wake' && e.k !== 'repaired';
    if (mine) this.happen(e);
    else this.queue.push({ tick: this.tickNow, e });
  }

  private dist(x: number, y: number, z: number): number {
    const c = this.view.stage.camera.position;
    return Math.hypot(c.x - x, c.y - y, c.z - z);
  }

  private teamOf(tank: number): Team {
    if (tank === this.ownId) return this.net.team;
    const r = this.net.remotes.get(tank);
    if (r) return r.now.team;
    return this.net.seats.find((s) => s.tank === tank)?.team ?? Team.Machines;
  }

  private happen(e: GameEvent): void {
    const { view, net, sound, hud, rig } = this;
    const { effects, city } = view;
    const { world } = net;
    const me = net.seat?.tank ?? -1;
    switch (e.k) {
      case 'shell': {
        if (e.owner === me) {
          const guess = effects.shells.find((s) => s.own && s.id < 0);
          if (guess) guess.id = e.id;
          return;
        }
        const speed = Math.hypot(e.vx, e.vy, e.vz);
        const a = this.actors.get(e.owner);
        a?.model.kick();
        const cls = a?.cls ?? TankClass.Player;
        this.ray.x = e.x;
        this.ray.y = e.y;
        this.ray.z = e.z;
        this.ray.dx = e.vx / speed;
        this.ray.dy = e.vy / speed;
        this.ray.dz = e.vz / speed;
        effects.muzzle(this.ray, cls, world.ground(e.x, e.z, e.y));
        this.view.survivors?.scare(e.x, e.z);
        effects.shell(e.id, false, this.teamOf(e.owner), e.type, e.x, e.y, e.z, e.vx, e.vy, e.vz);
        sound.gun(cls, e.x, e.y, e.z);
        rig.shake(0.35 / (1 + this.dist(e.x, e.y, e.z) / 14));
        // A shell that passes close is heard as a crack.
        const c = view.stage.camera.position;
        const t = (c.x - e.x) * this.ray.dx + (c.y - e.y) * this.ray.dy + (c.z - e.z) * this.ray.dz;
        const miss = Math.hypot(e.x + this.ray.dx * t - c.x, e.y + this.ray.dy * t - c.y, e.z + this.ray.dz * t - c.z);
        if (t > 10 && miss < 9) sound.play('crack', e.x + this.ray.dx * t, e.y, e.z + this.ray.dz * t, 1 - miss / 12, 1, t / speed);
        return;
      }
      case 'end': {
        if (e.id >= 0) effects.endShell(e.id);
        if (e.owner === me && e.met !== Met.Tank && e.met !== Met.Wreck) {
          const now = performance.now();
          const at = this.shown.findIndex((s) => now - s.at < 2500 && Math.hypot(s.x - e.x, s.y - e.y, s.z - e.z) < 5);
          if (at >= 0) {
            this.shown.splice(at, 1);
            return;
          }
        }
        this.strikeAt(e.met, e.kind, e.x, e.y, e.z, e.nx, e.ny, e.nz, e.type);
        return;
      }
      case 'hit': {
        const byMe = e.by === me && me >= 0;
        const onMe = e.target === me && me >= 0;
        let { x, y, z } = e;
        if (onMe) {
          // The player's tank is drawn a moment ahead of the match.
          x = this.drawn.x + e.fx * 1.6;
          y = this.drawn.y + 1.4;
          z = this.drawn.z + e.fz * 1.6;
        }
        effects.armourHit(e.outcome, x, y, z, e.fx, e.fz);
        sound.armour(e.outcome, x, y, z, onMe);
        if (byMe) hud.hit(e.outcome, e.damage, e.parts);
        if (onMe) {
          hud.hurt(e.fx, e.fz, e.outcome, e.damage, e.parts);
          rig.shake(e.outcome === Outcome.Splash ? 0.3 : e.damage > 0 ? 0.75 : 0.45);
          view.stage.hurt.value = Math.min(1, view.stage.hurt.value + e.damage / 500);
        }
        if (e.parts & (Part.TrackL | Part.TrackR)) sound.play('trackbreak', x, y, z, 1);
        return;
      }
      case 'break': {
        const s = world.solids[e.id]!;
        this.shatter(e.id, e.dx, e.dz, e.speed, e.cause);
        if (FLAMMABLE.has(s.kind) && (e.cause === Cause.Shell || e.cause === Cause.Blast) && (s.kind === Kind.Tram || hashInt(e.id, 5) % 3 === 0)) {
          effects.fire(s.x, s.y0 + 0.9, s.z, s.kind === Kind.Bus || s.kind === Kind.Tram ? 1.5 : 0.95, env.time.value + 25 + (hashInt(e.id, 9) % 25));
          sound.play('ignite', s.x, s.y0 + 1, s.z, 0.8);
        }
        return;
      }
      case 'tram':
        this.trams?.ring(e.n, e.run);
        return;
      case 'building': {
        const b = world.buildings[e.id]!;
        const a = (hashInt(e.id, 3) % 628) / 100;
        city?.building(e.id, e.state, Math.sin(a), Math.cos(a));
        // Its shadow on the far ground goes with it.
        this.view.stage.wide?.again(1, 4.5);
        effects.collapse(b, e.state);
        sound.play(e.state === 3 ? 'collapse' : 'crumble', b.x, b.y + b.h * 0.4, b.z, e.state === 3 ? 1.6 : 0.8);
        if (e.state === 3 && b.style === Style.Steeple) sound.steeple(b.x, b.y + b.h * 0.8, b.z);
        const d = this.dist(b.x, b.y, b.z);
        rig.shake((e.state === 3 ? 1.1 : 0.4) / (1 + d / 30));
        return;
      }
      case 'boom': {
        effects.blast(e.x, e.y, e.z, e.size);
        this.glassOut(e.x, e.y, e.z, 6 + e.size * 5);
        effects.fire(e.x, world.terrain(e.x, e.z) + 0.3, e.z, e.size * 0.8, env.time.value + 50);
        sound.blast(e.size, e.x, e.y, e.z);
        rig.shake(e.size / (1 + this.dist(e.x, e.y, e.z) / 16));
        return;
      }
      case 'smoke':
        effects.smokeScreen(e.cloud);
        sound.play('smoke', e.cloud.x, e.cloud.y + 1, e.cloud.z, 0.9);
        return;
      case 'air': {
        this.planes.push(new AirSupport(view, sound, world, e, this.tickNow / TICK_RATE));
        const caller = net.seats.find((s) => s.id === e.seat)?.name ?? '';
        const close = net.own !== null && inRun(e, this.drawn.x, this.drawn.z, 14);
        sound.play('smoke', e.x, world.ground(e.x, e.z, 3) + 1, e.z, 0.9);
        if (e.team === net.team) {
          sound.ui('radio');
          hud.notice('AIRSTRIKE INBOUND', 'good', e.seat === net.seat?.id ? `guns in ${AIR_LEAD} seconds` : `called by ${caller}`);
        } else if (close) {
          sound.ui('warn');
          hud.notice('AIR STRIKE ON YOU', 'bad', 'get away from the red smoke');
        }
        return;
      }
      case 'round': {
        effects.cannonRound(e.x, e.y, e.z, e.met === Met.Water, e.met === Met.Solid ? [e.nx, e.ny, e.nz] : null);
        this.glassOut(e.x, e.y, e.z, 5);
        if (e.n % 3 === 0) sound.play('blastsmall', e.x, e.y, e.z, 1.5, 1.15);
        rig.shake(0.28 / (1 + this.dist(e.x, e.y, e.z) / 18));
        return;
      }
      case 'wreck': {
        const w = e.wreck;
        let model = null;
        const a = this.actors.get(w.tank);
        if (a) {
          model = a.strip();
          this.actors.delete(w.tank);
          sound.drop(w.tank);
        } else if (w.tank === this.ownId && this.own) {
          model = this.own.strip();
          this.own = null;
          sound.drop(-1);
        }
        this.wrecks.set(w.id, new Wreck(view, world, w, model, false));
        const y = w.y + 1.6;
        effects.blast(w.x, y, w.z, w.blown ? 1.9 : 1.05, null);
        effects.scrap(w.x, y, w.z, w.blown);
        this.glassOut(w.x, y, w.z, w.blown ? 15 : 9);
        sound.blast(w.blown ? 1.9 : 1.1, w.x, y, w.z);
        rig.shake((w.blown ? 1.5 : 0.9) / (1 + this.dist(w.x, y, w.z) / 16));
        return;
      }
      case 'unwreck':
        this.wrecks.get(e.id)?.sink();
        return;
      case 'kill':
        hud.kill(e);
        if (e.by === net.seat?.name && e.byTeam === net.team) sound.ui('kill');
        return;
      case 'supply':
        if (e.by === me && me >= 0 && !e.ready) {
          const type = world.supplies[e.id]!.type;
          hud.notice(type ? 'REPAIRED' : 'AMMUNITION TAKEN', 'good');
          sound.ui('supply');
        }
        return;
      case 'wake':
        sound.play('wake', e.x, world.terrain(e.x, e.z) + 2, e.z, 1.3);
        return;
      case 'flag': {
        hud.flag(e);
        if (e.does !== 'lost') sound.ui((e.team === net.team) === (e.does === 'back') ? 'won' : 'lost');
        return;
      }
      case 'stage':
        if (hud.stage(e.stage)) sound.ui('won');
        return;
      case 'command':
        hud.command(e);
        sound.ui(net.mode === Mode.Versus && e.team !== net.team ? 'lost' : 'won');
        return;
      case 'ping': {
        const until = env.time.value + 9;
        const old = this.pings.findIndex((p) => p.seat === e.seat);
        if (old >= 0) this.pings.splice(old, 1);
        this.pings.push({ seat: e.seat, x: e.x, y: world.ground(e.x, e.z, 3) + 1.2, z: e.z, until });
        sound.ui('ping');
        return;
      }
      case 'say':
        hud.say(e.seat, SAY_LINES[e.line] ?? '');
        this.sayAt.set(e.seat, env.time.value + 5);
        sound.ui('radio');
        return;
      case 'repaired':
        if (e.id !== me) sound.play('repair', this.actors.get(e.id)?.model.root.position.x ?? 0, 1, this.actors.get(e.id)?.model.root.position.z ?? 0, 0.6);
        else hud.notice('REPAIRED', 'good');
        return;
      case 'over':
        this.over = e;
        this.onOver(e);
        return;
      default:
    }
  }

  /** A shell ends on something that is not a tank, or its first bang on a tank. */
  private strikeAt(met: Met, kind: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, type: Shell): void {
    this.view.effects.impact(met, kind, x, y, z, nx, ny, nz, type);
    if (met === Met.Solid) this.glassOut(x, y, z, type === Shell.He ? 4.5 : 0.9, type === Shell.He ? 4.5 : 0.5);
    else if (type === Shell.He) this.glassOut(x, y, z, 4.5);
    if (type === Shell.He && met !== Met.Water) {
      this.sound.blast(0.6, x, y, z);
      this.rig.shake(0.7 / (1 + this.dist(x, y, z) / 10));
    } else if (met !== Met.Tank) this.sound.play(met === Met.Water ? 'splash' : met === Met.Wreck || kind === Kind.Metal || kind === Kind.Container ? 'clang' : 'impact', x, y, z, 0.9);
  }

  /** Breaks the windows near a hit, with glass flying and falling. */
  private glassOut(x: number, y: number, z: number, r: number, near?: number): void {
    const list = this.view.city?.smash(x, y, z, r, near) ?? [];
    list.sort((a, b) => Math.hypot(a.x - x, a.y - y, a.z - z) - Math.hypot(b.x - x, b.y - y, b.z - z));
    list.slice(0, 14).forEach((w) => this.view.effects.glass(w));
    // A few panes sound like many.
    list.slice(0, 3).forEach((w, i) => this.sound.play('glass', w.x, w.y, w.z, 0.75, 0.9 + Math.random() * 0.35, i * 0.07));
  }

  /** Shows a thing breaking, from the match or from the player's own driving. */
  private shatter(id: number, dx: number, dz: number, speed: number, cause: number): void {
    const s = this.net.world.solids[id]!;
    const burn = cause === Cause.Shell || cause === Cause.Blast ? 1 : 0;
    this.view.city?.breakSolid(id, dx, dz, clamp(speed, 1, 14), FLAMMABLE.has(s.kind) || s.kind === Kind.Tanker || s.kind === Kind.Tree ? burn : 0);
    const y = s.y0 + Math.min(1.5, (s.y1 - s.y0) / 2);
    this.view.effects.breakage(s.kind, s.x, y, s.z, Math.max(s.hx, s.hz) * 0.7, dx, dz, speed);
    this.sound.broke(s.kind, s.x, y, s.z);
    if (BIG.has(s.kind) || s.kind === Kind.Tree) this.view.stage.wide?.again(1, 4.5);
    if (BIG.has(s.kind)) this.rig.shake(0.35 / (1 + this.dist(s.x, y, s.z) / 12));
  }

  // ---- the player's own actions, shown at once ----

  private local(e: LocalEvent): void {
    const { effects } = this.view;
    const b = this.net.own!.body;
    switch (e.k) {
      case 'fire': {
        const r = e.ray;
        const type = this.net.own!.arms.type;
        const v = SHELLS[type]!.speed;
        effects.muzzle(r, b.cls, this.net.world.ground(r.x, r.z, r.y));
        this.view.survivors?.scare(r.x, r.z);
        this.director.startle(r.x, r.y, r.z);
        effects.shell(this.shotSeq--, true, this.net.team, type, r.x, r.y, r.z, r.dx * v, r.dy * v, r.dz * v);
        this.own?.model.kick();
        this.rig.recoil();
        this.sound.ownGun(this.rig.inSight);
        this.sound.reload(SPECS[b.cls]!.reload * (b.parts & Part.Gun ? 1.67 : 1), type);
        return;
      }
      case 'mg':
        this.machineGun(b, this.net.team, true);
        return;
      case 'smoke':
        this.sound.ui('launch');
        return;
      case 'break':
        this.shatter(e.id, e.dx, e.dz, e.speed, Cause.Crush);
        return;
      case 'unbreak':
        this.view.city?.mendSolid(e.id);
        return;
    }
  }

  private machineGun(b: Body, team: Team, own: boolean): void {
    const r = gunRay(b, this.ray);
    const s = 0.006;
    const dx = r.dx + (Math.random() - 0.5) * s;
    const dy = r.dy + (Math.random() - 0.5) * s;
    const dz = r.dz + (Math.random() - 0.5) * s;
    const side = 0.32;
    const len = Math.hypot(r.dx, r.dz) || 1;
    const back = SPECS[b.cls]!.gunLen * 0.62;
    const x = r.x - r.dx * back - (r.dz / len) * side;
    const y = r.y - r.dy * back;
    const z = r.z - r.dz * back + (r.dx / len) * side;
    const { world } = this.net;
    let range = world.raycast(x, y, z, dx, dy, dz, 240)?.t ?? 240;
    for (const o of this.net.remotes.values()) if (!own || o.now.team !== team) range = rayTank(o.now as never, x, y, z, dx, dy, dz, range)?.t ?? range;
    if (!own && this.net.own) range = rayTank(this.drawn, x, y, z, dx, dy, dz, range)?.t ?? range;
    this.view.effects.mg(x, y, z, dx, dy, dz, range, team, world.ground(x + dx * range, z + dz * range, y + dy * range));
    if (range < 239) this.glassOut(x + dx * range, y + dy * range, z + dz * range, 0.12, 0.4);
    this.sound.mg(own, x, y, z);
    if (own) this.rig.shake(0.05);
  }

  /** Own shells are followed here, because the match confirms them only after a round trip. */
  private readonly meets = (s: FlyingShell, len: number): boolean => {
    if (!s.own) return false;
    const { world } = this.net;
    const v = Math.hypot(s.vx, s.vy, s.vz);
    const dx = s.vx / v;
    const dy = s.vy / v;
    const dz = s.vz / v;
    const gone = this.pierced.get(s);
    const wall = world.raycast(s.x, s.y, s.z, dx, dy, dz, len, false, gone ? (o) => gone.has(o.id) : undefined);
    const max = wall?.t ?? len;
    for (const r of this.net.remotes.values()) if (rayTank(r.now as never, s.x, s.y, s.z, dx, dy, dz, max)) return true;
    for (const w of this.net.wrecks) if (rayTank(w as never, s.x, s.y, s.z, dx, dy, dz, max)) return true;
    if (!wall) return false;
    const x = s.x + dx * wall.t;
    const y = s.y + dy * wall.t;
    const z = s.z + dz * wall.t;
    const solid = wall.id >= 0 ? world.solids[wall.id]! : null;
    const met = solid ? Met.Solid : world.terrain(x, z) < y - 0.5 ? Met.Water : Met.Ground;
    this.shown.push({ x, y, z, at: performance.now() });
    if (this.shown.length > 12) this.shown.shift();
    this.strikeAt(met, solid?.kind ?? 0, x, y, z, wall.nx, wall.ny, wall.nz, s.type);
    if (!solid || s.type === Shell.He || RULES[solid.kind]!.hp === Infinity || solid.kind === Kind.Collapse || solid.kind === Kind.Container) return true;
    if (gone) gone.add(solid.id);
    else this.pierced.set(s, new Set([solid.id]));
    return false;
  };

  // ---- controls ----

  private key(k: Key, down: boolean): void {
    if (k === 'scores') {
      this.hud.showScores(down);
      return;
    }
    if (k === 'say') {
      this.input.picking = down && !this.over;
      this.hud.showLines(this.input.picking);
      return;
    }
    if (!down) return;
    if (typeof k === 'number') {
      if (k <= SAY_LINES.length) {
        this.link.send({ t: 'say', line: k - 1 });
        this.input.picking = false;
        this.hud.showLines(false);
      }
      return;
    }
    if (k === 'menu') this.onMenu();
    else if (k === 'map' && !this.over) {
      this.hud.showMap();
      this.sound.ui('click');
    }
    else if (k === 'ping' && !this.over) this.link.send({ t: 'mark', x: Math.round(this.rig.look.x), z: Math.round(this.rig.look.z) });
    else if (k === 'air') this.callAir();
    else if (k === 'view') this.nextView();
    else if (k === 'lights') this.sound.ui('click');
    else if (k === 'ap' || k === 'he') this.sound.ui('switch');
    else if (k === 'debug') this.hud.toggleDebug();
  }

  /** Behind the tank, further behind, the driver, and round again. The sight stays as it is. */
  private nextView(): void {
    const { rig } = this;
    if (this.over || rig.inSight) return;
    rig.setView(((rig.view + 1) % VIEW_NAMES.length) as CameraView, this.drawn);
    change({ view: rig.view });
    this.hud.notice(VIEW_NAMES[rig.view]!.toUpperCase(), 'hit');
    this.sound.ui('click');
  }

  /** One step closer in the sight, and back to the widest after the last. */
  nextZoom(): void {
    if (!this.rig.inSight) return;
    this.rig.zoom = (this.rig.zoom + 1) % ZOOMS.length;
    this.sound.ui('zoom');
  }

  /** Whether other people play along. */
  get crew(): boolean {
    return this.net.mode !== Mode.Solo;
  }

  /** The first press shows where the plane would shoot, the second one calls it. */
  private callAir(): void {
    if (this.over || !this.net.own) return;
    if (!this.net.seat?.air) {
      this.hud.notice('NO AIR SUPPORT LEFT', 'bad', 'one call for each match');
      return;
    }
    this.sound.ui('radio');
    if (this.airUntil < env.time.value) {
      this.airUntil = env.time.value + 6;
      return;
    }
    if (!this.airClear) {
      this.hud.notice('TOO FAR AWAY', 'bad', 'aim at the ground or a tank');
      return;
    }
    this.airUntil = 0;
    this.link.send({ t: 'air', x: this.rig.look.x, z: this.rig.look.z });
  }

  /** Whether the plane can shoot at what the player looks at. */
  get airClear(): boolean {
    const { x, y, z } = this.rig.look;
    return Math.hypot(x - this.drawn.x, z - this.drawn.z) < AIR_RANGE - 3 && Math.max(Math.abs(x), Math.abs(z)) < this.net.world.half - 9 && y < this.net.world.ground(x, z, y + 1) + 45;
  }

  // ---- every frame ----

  frame(dt: number): void {
    if (this.closed) return;
    const { net, rig, input, view, sound, hud } = this;
    const { world } = net;
    const { camera } = view.stage;
    this.frameMs = lerp(this.frameMs, dt * 1000, 0.08);
    if (this.paused) {
      if (this.preview > 0 && !this.menu) {
        // A slow first picture must not eat up the time.
        this.preview -= Math.min(dt, 0.1);
        this.hud.preview(this.preview);
        if (this.preview <= 0) this.onReady();
      }
      input.dx = input.dy = 0;
      view.update(0);
      view.render();
      return;
    }

    // Aim.
    const playing = !this.menu && !this.over;
    // The mouse moves a zoomed map, and the turret stays where it is.
    const panned = playing && !input.touch && this.hud.panMap(input.dx * settings.sensitivity, input.dy * settings.sensitivity);
    if (playing && !panned) rig.turn(input.dx, input.dy, settings.sensitivity, settings.invert);
    input.dx = input.dy = 0;
    if (input.wheel && this.hud.mapped) {
      this.hud.zoomMap(input.wheel < 0 ? 1.35 : 1 / 1.35);
      input.wheel = 0;
    }
    if (input.wheel) {
      // Scrolling in opens the sight. Scrolling out past the lowest step closes it.
      const next = rig.zoom - Math.sign(input.wheel);
      if (!rig.inSight) {
        if (input.wheel < 0 && net.own && playing) {
          rig.scrolled = true;
          rig.zoom = 0;
          sound.ui('zoom');
        }
      } else if (next < 0) rig.scrolled = false;
      else if (next < ZOOMS.length) {
        rig.zoom = next;
        sound.ui('zoom');
      }
      input.wheel = 0;
    }
    rig.shakeScale = settings.shake;
    if (!net.own) {
      rig.scrolled = false;
      input.gear = 0;
      if (input.touch) input.sight = false;
    }
    this.touch.update();
    input.update();
    if (net.own) rig.setSight(playing && (input.sight || rig.scrolled), this.drawn);
    else if (rig.inSight) rig.setSight(false, this.drawn);

    // Run the match forward in fixed steps.
    this.owed = Math.min(this.owed + dt, 1);
    let buttons = playing ? input.buttons() : input.buttons() & (Btn.Lights | Btn.He);
    if (rig.inSight) buttons |= Btn.Sight;
    while (this.owed >= DT) {
      this.owed -= DT;
      const data = net.tick(buttons, rig.aimYaw, rig.aimPitch);
      if (data) this.link.send(data);
    }
    net.updateRemotes();
    const due = net.viewTime * TICK_RATE;
    while (this.queue.length && (this.queue[0]!.tick <= due || this.queue.length > 400)) this.happen(this.queue.shift()!.e);

    // The player's tank, or the one being watched.
    const me = net.drawOwn(this.owed / DT, this.drawn);
    this.followOwn(me, dt);
    this.syncActors(dt);
    this.moveFlags();
    for (const [id, w] of this.wrecks) {
      if (!w.update(dt)) this.wrecks.delete(id);
      else if (w.speed > 0.4) this.scrape(w, dt);
    }
    const watched = me ? null : net.remotes.get(net.focus)?.now;
    if (watched) {
      if (this.lastFocus !== net.focus) rig.face(watched.yaw);
      Object.assign(this.drawn, watched);
    }
    this.lastFocus = me ? -1 : net.focus;
    // After a respawn the camera starts behind the tank.
    if (Math.hypot(this.drawn.x - this.stood.x, this.drawn.z - this.stood.z) > 12 && me) rig.face(me.yaw);
    this.stood.set(this.drawn.x, 0, this.drawn.z);
    rig.update(dt, this.drawn, world, camera);
    if (this.own) this.own.model.root.visible = !rig.inSight && (rig.driving || camera.position.distanceTo(this.spot.set(this.drawn.x, this.drawn.y + 2, this.drawn.z)) > 2.4);
    this.aim();
    if (me && this.own) this.headlights(me);

    this.weather(dt);
    view.supplies.forEach((s, i) => {
      s.ready = net.supplies[i] ?? true;
      s.update(dt);
    });
    this.director.update(net.time, dt, camera, net.destroyed / COMMAND_TANKS);
    if (view.effects.debris) view.effects.hulls(this.hullsNear(camera.position));
    view.effects.update(dt, camera, this.meets);
    view.stage.hurt.value = Math.max(view.stage.hurt.value - dt * 0.8, net.own && net.own.hp < 250 ? 0.35 + 0.15 * Math.sin(env.time.value * 5) : 0);
    view.stage.sight.value = rig.blend;
    view.rain.clear.value = 0.7 + rig.blend * 7;
    view.stage.focusDistance.value = clamp(rig.range, 5, 300);
    env.tank.value.set(this.drawn.x, this.drawn.y, this.drawn.z);
    this.sound.frame(dt, camera, this, this.own);
    for (let i = this.planes.length - 1; i >= 0; i--) if (!this.planes[i]!.update(dt, net.viewTime)) this.planes.splice(i, 1);
    this.trams?.update(dt);
    this.measureLag();
    for (let i = this.pings.length - 1; i >= 0; i--) if (this.pings[i]!.until < env.time.value) this.pings.splice(i, 1);
    hud.update(dt);
    view.update(dt);
    view.render();
  }

  /** Tanks and wrecks that can shove loose pieces around. */
  private hullsNear(eye: THREE.Vector3): Hull[] {
    const out: Hull[] = [];
    const put = (id: number, cls: number, p: Omit<Hull, 'id' | 'cls'>): void => {
      if (Math.abs(p.x - eye.x) < 90 && Math.abs(p.z - eye.z) < 90) out.push({ id, cls: cls as TankClass, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, roll: p.roll });
    };
    if (this.net.own) put(-1, this.drawn.cls, this.drawn);
    for (const r of this.net.remotes.values()) if (r.id !== this.ownId) put(r.id, r.now.cls, r.now);
    for (const w of this.wrecks.values()) put(w.info.id, w.info.cls, w.drawn);
    return out;
  }

  private followOwn(me: Body | null, dt: number): void {
    const { net, view } = this;
    if (!me) {
      if (this.own && net.respawn > 0) {
        // The wreck takes the model over when its event arrives. This is only the fallback.
        if (!this.queue.some((q) => q.e.k === 'wreck')) {
          this.own.remove();
          this.own = null;
          this.sound.drop(-1);
        }
      }
      view.lights.aimLead(0, -50, 0, 0, -1, 0, 0);
      return;
    }
    this.ownId = net.seat?.tank ?? this.ownId;
    if (!this.own) {
      this.own = new Actor(view, me.cls, net.team, true);
      this.rig.face(me.yaw);
    }
    this.own.lights = (this.input.buttons() & Btn.Lights) !== 0;
    this.own.soot(net.own!.hp / SPECS[me.cls]!.hp);
    this.own.update(dt, me, net.world, this.view.stage.camera.position.distanceTo(this.own.model.root.position));
  }

  private headlights(b: Body): void {
    const s = Math.sin(b.yaw);
    const c = Math.cos(b.yaw);
    const { hz, hullH } = SPECS[b.cls]!;
    const down = -0.06 + Math.sin(b.pitch);
    const x = b.x + s * (hz + 0.5);
    const z = b.z + c * (hz + 0.5);
    this.view.lights.aimLead(x, b.y + hullH * 0.8 + Math.sin(b.pitch) * hz, z, s, down, c, this.own!.lights && !env.day.value ? 950 : 0);
  }

  /** Steel dragged over the street: noise, sparks and dust. */
  private scrape(w: Wreck, dt: number): void {
    const { x, y, z } = w.info;
    this.scraped -= dt * Math.min(w.speed, 4);
    if (this.scraped > 0) return;
    this.scraped = 1.5;
    this.sound.play(Math.random() < 0.3 ? 'creak' : 'metal', x, y + 0.5, z, 0.55, 0.55 + Math.random() * 0.2);
    this.view.effects.drag(x, y, z, SPECS[w.info.cls]!.hx);
  }

  private syncActors(dt: number): void {
    const { net, view, actors, sound } = this;
    const eye = view.stage.camera.position;
    for (const r of net.remotes.values()) {
      const v = r.now;
      if (r.id === this.ownId && this.own) continue;
      let a = actors.get(r.id);
      if (a && (a.cls !== v.cls || a.team !== v.team)) {
        a.remove();
        a = undefined;
      }
      if (!a) {
        a = new Actor(view, v.cls as TankClass, v.team, false);
        actors.set(r.id, a);
      }
      a.lights = (v.flags & Flag.Lights) !== 0;
      a.soot(v.hp);
      const near = Math.hypot(eye.x - v.x, eye.y - v.y, eye.z - v.z);
      a.update(dt, v, net.world, near, v.cloak);
      if (v.flags & Flag.Mg) {
        let owed = (this.mgOwed.get(r.id) ?? 0) + dt * 10;
        for (; owed > 1; owed--) this.machineGun(v as unknown as Body, v.team, false);
        this.mgOwed.set(r.id, owed);
      }
    }
    for (const [id, a] of actors) {
      if (net.remotes.has(id)) continue;
      a.remove();
      actors.delete(id);
      this.mgOwed.delete(id);
      sound.drop(id);
    }
  }

  /** The flags ride on the tanks as they are drawn. */
  private moveFlags(): void {
    const { flags } = this.net.stage;
    if (flags) this.view.flags?.update(this.net.world, flags, (id) => (id === this.ownId && this.own ? this.own : this.actors.get(id))?.model.root);
  }

  private aim(): void {
    const { net, rig } = this;
    const { world } = net;
    const own = net.own;
    this.target = -1;
    const type = own?.arms.type ?? Shell.Ap;
    rig.aim(this.drawn, world, (d, dy) => solveElevation(type, d, dy), (o, d, max) => {
      let best = max;
      for (const r of net.remotes.values()) {
        const h = rayTank(r.now as never, o.x, o.y, o.z, d.x, d.y, d.z, best);
        if (!h) continue;
        best = h.t;
        if (r.now.cloak < 0.5) this.target = r.id;
      }
      return best;
    });
    if (!own) return;
    // Follow the path of a shell fired now.
    const g = gunRay(this.drawn, this.ray);
    const spec = SHELLS[type]!;
    let { x, y, z } = g;
    const vx = g.dx * spec.speed;
    let vy = g.dy * spec.speed;
    const vz = g.dz * spec.speed;
    this.gunGuess = -1;
    const step = 0.09;
    for (let i = 0; i < STEPS; i++) {
      const ey = vy - GRAVITY * spec.drop * step * 0.5;
      const len = Math.hypot(vx, ey, vz) * step;
      const dx = (vx * step) / len;
      const dy = (ey * step) / len;
      const dz = (vz * step) / len;
      let t = world.raycast(x, y, z, dx, dy, dz, len)?.t ?? len;
      let met = t < len;
      for (const r of net.remotes.values()) {
        const h = rayTank(r.now as never, x, y, z, dx, dy, dz, t);
        if (!h) continue;
        t = h.t;
        met = true;
        this.gunGuess = r.now.team === net.team ? -1 : guessHit(r.now.cls, h, type, SPECS[net.own?.body.cls ?? TankClass.Player]!.penMul);
      }
      if (met || i === STEPS - 1) {
        this.gunPoint.set(x + dx * t, y + dy * t, z + dz * t);
        break;
      }
      x += dx * len;
      y += dy * len;
      z += dz * len;
      vy -= GRAVITY * spec.drop * step;
    }
  }

  private weather(dt: number): void {
    const { view, net } = this;
    const c = view.stage.camera.position;
    this.roof = lerp(this.roof, sheltered(net.world, c.x, c.y, c.z) ? 1 : 0, Math.min(1, dt * 5));
    view.rain.open.value = 1 - this.roof;
    if (this.roof > 0.5 || !env.rain.value) return;
    this.dropsOwed += dt * 70 * env.rain.value;
    for (; this.dropsOwed > 1; this.dropsOwed--) {
      const x = c.x + (Math.random() - 0.5) * 26;
      const z = c.z + (Math.random() - 0.5) * 26;
      view.effects.drops(x, z, net.world.ground(x, z, c.y));
    }
  }

  private measureLag(): void {
    const now = performance.now();
    if (now < this.lagAt) return;
    this.lagAt = now + 1500;
    this.lagSent = now;
    this.link.send({ t: 'lag', n: ++this.lagNo });
  }

  close(): void {
    this.closed = true;
    for (const a of this.actors.values()) a.remove();
    this.own?.remove();
    for (const w of this.wrecks.values()) w.remove();
    this.actors.clear();
    this.wrecks.clear();
    for (const p of this.planes.splice(0)) p.end();
    this.trams?.end();
    this.sound.quiet();
    this.hud.close();
    this.director.close();
    this.input.onKey = () => {};
    this.input.picking = false;
    this.view.lights.aimLead(0, -50, 0, 0, -1, 0, 0);
    this.view.stage.sight.value = 0;
    this.view.stage.hurt.value = 0;
  }
}
