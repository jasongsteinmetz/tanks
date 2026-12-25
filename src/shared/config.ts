// Rules and tuning shared by the server, the single-player worker and the browser.

export const TICK_RATE = 40;
export const DT = 1 / TICK_RATE;
/** Ticks between state updates sent to each player. */
export const SNAPSHOT_EVERY = 2;

export const MATCH_SECONDS = 15 * 60;
/** The last part of a versus match, played only when the score is level. */
export const overtimeOf = (limit: number): number => Math.min(90, limit * 0.15);
export const COMMAND_TANKS = 5;
export const VERSUS_TARGET = 3;
export const RESPAWN_SECONDS = 10;
export const PROTECT_SECONDS = 5;
export const RECONNECT_SECONDS = 30;
export const MAX_PLAYERS = 8;
/** Half the side of the largest map, in metres, that has room for no more than that. */
export const LARGE = 403;
/** Tanks of each team in versus. Computers drive those that no player takes. */
export const teamSize = (half: number): number => Math.min(8, Math.max(MAX_PLAYERS / 2, Math.round((MAX_PLAYERS / 2) * half / LARGE)));
export const MAX_COOP = 4;
export const GRAVITY = 9.81;

/** Bits of the held controls that a browser sends each tick. */
export const Btn = {
  Forward: 1,
  Back: 2,
  Left: 4,
  Right: 8,
  Fire: 16,
  Mg: 32,
  Surge: 64,
  Repair: 128,
  Sight: 256,
  Smoke: 512,
  Lights: 1024,
  He: 2048,
  /** Two bits that hold the engine back: 0 full, or 1 to 3 quarters. */
  Quarter: 4096,
  /** Five bits that soften the steering: 0 full, or 1 to 31 parts of 32. */
  Ease: 16384,
} as const;
/** Every bit that means something. */
export const BTN_MASK = 0x7ffff;

export const Mode = { Solo: 0, Coop: 1, Versus: 2 } as const;
export type Mode = (typeof Mode)[keyof typeof Mode];

/** Maps that can be played. Their plans are listed in maps.ts. */
export const MapId = { Village: 0, Desert: 1, Rothenburg: 2, Tampa: 3, Made: 4 } as const;
export type MapId = (typeof MapId)[keyof typeof MapId];
/** Modern cities, with sirens, car alarms and neon light. */
export const modern = (map: MapId): boolean => map === MapId.Tampa || map === MapId.Made;

/** How hard single player is. */
export const Level = { Easy: 0, Normal: 1, Hard: 2 } as const;
export type Level = (typeof Level)[keyof typeof Level];

/**
 * What each level changes. Alone there is only one life, so machines do less harm than online.
 * harm: share of a hit's damage. crowd: machines more or fewer. wait: seconds added before a
 * first shot. gap: least seconds between two shots at one player. pack: how many machines
 * follow the noise of one player. guards: tanks beside each command tank. boss: damage that
 * command tanks take. mend: share of the hull that the first
 * repair gives back. repairs: how often the hull can be repaired in one life. rack: share of
 * the hull that a hit on the ammunition costs. Online that destroys the tank.
 */
export const LEVELS = [
  { harm: 0.05, crowd: -7, wait: 1.4, gap: 7, pack: 1, guards: 1, boss: 4.5, mend: 0.7, repairs: 5, rack: 0.05 },
  { harm: 0.1, crowd: -7, wait: 0.9, gap: 6, pack: 1, guards: 1, boss: 3.6, mend: 0.6, repairs: 4, rack: 0.08 },
  { harm: 0.21, crowd: -5, wait: 0.5, gap: 4.5, pack: 1, guards: 1, boss: 2.8, mend: 0.5, repairs: 4, rack: 0.11 },
] as const;
/** Online the harm depends on the mode and the number of players. */
export const ONLINE = { harm: 1, crowd: 0, wait: 0, gap: 1.7, pack: 5, guards: 2, boss: 1, mend: 0.35, repairs: 3, rack: 1 } as const;

/** Teams. Machines fight everybody else. */
export const Team = { A: 0, B: 1, Machines: 2 } as const;
export type Team = (typeof Team)[keyof typeof Team];

export const TankClass = { Player: 0, Drifter: 1, Hound: 2, Sleeper: 3, Stalker: 4, Command: 5 } as const;
export type TankClass = (typeof TankClass)[keyof typeof TankClass];

export const Shell = { Ap: 0, He: 1 } as const;
export type Shell = (typeof Shell)[keyof typeof Shell];

/** Parts that hits can break, stored as bits. */
export const Part = { TrackL: 1, TrackR: 2, Engine: 4, Turret: 8, Gun: 16, Fire: 32 } as const;

export interface ShellSpec {
  speed: number;
  /** Fraction of real gravity, which keeps the drop slight. */
  drop: number;
  /** Millimetres of armour beaten at zero angle. */
  pen: number;
  damage: number;
  splash: number;
  splashDamage: number;
}

export const SHELLS: readonly ShellSpec[] = [
  { speed: 270, drop: 0.55, pen: 185, damage: 340, splash: 0, splashDamage: 0 },
  { speed: 210, drop: 0.7, pen: 42, damage: 260, splash: 6.5, splashDamage: 150 },
];

export interface Armour {
  front: number;
  side: number;
  rear: number;
  turretFront: number;
  turretSide: number;
  turretRear: number;
}

export interface TankSpec {
  name: string;
  hp: number;
  /** Half width, half length and roof height of the hull. */
  hx: number;
  hz: number;
  hullH: number;
  /** Half sizes, top and forward offset of the turret box. */
  thx: number;
  thz: number;
  turretTop: number;
  turretZ: number;
  gunY: number;
  gunLen: number;
  maxFwd: number;
  maxRev: number;
  accel: number;
  /** Hull turn rate, radians per second. */
  turn: number;
  turretRate: number;
  gunRate: number;
  gunMin: number;
  gunMax: number;
  reload: number;
  /** Aiming circle at rest, as an angle, and seconds in which it shrinks to 37 %. */
  spread: number;
  settle: number;
  /** Multiplies shell damage and penetration. */
  damageMul: number;
  penMul: number;
  armour: Armour;
}

export const SPECS: readonly TankSpec[] = [
  {
    name: 'Player', hp: 1000, hx: 1.8, hz: 3.7, hullH: 1.45, thx: 1.35, thz: 1.75, turretTop: 2.45, turretZ: -0.15,
    gunY: 1.92, gunLen: 5.4, maxFwd: 14, maxRev: 5.5, accel: 4.6, turn: 0.78, turretRate: 0.72, gunRate: 0.5,
    gunMin: -0.16, gunMax: 0.36, reload: 5, spread: 0.0038, settle: 1.6, damageMul: 1, penMul: 1,
    armour: { front: 150, side: 80, rear: 38, turretFront: 175, turretSide: 95, turretRear: 45 },
  },
  {
    name: 'Drifter', hp: 620, hx: 1.7, hz: 3.4, hullH: 1.4, thx: 1.2, thz: 1.5, turretTop: 2.35, turretZ: 0,
    gunY: 1.85, gunLen: 4.4, maxFwd: 8.5, maxRev: 4, accel: 3.2, turn: 0.6, turretRate: 0.5, gunRate: 0.35,
    gunMin: -0.14, gunMax: 0.35, reload: 6.4, spread: 0.0046, settle: 2.2, damageMul: 0.52, penMul: 0.85,
    armour: { front: 115, side: 62, rear: 32, turretFront: 130, turretSide: 70, turretRear: 35 },
  },
  {
    name: 'Hound', hp: 340, hx: 1.45, hz: 2.8, hullH: 1.2, thx: 0.95, thz: 1.2, turretTop: 1.95, turretZ: -0.1,
    gunY: 1.58, gunLen: 3.2, maxFwd: 17, maxRev: 8, accel: 7, turn: 1.25, turretRate: 0.95, gunRate: 0.6,
    gunMin: -0.14, gunMax: 0.35, reload: 4.2, spread: 0.0052, settle: 1.3, damageMul: 0.28, penMul: 0.5,
    armour: { front: 60, side: 34, rear: 20, turretFront: 65, turretSide: 38, turretRear: 22 },
  },
  {
    name: 'Sleeper', hp: 1250, hx: 1.95, hz: 4, hullH: 1.6, thx: 1.5, thz: 2, turretTop: 2.75, turretZ: -0.2,
    gunY: 2.1, gunLen: 6.2, maxFwd: 5.5, maxRev: 2.8, accel: 2, turn: 0.38, turretRate: 0.3, gunRate: 0.25,
    gunMin: -0.12, gunMax: 0.32, reload: 9, spread: 0.0032, settle: 2.6, damageMul: 1.05, penMul: 1.1,
    armour: { front: 190, side: 100, rear: 48, turretFront: 210, turretSide: 110, turretRear: 55 },
  },
  {
    name: 'Stalker', hp: 480, hx: 1.6, hz: 3.3, hullH: 1.2, thx: 1.1, thz: 1.5, turretTop: 1.95, turretZ: -0.1,
    gunY: 1.6, gunLen: 4.6, maxFwd: 18, maxRev: 7, accel: 8, turn: 1.1, turretRate: 0.8, gunRate: 0.5,
    gunMin: -0.14, gunMax: 0.35, reload: 7.5, spread: 0.004, settle: 1.7, damageMul: 0.8, penMul: 0.95,
    armour: { front: 80, side: 45, rear: 25, turretFront: 85, turretSide: 50, turretRear: 28 },
  },
  {
    name: 'Command', hp: 2300, hx: 2.05, hz: 4.3, hullH: 1.7, thx: 1.6, thz: 2.2, turretTop: 3, turretZ: -0.25,
    gunY: 2.25, gunLen: 6.4, maxFwd: 8, maxRev: 4, accel: 2.8, turn: 0.5, turretRate: 0.42, gunRate: 0.3,
    gunMin: -0.12, gunMax: 0.34, reload: 7, spread: 0.0036, settle: 2.2, damageMul: 0.95, penMul: 1.05,
    armour: { front: 200, side: 105, rear: 52, turretFront: 220, turretSide: 120, turretRear: 60 },
  },
];

export const START_AP = 24;
export const START_HE = 14;
export const MAX_AP = 30;
export const MAX_HE = 18;
export const START_SMOKE = 3;

/** Largest distance, in metres, that a shell can still be compensated for a slow connection, as ticks. */
export const MAX_REWIND_TICKS = 11;
