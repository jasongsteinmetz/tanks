// Things that happen in a match and must reach the players.

import type { Outcome } from './ballistics.ts';
import type { Shell, TankClass, Team } from './config.ts';
import type { FlagDeed, Stage } from './goals.ts';
import type { Run } from './tram.ts';

export const Cause = { Crush: 0, Shell: 1, Blast: 2, Mg: 3, Collapse: 4 } as const;
export type Cause = (typeof Cause)[keyof typeof Cause];

/** What a shell met. */
export const Met = { Ground: 0, Solid: 1, Tank: 2, Wreck: 3, Water: 4 } as const;
export type Met = (typeof Met)[keyof typeof Met];

export interface WreckInfo {
  id: number;
  /** Tank that it was. */
  tank: number;
  cls: TankClass;
  team: Team;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  turret: number;
  /** True when the ammunition blew the turret off. */
  blown: boolean;
}

export interface SmokeInfo {
  id: number;
  x: number;
  y: number;
  z: number;
  r: number;
  /** Tick at which it was thrown. */
  born: number;
}

export interface SeatInfo {
  id: number;
  name: string;
  team: Team;
  human: boolean;
  connected: boolean;
  tank: number;
  kills: number;
  deaths: number;
  shots: number;
  hits: number;
  /** Damage dealt to command tanks. */
  command: number;
  /** Whether the air support can still be called. */
  air: boolean;
}

export type GameEvent =
  | { k: 'shell'; id: number; type: Shell; owner: number; seq: number; x: number; y: number; z: number; vx: number; vy: number; vz: number }
  | { k: 'end'; id: number; owner: number; met: Met; kind: number; x: number; y: number; z: number; nx: number; ny: number; nz: number; type: Shell }
  | { k: 'hit'; target: number; by: number; outcome: Outcome; damage: number; parts: number; x: number; y: number; z: number; fx: number; fz: number }
  | { k: 'break'; id: number; dx: number; dz: number; speed: number; cause: Cause }
  | { k: 'building'; id: number; state: number }
  | { k: 'tram'; n: number; run: Run }
  | { k: 'boom'; x: number; y: number; z: number; size: number }
  | { k: 'smoke'; cloud: SmokeInfo }
  | { k: 'air'; seat: number; team: Team; x: number; z: number; dx: number; dz: number }
  | { k: 'round'; n: number; x: number; y: number; z: number; met: Met; kind: number; nx: number; ny: number; nz: number }
  | { k: 'wreck'; wreck: WreckInfo }
  | { k: 'unwreck'; id: number }
  | { k: 'pushed'; id: number; x: number; y: number; z: number; yaw: number; pitch: number; roll: number }
  | { k: 'kill'; victim: string; victimTeam: Team; cls: TankClass; by: string; byTeam: Team; rack: boolean }
  | { k: 'supply'; id: number; ready: boolean; by: number }
  | { k: 'stage'; stage: Stage }
  /** `team` owns the flag, and `seat` did it, or -1. */
  | { k: 'flag'; does: FlagDeed; team: Team; seat: number; score: [number, number] }
  | { k: 'wake'; id: number; x: number; z: number }
  | { k: 'command'; site: number; team: Team; score: [number, number]; left: number }
  | { k: 'seats'; seats: SeatInfo[] }
  | { k: 'ping'; seat: number; x: number; z: number }
  | { k: 'say'; seat: number; line: number }
  | { k: 'repaired'; id: number }
  | { k: 'over'; winner: Team | -1; reason: string; seats: SeatInfo[] };

export const SAY_LINES = ['Help me', 'Enemy here', 'Attack the command tank', 'Falling back', 'Need cover', 'Thank you'] as const;
