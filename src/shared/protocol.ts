// Messages between a browser and a match. Position updates and controls are compact
// binary, everything else is JSON. Nothing here depends on WebSockets.

import type { Goal, Stage } from './goals.ts';
import type { Arms } from './arms.ts';
import { BTN_MASK, type MapId, type Mode, type TankClass, type Team } from './config.ts';
import type { GameEvent, SeatInfo, SmokeInfo, WreckInfo } from './events.ts';
import type { InputFrame } from './match.ts';
import { clamp, TAU } from './math.ts';
import type { Sky } from './sky.ts';
import type { Body } from './tank.ts';
import type { Run } from './tram.ts';

export const PROTOCOL = 11;
const MSG_INPUT = 1;
const MSG_STATE = 2;

export interface LobbyMember {
  id: number;
  name: string;
  team: Team;
  ready: boolean;
  tank: TankClass;
  connected: boolean;
}

export interface LobbySummary {
  code: string;
  mode: Mode;
  /** Whether a versus lobby is about command tanks or flags. */
  goal: Goal;
  map: MapId;
  players: number;
  max: number;
  playing: boolean;
}

export type ClientMessage =
  | { t: 'hello'; v: number; name: string; token?: string }
  | { t: 'list' }
  | { t: 'create'; mode: Mode; goal?: Goal; map: MapId; sky?: Sky; private: boolean; tank?: TankClass }
  | { t: 'join'; code: string; tank?: TankClass }
  | { t: 'tank'; tank: TankClass }
  | { t: 'leave' }
  | { t: 'team'; team: Team }
  | { t: 'ready'; on: boolean }
  | { t: 'mode'; mode: Mode; goal?: Goal }
  | { t: 'map'; map: MapId; sky?: Sky }
  | { t: 'start' }
  | { t: 'say'; line: number }
  | { t: 'mark'; x: number; z: number }
  | { t: 'air'; x: number; z: number }
  | { t: 'lag'; n: number };

/** Everything a browser needs to join a match that may already be running. */
export interface MatchStart {
  t: 'start';
  seed: number;
  map: MapId;
  sky: Sky;
  mode: Mode;
  tick: number;
  limit: number;
  /** The player's seat. */
  you: number;
  team: Team;
  /** Ids of broken solids. */
  broken: number[];
  buildings: [number, number][];
  wrecks: WreckInfo[];
  smokes: SmokeInfo[];
  /** Whether each supply point is stocked. */
  supplies: boolean[];
  seats: SeatInfo[];
  score: [number, number];
  destroyed: number;
  /** Command sites whose tank is gone. */
  sites: number[];
  /** How each streetcar moves. */
  trams: Run[];
  goal: Goal;
  stage: Stage;
}

export type ServerMessage =
  | { t: 'welcome'; id: number; token: string; name: string }
  | { t: 'lobbies'; list: LobbySummary[] }
  | { t: 'lobby'; code: string; private: boolean; seed: number; map: MapId; sky: Sky; mode: Mode; goal: Goal; host: number; you: number; playing: boolean; members: LobbyMember[] }
  | { t: 'left'; reason: string }
  | { t: 'error'; text: string }
  | { t: 'lag'; n: number }
  | MatchStart
  | { t: 'ev'; tick: number; e: GameEvent[] };

class Writer {
  readonly view = new DataView(new ArrayBuffer(16384));
  at = 0;
  u8(v: number): void {
    this.view.setUint8(this.at, v);
    this.at += 1;
  }
  u16(v: number): void {
    this.view.setUint16(this.at, v);
    this.at += 2;
  }
  i16(v: number): void {
    this.view.setInt16(this.at, clamp(Math.round(v), -32768, 32767));
    this.at += 2;
  }
  u32(v: number): void {
    this.view.setUint32(this.at, v);
    this.at += 4;
  }
  f32(v: number): void {
    this.view.setFloat32(this.at, v);
    this.at += 4;
  }
  take(): ArrayBuffer {
    const out = this.view.buffer.slice(0, this.at) as ArrayBuffer;
    this.at = 0;
    return out;
  }
}

class Reader {
  readonly view: DataView;
  at = 0;
  constructor(data: ArrayBuffer) {
    this.view = new DataView(data);
  }
  u8(): number {
    return this.view.getUint8(this.at++);
  }
  u16(): number {
    this.at += 2;
    return this.view.getUint16(this.at - 2);
  }
  i16(): number {
    this.at += 2;
    return this.view.getInt16(this.at - 2);
  }
  u32(): number {
    this.at += 4;
    return this.view.getUint32(this.at - 4);
  }
  f32(): number {
    this.at += 4;
    return this.view.getFloat32(this.at - 4);
  }
}

const w = new Writer();
const packAngle = (a: number): number => Math.round((a / TAU) * 65536) & 65535;
const unpackAngle = (v: number): number => ((v > 32767 ? v - 65536 : v) / 65536) * TAU;

// ---- controls ----

export function encodeInput(f: InputFrame): ArrayBuffer {
  w.at = 0;
  w.u8(MSG_INPUT);
  w.u32(f.seq);
  w.u32(Math.max(0, Math.round(f.seen)));
  w.u32(f.buttons);
  w.u16(packAngle(f.aimYaw));
  w.i16(f.aimPitch * 20000);
  return w.take();
}

/** Returns null for anything that is not a well formed control message. */
export function decodeInput(data: ArrayBuffer): InputFrame | null {
  if (data.byteLength !== 17) return null;
  const r = new Reader(data);
  if (r.u8() !== MSG_INPUT) return null;
  return { seq: r.u32(), seen: r.u32(), buttons: r.u32() & BTN_MASK, aimYaw: unpackAngle(r.u16()), aimPitch: clamp(r.i16() / 20000, -1.4, 1.4) };
}

/** Rounds the aim as the wire does, so that prediction uses the same numbers as the server. */
export function roundAim(f: InputFrame): InputFrame {
  return { ...f, aimYaw: unpackAngle(packAngle(f.aimYaw)), aimPitch: Math.round(f.aimPitch * 20000) / 20000 };
}

// ---- state ----

export const Flag = { Lights: 1, Mg: 2, Quiet: 4, Dormant: 8, Protected: 16, Surging: 32 } as const;

/** Another tank as the browser sees it. */
export interface TankView {
  id: number;
  cls: number;
  team: Team;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  turret: number;
  gun: number;
  v: number;
  hp: number;
  flags: number;
  parts: number;
  cloak: number;
}

/** A place on the minimap where something was noticed. */
export interface Contact {
  x: number;
  z: number;
  team: Team;
  cls: number;
  /** False when it was only heard. */
  seen: boolean;
}

export interface OwnState {
  body: Body;
  arms: Arms;
  hp: number;
  protect: number;
  burning: boolean;
}

export interface StateMessage {
  tick: number;
  /** Last control frame the match has used. */
  ack: number;
  /** Tank the camera follows: the player's own, or a team mate's while waiting. */
  focus: number;
  /** Seconds until the player returns, or 0. */
  respawn: number;
  sudden: boolean;
  own: OwnState | null;
  tanks: TankView[];
  contacts: Contact[] | null;
}

/** Whole-number form of a tank, which is what gets compared and sent. */
export type Packed = number[];

export function packTank(t: TankView): Packed {
  return [
    (t.cls << 4) | t.team, Math.round(t.x * 64), Math.round(t.z * 64), Math.round(t.y * 128), packAngle(t.yaw), Math.round(t.pitch * 8000), Math.round(t.roll * 8000),
    packAngle(t.turret), Math.round(t.gun * 8000), Math.round(t.v * 256), Math.round(clamp(t.hp, 0, 1) * 255), t.flags, t.parts, Math.round(t.cloak * 255),
  ];
}

const WIDE = [false, true, true, true, true, true, true, true, true, true, false, false, false, false];
const FIELDS = WIDE.length;

function unpackTank(id: number, p: Packed): TankView {
  return {
    id, cls: p[0]! >> 4, team: (p[0]! & 15) as Team, x: p[1]! / 64, z: p[2]! / 64, y: p[3]! / 128, yaw: unpackAngle(p[4]! & 65535), pitch: p[5]! / 8000, roll: p[6]! / 8000,
    turret: unpackAngle(p[7]! & 65535), gun: p[8]! / 8000, v: p[9]! / 256, hp: p[10]! / 255, flags: p[11]!, parts: p[12]!, cloak: p[13]! / 255,
  };
}

const BODY_FLOATS = ['x', 'y', 'z', 'yaw', 'v', 'slip', 'w', 'vy', 'pitch', 'roll', 'pitchV', 'rollV', 'turret', 'turretV', 'gun', 'heat', 'press', 'bloom'] as const;
const ARMS_FLOATS = ['reload', 'smokeWait', 'mgHeat', 'mgWait', 'repair', 'repairWait'] as const;

export interface StateInput {
  tick: number;
  ack: number;
  focus: number;
  respawn: number;
  sudden: boolean;
  own: OwnState | null;
  tanks: { id: number; packed: Packed }[];
  contacts: Contact[] | null;
}

/**
 * Writes one update. `last` holds what this browser already knows and is updated, so
 * only changed values are sent. That is safe because messages arrive in order.
 */
export function encodeState(s: StateInput, last: Map<number, Packed>): ArrayBuffer {
  w.at = 0;
  w.u8(MSG_STATE);
  w.u32(s.tick);
  w.u32(s.ack);
  w.u16(s.focus < 0 ? 65535 : s.focus & 65535);
  w.u8(Math.ceil(clamp(s.respawn, 0, 60)));
  w.u8((s.own ? 1 : 0) | (s.contacts ? 2 : 0) | (s.sudden ? 4 : 0) | (s.own?.burning ? 8 : 0) | (s.own?.body.hot ? 16 : 0) | (s.own?.arms.mgHot ? 32 : 0));
  if (s.own) {
    const { body, arms } = s.own;
    for (const k of BODY_FLOATS) w.f32(body[k]);
    for (const k of ARMS_FLOATS) w.f32(arms[k]);
    w.u8(body.cls);
    w.u8(body.parts);
    w.u8(arms.type);
    w.u8(arms.ap);
    w.u8(arms.he);
    w.u8(arms.smoke);
    w.u8(arms.mends);
    w.u16(Math.max(0, Math.ceil(s.own.hp)));
    w.u8(Math.ceil(s.own.protect * 10));
  }
  w.u8(s.tanks.length);
  const listed = new Set<number>();
  for (const { id, packed } of s.tanks) {
    listed.add(id);
    const old = last.get(id);
    let mask = 0;
    for (let i = 0; i < FIELDS; i++) if (!old || old[i] !== packed[i]) mask |= 1 << i;
    w.u16(id & 65535);
    w.u16(mask);
    for (let i = 0; i < FIELDS; i++) {
      if (!(mask & (1 << i))) continue;
      if (WIDE[i]) w.u16(packed[i]! & 65535);
      else w.u8(packed[i]! & 255);
    }
    last.set(id, packed);
  }
  for (const id of last.keys()) if (!listed.has(id)) last.delete(id);
  if (s.contacts) {
    w.u8(s.contacts.length);
    for (const c of s.contacts) {
      w.i16(c.x);
      w.i16(c.z);
      w.u8((c.cls << 4) | (c.team << 1) | (c.seen ? 1 : 0));
    }
  }
  return w.take();
}

const SIGNED = new Set([1, 2, 3, 5, 6, 8, 9]);

/** Reads one update. `last` is the browser's copy of what it was told before. */
export function decodeState(data: ArrayBuffer, last: Map<number, Packed>): StateMessage | null {
  const r = new Reader(data);
  if (r.u8() !== MSG_STATE) return null;
  const tick = r.u32();
  const ack = r.u32();
  const focus = r.u16();
  const respawn = r.u8();
  const bits = r.u8();
  let own: OwnState | null = null;
  if (bits & 1) {
    const body = {} as Body;
    const arms = {} as Arms;
    for (const k of BODY_FLOATS) body[k] = r.f32();
    for (const k of ARMS_FLOATS) arms[k] = r.f32();
    body.cls = r.u8() as Body['cls'];
    body.parts = r.u8();
    body.hot = (bits & 16) !== 0;
    arms.type = r.u8() as Arms['type'];
    arms.ap = r.u8();
    arms.he = r.u8();
    arms.smoke = r.u8();
    arms.mends = r.u8();
    arms.mgHot = (bits & 32) !== 0;
    own = { body, arms, hp: r.u16(), protect: r.u8() / 10, burning: (bits & 8) !== 0 };
  }
  const tanks: TankView[] = [];
  const listed = new Set<number>();
  for (let n = r.u8(); n > 0; n--) {
    const id = r.u16();
    const mask = r.u16();
    const packed = last.get(id)?.slice() ?? new Array<number>(FIELDS).fill(0);
    for (let i = 0; i < FIELDS; i++) {
      if (!(mask & (1 << i))) continue;
      const v = WIDE[i] ? r.u16() : r.u8();
      packed[i] = SIGNED.has(i) && v > 32767 ? v - 65536 : v;
    }
    last.set(id, packed);
    listed.add(id);
    tanks.push(unpackTank(id, packed));
  }
  for (const id of last.keys()) if (!listed.has(id)) last.delete(id);
  let contacts: Contact[] | null = null;
  if (bits & 2) {
    contacts = [];
    for (let n = r.u8(); n > 0; n--) {
      const x = r.i16();
      const z = r.i16();
      const b = r.u8();
      contacts.push({ x, z, team: ((b >> 1) & 7) as Team, cls: b >> 4, seen: (b & 1) !== 0 });
    }
  }
  return { tick, ack, focus: focus === 65535 ? -1 : focus, respawn, sudden: (bits & 4) !== 0, own, tanks, contacts };
}
