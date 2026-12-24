// Cover for open ground. Fields, deserts and airfields give a tank nothing to hide behind, so banks of
// earth, containers, parked trucks and trees are put where no house is close. Runways and streets stay free.

import { hashInt, Rng } from '../shared/math.ts';
import { type AirfieldData, fillRing, type HouseData, type P, points } from '../shared/place.ts';
import { Kind } from '../shared/world.ts';

/** Metres within which a house counts as cover. */
const NEAR = 45;
/** From this share of open ground on, a map gets cover of its own. */
const OPEN = 0.45;
/** Metres between two pieces of cover. */
const STEP = 66;
const CELL = 4;

interface Sketch {
  half: number;
  houses: readonly HouseData[];
  waters: readonly (readonly number[])[];
  streets: readonly { half: number; at: readonly number[] }[];
  parking: readonly (readonly number[])[];
  trees: readonly number[];
  airfield?: AirfieldData;
}

export interface Cover {
  /** Ends, half width and height of banks in decimetres. */
  banks: number[][];
  /** Kind, place in decimetres and angle in 1/1024. */
  stores: number[][];
  /** Places in decimetres. */
  trees: number[];
}

/** Deserts, where the ground is sand and stone. Only rough. */
export function dry(lat: number, lon: number): boolean {
  const inside = (a0: number, a1: number, o0: number, o1: number): boolean => lat > a0 && lat < a1 && lon > o0 && lon < o1;
  return inside(31, 39.5, -116.5, -103) || inside(34.5, 37.5, -118.4, -116.4) || inside(26, 31, -115, -102)
    || inside(15, 31.2, -17, 36) || inside(31, 34, 36.5, 48) || inside(13, 31.2, 36, 60) || inside(29, 35, 52, 62) || inside(37.5, 45, 52, 67) || inside(23, 29, 67, 73)
    || inside(37.5, 45, 77, 108) || inside(-31, -19, 118, 142) || inside(-29, -17, -71, -68.5) || inside(-28, -17, 12, 17);
}

const dm = (v: number): number => Math.round(v * 10);

/** Null for a map with enough houses. */
export function coverFor(d: Sketch, bare: boolean): Cover | null {
  const { half } = d;
  const walls = d.houses.filter((h) => !h.far && h.tall > 24).flatMap((h) => h.boxes.map((b) => ({ x: b[0]! / 10, z: b[1]! / 10, r: Math.min(b[2]!, b[3]!) / 10 })));
  const away = (x: number, z: number): number => walls.reduce((m, w) => Math.min(m, Math.hypot(w.x - x, w.z - z) - w.r), Infinity);
  let [open, all] = [0, 0];
  for (let x = -half + 15; x < half; x += 30) for (let z = -half + 15; z < half; z += 30) {
    all++;
    if (away(x, z) > NEAR) open++;
  }
  if (open / all < OPEN) return null;

  // What is taken already: 1 for good, 2 for the parking areas of an airfield.
  const side = Math.round((half * 2) / CELL) + 1;
  const taken = new Uint8Array(side * side);
  const stamp = (line: readonly P[], wide: number): void => {
    for (let i = 0; i < line.length; i++) {
      const [a, b] = [line[Math.max(0, i - 1)]!, line[i]!];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / CELL));
      for (let k = 1; k <= n; k++) {
        const [x, z] = [a[0] + ((b[0] - a[0]) * k) / n + half, a[1] + ((b[1] - a[1]) * k) / n + half];
        for (let j = Math.max(0, Math.ceil((z - wide) / CELL)); j <= Math.min(side - 1, (z + wide) / CELL); j++) {
          for (let m = Math.max(0, Math.ceil((x - wide) / CELL)); m <= Math.min(side - 1, (x + wide) / CELL); m++) if (Math.hypot(m * CELL - x, j * CELL - z) <= wide) taken[j * side + m] = 1;
        }
      }
    }
  };
  for (const a of d.airfield?.aprons ?? []) fillRing(points(a), half, CELL, (i, j) => (taken[j * side + i] = 2));
  for (const s of [...d.streets, ...(d.airfield?.strips ?? [])]) stamp(points(s.at), s.half / 10 + 2);
  for (const p of d.parking) stamp(points(p), 9);
  for (const ring of [...d.waters, ...d.houses.map((h) => h.outline)]) {
    const line = points(ring);
    fillRing(line, half, CELL, (i, j) => (taken[j * side + i] = 1));
    stamp([...line, line[0]!], 5);
  }
  for (const p of points(d.trees)) stamp([p], 2);
  /** The most that is in the way around a spot. */
  const around = (x: number, z: number, r: number): number => {
    if (Math.max(Math.abs(x), Math.abs(z)) > half - 14) return 1;
    let found = 0;
    for (let a = -r; a <= r; a += CELL) for (let b = -r; b <= r; b += CELL) {
      const v = taken[Math.round((z + b + half) / CELL) * side + Math.round((x + a + half) / CELL)]!;
      if (v === 1) return 1;
      found = Math.max(found, v);
    }
    return found;
  };

  const out: Cover = { banks: [], stores: [], trees: [] };
  const r = new Rng(hashInt(dm(half), 611));
  const store = (kind: Kind, x: number, z: number, yaw: number): void => void out.stores.push([kind, dm(x), dm(z), Math.round(yaw * 1024)]);
  for (let gx = -half + STEP / 2; gx < half; gx += STEP) for (let gz = -half + STEP / 2; gz < half; gz += STEP) {
    // A few tries for each square, so that a street through its middle does not leave it empty.
    for (let k = 0; k < 4; k++) {
      const [x, z] = [gx + r.range(-1, 1) * STEP * 0.36, gz + r.range(-1, 1) * STEP * 0.36];
      const yaw = r.range(0, Math.PI);
      const roll = r.next();
      const [dx, dz] = [Math.sin(yaw), Math.cos(yaw)];
      if (away(x, z) < 24) break;
      const ground = around(x, z, 8);
      if (ground === 1) continue;
      if (ground === 2 || roll > 0.7) {
        if (roll > 0.88) store(Kind.Tanker, x, z, yaw);
        else {
          store(Kind.Container, x, z, yaw);
          if (roll > 0.5) store(Kind.Container, x + dz * 2.7 + dx * 1.2, z - dx * 2.7 + dz * 1.2, yaw + r.range(-0.08, 0.08));
        }
      } else if (!bare && roll > 0.5) {
        for (let i = 0; i < 4; i++) out.trees.push(dm(x + r.range(-7, 7)), dm(z + r.range(-7, 7)));
      } else {
        const long = r.range(9, 15);
        const ends = [x - dx * long, z - dz * long, x + dx * long, z + dz * long] as const;
        if (around(ends[0], ends[1], 8) || around(ends[2], ends[3], 8)) continue;
        out.banks.push([...ends, 8, r.range(1.9, 2.5)].map(dm));
      }
      break;
    }
  }
  return out;
}
