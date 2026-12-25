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

export const TankClass = { Player: 0, Drifter: 1, Hound: 2, Sleeper: 3, Stalker: 4, Command: 5, Leopard: 6, T72: 7, Challenger: 8, Sherman: 9 } as const;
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
  /** Weight in tonnes. */
  mass: number;
  /** Shells that fit on board. */
  ap: number;
  he: number;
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
  // The tanks that players drive. Size, weight, turret speed, shells on board and loading time are
  // those of the real tanks. Speeds are those off the road, and armour and penetration are about a third
  // of the real figures. The Sherman's gun and armour are kinder than that, or it could hurt nothing.
  {
    name: 'M1A1 Abrams', hp: 1000, mass: 57, ap: 26, he: 14, hx: 1.83, hz: 3.95, hullH: 1.45, thx: 1.55, thz: 2, turretTop: 2.44, turretZ: -0.1,
    gunY: 1.89, gunLen: 5.75, maxFwd: 14, maxRev: 5.5, accel: 4.6, turn: 0.78, turretRate: 0.7, gunRate: 0.5,
    gunMin: -0.17, gunMax: 0.35, reload: 5, spread: 0.0038, settle: 1.6, damageMul: 1, penMul: 1,
    armour: { front: 150, side: 80, rear: 38, turretFront: 180, turretSide: 95, turretRear: 45 },
  },
  {
    name: 'Drifter', hp: 620, mass: 47.8, ap: 24, he: 14, hx: 1.7, hz: 3.4, hullH: 1.4, thx: 1.2, thz: 1.5, turretTop: 2.35, turretZ: 0,
    gunY: 1.85, gunLen: 4.4, maxFwd: 8.5, maxRev: 4, accel: 3.2, turn: 0.6, turretRate: 0.5, gunRate: 0.35,
    gunMin: -0.14, gunMax: 0.35, reload: 6.4, spread: 0.0046, settle: 2.2, damageMul: 0.52, penMul: 0.85,
    armour: { front: 115, side: 62, rear: 32, turretFront: 130, turretSide: 70, turretRear: 35 },
  },
  {
    name: 'Hound', hp: 340, mass: 28.8, ap: 24, he: 14, hx: 1.45, hz: 2.8, hullH: 1.2, thx: 0.95, thz: 1.2, turretTop: 1.95, turretZ: -0.1,
    gunY: 1.58, gunLen: 3.2, maxFwd: 17, maxRev: 8, accel: 7, turn: 1.25, turretRate: 0.95, gunRate: 0.6,
    gunMin: -0.14, gunMax: 0.35, reload: 4.2, spread: 0.0052, settle: 1.3, damageMul: 0.28, penMul: 0.5,
    armour: { front: 60, side: 34, rear: 20, turretFront: 65, turretSide: 38, turretRear: 22 },
  },
  {
    name: 'Sleeper', hp: 1250, mass: 73.7, ap: 24, he: 14, hx: 1.95, hz: 4, hullH: 1.6, thx: 1.5, thz: 2, turretTop: 2.75, turretZ: -0.2,
    gunY: 2.1, gunLen: 6.2, maxFwd: 5.5, maxRev: 2.8, accel: 2, turn: 0.38, turretRate: 0.3, gunRate: 0.25,
    gunMin: -0.12, gunMax: 0.32, reload: 9, spread: 0.0032, settle: 2.6, damageMul: 1.05, penMul: 1.1,
    armour: { front: 190, side: 100, rear: 48, turretFront: 210, turretSide: 110, turretRear: 55 },
  },
  {
    name: 'Stalker', hp: 480, mass: 37.4, ap: 24, he: 14, hx: 1.6, hz: 3.3, hullH: 1.2, thx: 1.1, thz: 1.5, turretTop: 1.95, turretZ: -0.1,
    gunY: 1.6, gunLen: 4.6, maxFwd: 18, maxRev: 7, accel: 8, turn: 1.1, turretRate: 0.8, gunRate: 0.5,
    gunMin: -0.14, gunMax: 0.35, reload: 7.5, spread: 0.004, settle: 1.7, damageMul: 0.8, penMul: 0.95,
    armour: { front: 80, side: 45, rear: 25, turretFront: 85, turretSide: 50, turretRear: 28 },
  },
  {
    name: 'Command', hp: 2300, mass: 88.5, ap: 24, he: 14, hx: 2.05, hz: 4.3, hullH: 1.7, thx: 1.6, thz: 2.2, turretTop: 3, turretZ: -0.25,
    gunY: 2.25, gunLen: 6.4, maxFwd: 8, maxRev: 4, accel: 2.8, turn: 0.5, turretRate: 0.42, gunRate: 0.3,
    gunMin: -0.12, gunMax: 0.34, reload: 7, spread: 0.0036, settle: 2.2, damageMul: 0.95, penMul: 1.05,
    armour: { front: 200, side: 105, rear: 52, turretFront: 220, turretSide: 120, turretRear: 60 },
  },
  {
    name: 'Leopard 2A6', hp: 980, mass: 62.3, ap: 28, he: 14, hx: 1.87, hz: 3.86, hullH: 1.5, thx: 1.5, thz: 2, turretTop: 2.64, turretZ: -0.1,
    gunY: 2, gunLen: 6.9, maxFwd: 13.6, maxRev: 6, accel: 4.2, turn: 0.74, turretRate: 0.7, gunRate: 0.5,
    gunMin: -0.16, gunMax: 0.35, reload: 5.6, spread: 0.0034, settle: 1.7, damageMul: 1.02, penMul: 1.16,
    armour: { front: 150, side: 70, rear: 36, turretFront: 195, turretSide: 85, turretRear: 42 },
  },
  {
    name: 'T-72B', hp: 920, mass: 44.5, ap: 24, he: 15, hx: 1.79, hz: 3.43, hullH: 1.25, thx: 1.3, thz: 1.4, turretTop: 2.23, turretZ: 0.1,
    gunY: 1.66, gunLen: 6.1, maxFwd: 12.2, maxRev: 1.9, accel: 3.6, turn: 0.72, turretRate: 0.38, gunRate: 0.4,
    gunMin: -0.1, gunMax: 0.24, reload: 6.5, spread: 0.0044, settle: 1.9, damageMul: 1.2, penMul: 0.95,
    armour: { front: 160, side: 70, rear: 36, turretFront: 185, turretSide: 90, turretRear: 40 },
  },
  {
    name: 'Challenger 2', hp: 1150, mass: 64, ap: 31, he: 16, hx: 1.9, hz: 4.1, hullH: 1.45, thx: 1.55, thz: 2.05, turretTop: 2.49, turretZ: -0.1,
    gunY: 1.92, gunLen: 6.6, maxFwd: 11.2, maxRev: 5, accel: 3.3, turn: 0.66, turretRate: 0.7, gunRate: 0.5,
    gunMin: -0.17, gunMax: 0.35, reload: 5.8, spread: 0.0032, settle: 1.6, damageMul: 1.02, penMul: 1.05,
    armour: { front: 165, side: 85, rear: 40, turretFront: 215, turretSide: 105, turretRear: 48 },
  },
  {
    name: 'M4A3E8 Sherman', hp: 850, mass: 33.7, ap: 45, he: 26, hx: 1.5, hz: 3.1, hullH: 1.9, thx: 1.15, thz: 1.5, turretTop: 2.9, turretZ: 0.2,
    gunY: 2.3, gunLen: 4.5, maxFwd: 10.5, maxRev: 2.6, accel: 3, turn: 0.85, turretRate: 0.42, gunRate: 0.5,
    gunMin: -0.17, gunMax: 0.38, reload: 3.4, spread: 0.0046, settle: 1.8, damageMul: 0.75, penMul: 0.66,
    armour: { front: 80, side: 42, rear: 30, turretFront: 90, turretSide: 50, turretRear: 40 },
  },
];

/** What players can drive, in the order of the menu. */
export const DRIVABLE: readonly TankClass[] = [TankClass.Player, TankClass.Leopard, TankClass.T72, TankClass.Challenger, TankClass.Sherman];

/** A tank that players can drive. Anything unknown becomes the first one. */
export const tankOf = (v: unknown): TankClass => DRIVABLE.find((c) => c === v) ?? TankClass.Player;

export const START_SMOKE = 3;

/** Largest distance, in metres, that a shell can still be compensated for a slow connection, as ticks. */
export const MAX_REWIND_TICKS = 11;
