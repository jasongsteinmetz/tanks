// What a map is made of: the kinds of things that stand on it and how they behave.
// Kinds say how a thing breaks and blocks. Each map gives them its own look.

/** Half the side of every map, in metres. */
export const HALF = 292;

export const Kind = {
  Mass: 0, // building that cannot be levelled
  Collapse: 1, // building that comes down in stages
  Brick: 2,
  Glass: 3,
  Metal: 4,
  Column: 5,
  Car: 6,
  Van: 7,
  Police: 8,
  Bus: 9,
  Tanker: 10,
  Lamp: 11,
  Signal: 12,
  Tree: 13,
  Fence: 14,
  Shelter: 15,
  Sign: 16,
  Pump: 17,
  Freight: 18,
  Container: 19,
  Parapet: 20,
  Pillar: 21,
  Barrier: 22,
  Edge: 23, // ruins or forest at the limit of the map
  Plank: 24, // wooden wall of a barn
  Sandbag: 25,
  Hedgehog: 26, // steel beams that stop a tank until they are shot away
  Hay: 27,
  Cart: 28,
} as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

interface KindRule {
  /** Speed in m/s at which a tank breaks it. Infinity means never. */
  crush: number;
  /** Share of the tank's speed lost when it breaks. */
  drag: number;
  hp: number;
}

const never = Infinity;
export const RULES: readonly KindRule[] = [
  { crush: never, drag: 1, hp: never },
  { crush: never, drag: 1, hp: 900 },
  { crush: 2.4, drag: 0.3, hp: 90 },
  { crush: 1, drag: 0.1, hp: 20 },
  { crush: 2, drag: 0.22, hp: 70 },
  { crush: 4.5, drag: 0.4, hp: 220 },
  { crush: 0.8, drag: 0.2, hp: 60 },
  { crush: 1.2, drag: 0.28, hp: 80 },
  { crush: 0.8, drag: 0.2, hp: 60 },
  { crush: 5, drag: 0.6, hp: 260 },
  { crush: 6, drag: 0.6, hp: 90 },
  { crush: 0.8, drag: 0.05, hp: 25 },
  { crush: 0.8, drag: 0.05, hp: 25 },
  { crush: 1.8, drag: 0.12, hp: 60 },
  { crush: 0.4, drag: 0.02, hp: 10 },
  { crush: 0.8, drag: 0.06, hp: 20 },
  { crush: 0.8, drag: 0.05, hp: 20 },
  { crush: 1, drag: 0.06, hp: 15 },
  { crush: never, drag: 1, hp: never },
  { crush: never, drag: 1, hp: 600 },
  { crush: never, drag: 1, hp: never },
  { crush: never, drag: 1, hp: never },
  { crush: 3.2, drag: 0.3, hp: 160 },
  { crush: never, drag: 1, hp: never },
  { crush: 1.7, drag: 0.18, hp: 60 },
  { crush: 2.2, drag: 0.3, hp: 150 },
  { crush: never, drag: 1, hp: 240 },
  { crush: 1.2, drag: 0.2, hp: 60 },
  { crush: 0.6, drag: 0.08, hp: 25 },
];

/** Upright box that blocks tanks and shells until its state says it is broken. */
export interface Solid {
  id: number;
  kind: Kind;
  x: number;
  z: number;
  hx: number;
  hz: number;
  yaw: number;
  sin: number;
  cos: number;
  y0: number;
  y1: number;
  /** Building it belongs to, or -1. */
  building: number;
  /** Picks colours and shapes in the browser. */
  variant: number;
}

export const Style = {
  Tower: 0, Apartment: 1, Shop: 2, Warehouse: 3, Garage: 4, House: 5, Office: 6, Station: 7,
  // The village has its own.
  Cottage: 8, Townhouse: 9, Barn: 10, Hall: 11, Inn: 12, Church: 13, Steeple: 14, Mill: 15, Halt: 16,
  // The desert: mud-brick houses, tin sheds, concrete blocks, aircraft shelters, oil tanks and water towers.
  Adobe: 17, Shed: 18, Block: 19, Bunker: 20, Silo: 21, Watertower: 22,
} as const;
export type Style = (typeof Style)[keyof typeof Style];

/** Tall and narrow ones fall over to one side, the way that the map gives them. */
export const topples = (style: Style): boolean => style === Style.Steeple || style === Style.Watertower;

export interface Building {
  id: number;
  style: Style;
  x: number;
  z: number;
  /** Half its width and depth, before it is turned. */
  hx: number;
  hz: number;
  yaw: number;
  sin: number;
  cos: number;
  y: number;
  /** Height of the whole and of its walls. */
  h: number;
  eaves: number;
  /** True when a tank can drive through it. */
  hollow: boolean;
  /** Range of its solids. */
  first: number;
  count: number;
  /** Side with the shop front: 0 +z, 1 +x, 2 -z, 3 -x. */
  front: number;
  /** Number of a house that is drawn after a real one, or 0. */
  look?: number;
  seed: number;
  /** Mound that appears after it collapses, or -1. */
  mound: number;
  /** What the war did to it before the match: 0 little, 1 holes in the roof, 2 burnt out without a roof. */
  wear: 0 | 1 | 2;
}

/** Raised rubble that tanks can climb. */
export interface Mound {
  x: number;
  z: number;
  hx: number;
  hz: number;
  sin: number;
  cos: number;
  h: number;
  /** Appears when this building collapses. -1 means it is always there. */
  building: number;
}

/** Drivable deck above the ground. Its height runs from ya at z0 to yb at z1. */
export interface Deck {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  ya: number;
  yb: number;
}

/** Straight street. */
export interface Road {
  /** True when it runs along z. */
  vertical: boolean;
  at: number;
  half: number;
  from: number;
  to: number;
}

/** Winding street or railway line through points. */
export interface Path {
  surface: 'cobble' | 'dirt' | 'rail' | 'asphalt';
  half: number;
  /** Points along the middle, about three metres apart. */
  points: readonly (readonly [number, number])[];
}

/** Turned rectangle of ground with its own cover. */
export interface Patch {
  cover: 'square' | 'yard' | 'plough' | 'stubble' | 'orchard' | 'wood' | 'grave' | 'runway' | 'pad' | 'oil' | 'salt';
  x: number;
  z: number;
  hx: number;
  hz: number;
  yaw: number;
  sin: number;
  cos: number;
}

/** Shell hole. The ground already has its shape. */
export interface Hole {
  x: number;
  z: number;
  r: number;
}

export interface Spot {
  x: number;
  z: number;
  yaw: number;
}

export interface SupplySpot {
  x: number;
  z: number;
  /** 0 ammunition, 1 repair. */
  type: 0 | 1;
}

export interface FirePoint {
  x: number;
  z: number;
  size: number;
}

export type Zone = 'H' | 'A' | 'C' | 'D' | 'X' | 'G' | 'K' | 'W' | 'R' | 'P' | 'p';

export interface Block {
  zone: Zone;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

interface Box {
  x: number;
  z: number;
  hx: number;
  hz: number;
  sin: number;
  cos: number;
}

/** True when two turned rectangles leave at least `gap` metres between them. */
export function apart(a: Box, b: Box, gap: number): boolean {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  const c = Math.abs(a.cos * b.cos + a.sin * b.sin);
  const s = Math.abs(a.sin * b.cos - a.cos * b.sin);
  return Math.abs(dx * a.cos - dz * a.sin) > a.hx + b.hx * c + b.hz * s + gap || Math.abs(dx * a.sin + dz * a.cos) > a.hz + b.hx * s + b.hz * c + gap
    || Math.abs(dx * b.cos - dz * b.sin) > b.hx + a.hx * c + a.hz * s + gap || Math.abs(dx * b.sin + dz * b.cos) > b.hz + a.hx * s + a.hz * c + gap;
}

/** True when a point lies on a turned rectangle, grown by `pad` on every side. */
export function within(b: Box, x: number, z: number, pad = 0): boolean {
  const dx = x - b.x;
  const dz = z - b.z;
  return Math.abs(dx * b.cos - dz * b.sin) < b.hx + pad && Math.abs(dx * b.sin + dz * b.cos) < b.hz + pad;
}
