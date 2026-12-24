// The city. The street plan is fixed, so players can learn it, while the seed varies the
// buildings, wrecks, supplies and command tank positions.

import { MapId } from './config.ts';
import { Layout, type Plan } from './layout.ts';
import { clamp, hashInt, noise2, smoothstep } from './math.ts';
import { climate, Time, Weather } from './sky.ts';
import { type Block, type Building, HALF, Kind, type Road, type Spot, Style, type Zone } from './things.ts';

export const RIVER = { z0: 98, z1: 132, bed: -6.5, water: -3.6 } as const;
export const CRATER = { x: -37, z: 15, r: 21, depth: 3.4 } as const;
export const HIGHWAY = { x: 150, half: 8, y: 7 } as const;

const V_ROADS: readonly (readonly [number, number])[] = [[-210, 10], [-140, 6.5], [-70, 11], [-5, 6.5], [60, 10], [150, 10], [245, 8]];
const H_ROADS: readonly (readonly [number, number])[] = [
  [-235, 8], [-160, 7], [-90, 11], [-20, 6.5], [50, 7], [84, 9], [146, 9], [205, 6.5], [262, 8],
];
/** Rows run north to south and columns west to east, matching the gaps between the roads. */
const PLAN: readonly string[] = [
  'HHHPAAWW',
  'HHAACCAP',
  'AACCCGAA',
  'ACDDDCKA',
  'PADXDCAA',
  'pppppppp',
  '........', // river
  'WWWGWWRR',
  'WKWWPWRR',
  'WWPWWWRR',
];
/** Roads that cross the river, by position in V_ROADS. */
const BRIDGES: readonly number[] = [2, 6];

function baseHeight(x: number, z: number): number {
  let h = 0;
  const hill = smoothstep(-130, -262, z) * smoothstep(20, -190, x);
  if (hill > 0) h += hill * (8 + 5 * noise2(x / 70, z / 70, 11));
  const mud = smoothstep(150, 170, x) * smoothstep(140, 160, z);
  if (mud > 0) h += mud * 0.35 * (noise2(x / 9, z / 9, 5) - 0.5);
  const cx = x - CRATER.x;
  const cz = z - CRATER.z;
  const cd = Math.sqrt(cx * cx + cz * cz) / CRATER.r;
  if (cd < 1.5) h += cd < 1 ? -CRATER.depth * (1 - cd * cd) * (1 - 0.25 * cd) + 0.9 * smoothstep(0.6, 1, cd) : 0.9 * (1 - smoothstep(1, 1.5, cd));
  if (z > RIVER.z0 - 1 && z < RIVER.z1 + 1) {
    h = Math.min(h, RIVER.bed * smoothstep(RIVER.z0 - 1, RIVER.z0 + 2, z) * smoothstep(RIVER.z1 + 1, RIVER.z1 - 2, z));
  }
  return h;
}

class CityLayout extends Layout {
  run(): void {
    this.layout();
    this.river();
    this.highway();
    this.edges();
    for (const b of this.w.blocks) this.block(b);
    this.streets();
    this.sites();
  }

  private layout(): void {
    V_ROADS.forEach(([at, half], i) => {
      const cross = BRIDGES.includes(i);
      if (cross) {
        this.w.roads.push({ vertical: true, at, half, from: -HALF, to: HALF });
      } else {
        this.w.roads.push({ vertical: true, at, half, from: -HALF, to: 93 }, { vertical: true, at, half, from: 137, to: HALF });
      }
    });
    for (const [at, half] of H_ROADS) this.w.roads.push({ vertical: false, at, half, from: -HALF, to: HALF });
    const lines = (roads: readonly (readonly [number, number])[]): [number, number][] => {
      const out: [number, number][] = [];
      let from = -HALF + 6;
      for (const [at, half] of roads) {
        out.push([from, at - half]);
        from = at + half;
      }
      out.push([from, HALF - 6]);
      return out;
    };
    const cols = lines(V_ROADS);
    const rows = lines(H_ROADS);
    PLAN.forEach((line, r) => {
      if (line[0] === '.') return;
      cols.forEach(([x0, x1], c) => {
        this.w.blocks.push({ zone: line[c] as Zone, x0: x0 + 3, x1: x1 - 3, z0: rows[r]![0] + 3, z1: rows[r]![1] - 3 });
      });
    });
  }

  private river(): void {
    // Low walls keep tanks out of the water, with gaps where the bridges start.
    const gaps = BRIDGES.map((i) => V_ROADS[i]!);
    for (const z of [RIVER.z0 - 2.5, RIVER.z1 + 2.5]) {
      let from = -HALF;
      for (const [at, half] of [...gaps, [HALF + 1, 1] as const]) {
        for (let x = from; x < at - half - 0.1; x += 12) {
          const end = Math.min(x + 12, at - half);
          this.add(Kind.Parapet, (x + end) / 2, z, (end - x) / 2, 0.4, 1.15);
        }
        from = at + half;
      }
    }
    for (const [at, half] of gaps) {
      this.w.decks.push({ x0: at - half, x1: at + half, z0: RIVER.z0 - 3, z1: RIVER.z1 + 3, ya: 0.02, yb: 0.02 });
      for (const side of [-1, 1]) {
        for (let z = RIVER.z0 - 2.9; z < RIVER.z1 + 2; z += 8) this.add(Kind.Parapet, at + side * (half - 0.35), z + 4, 0.35, 4, 1.2, { y0: 0 });
      }
    }
  }

  private highway(): void {
    const { x, half, y } = HIGHWAY;
    const ramps: [number, number, number, number][] = [[-268, -200, 0, y], [-200, 204, y, y], [204, 272, y, 0]];
    for (const [z0, z1, ya, yb] of ramps) {
      this.w.decks.push({ x0: x - half, x1: x + half, z0, z1, ya: ya + 0.02, yb: yb + 0.02 });
      const flat = ya === yb;
      const step = flat ? 12 : 4;
      for (let z = z0; z < z1 - 0.1; z += step) {
        const top = Math.max(ya + ((yb - ya) * (z - z0)) / (z1 - z0), ya + ((yb - ya) * (z + step - z0)) / (z1 - z0));
        for (const side of [-1, 1]) {
          // Ramp walls reach the ground, so nothing drives into the slope from the side.
          const y0 = flat ? y - 0.9 : -0.5;
          this.add(Kind.Parapet, x + side * (half - 0.3), z + step / 2, 0.3, step / 2, top + 1 - y0, { y0 });
        }
      }
    }
    for (let z = -188; z < 200; z += 22) {
      if (z > RIVER.z0 - 6 && z < RIVER.z1 + 6) continue;
      if (H_ROADS.some(([at, h]) => Math.abs(z - at) < h + 2)) continue;
      for (const side of [-1, 1]) this.add(Kind.Pillar, x + side * 7, z, 0.8, 0.8, y - 0.9);
    }
    // The high ends of the ramps are open underneath, so close them off.
    for (const z of [-200, 204]) this.add(Kind.Pillar, x, z, half, 0.6, y - 0.6);
  }

  private edges(): void {
    for (let a = -HALF; a < HALF; a += 22) {
      const m = a + 11;
      for (const side of [-1, 1]) {
        const h1 = this.rng.range(9, 26);
        const h2 = this.rng.range(9, 26);
        this.add(Kind.Edge, m, side * (HALF + 5), 11.2, 5, h1 + 6, { y0: baseHeight(m, side * HALF) - 6 });
        if (m < RIVER.z0 - 12 || m > RIVER.z1 + 12) this.add(Kind.Edge, side * (HALF + 5), m, 5, 11.2, h2 + 6, { y0: baseHeight(side * HALF, m) - 6 });
      }
    }
    for (const side of [-1, 1]) this.add(Kind.Edge, side * (HALF + 5), (RIVER.z0 + RIVER.z1) / 2, 5, 30, 14, { y0: -8 });
  }

  private building(style: Style, x: number, z: number, hx: number, hz: number, h: number, front: number, form: 'mass' | 'collapse' | 'hollow'): Building {
    const y = this.lowest(x, z, hx, hz);
    const b: Building = {
      id: this.w.buildings.length, style, x, z, hx, hz, yaw: 0, sin: 0, cos: 1, y, h, eaves: Math.min(h, 5), wear: 0, hollow: form === 'hollow',
      first: this.w.solids.length, count: 0, front, seed: this.rng.int(1 << 30), mound: -1,
    };
    this.w.buildings.push(b);
    if (form === 'hollow') this.panels(b);
    else this.add(form === 'mass' ? Kind.Mass : Kind.Collapse, x, z, hx, hz, h + 1, { y0: y - 1, building: b.id });
    if (form !== 'mass') {
      b.mound = this.w.mounds.length;
      this.w.mounds.push({ x, z, hx: hx + 1.5, hz: hz + 1.5, sin: 0, cos: 1, h: clamp(h * 0.13, 0.7, 2.5), building: b.id });
    }
    b.count = this.w.solids.length - b.first;
    return b;
  }

  /** Breakable walls around a building that a tank can enter. */
  private panels(b: Building): void {
    const wall = b.style === Style.Warehouse ? Kind.Metal : Kind.Brick;
    const wallH = Math.min(b.h, 5);
    for (let side = 0; side < 4; side++) {
      const alongX = side % 2 === 0;
      const length = alongX ? b.hx : b.hz;
      const n = Math.max(2, Math.round((length * 2) / 4.4));
      const half = length / n;
      for (let i = 0; i < n; i++) {
        const isFront = side === b.front;
        const doorway = isFront && b.style !== Style.House && i === n >> 1;
        const open = doorway || (b.style === Style.Garage && this.rng.chance(0.45));
        if (open) continue;
        const kind = isFront && (b.style === Style.Shop || b.style === Style.Station) ? Kind.Glass : wall;
        const at = -length + half * (2 * i + 1);
        const out = (side < 2 ? 1 : -1) * ((alongX ? b.hz : b.hx) - 0.2);
        const x = b.x + (alongX ? at : out);
        const z = b.z + (alongX ? out : at);
        this.add(kind, x, z, alongX ? half : 0.2, alongX ? 0.2 : half, wallH + 0.5, { y0: b.y - 0.5, building: b.id });
      }
    }
    if (b.style === Style.Garage || b.style === Style.Warehouse) {
      for (let x = -b.hx + 9; x < b.hx - 5; x += 10) {
        for (let z = -b.hz + 9; z < b.hz - 5; z += 10) this.add(Kind.Column, b.x + x, b.z + z, 0.35, 0.35, wallH, { building: b.id });
      }
    }
  }

  private block(b: Block): void {
    const cx = (b.x0 + b.x1) / 2;
    const cz = (b.z0 + b.z1) / 2;
    const w = b.x1 - b.x0;
    const d = b.z1 - b.z0;
    const r = this.rng;
    switch (b.zone) {
      case 'H':
        this.lots(b, 17, 19, 3, (x, z, lw, ld, front) => {
          if (r.chance(0.2)) return this.trees(x, z, lw, ld, 3);
          this.building(Style.House, x, z, Math.min(lw / 2 - 3, 5.5), Math.min(ld / 2 - 3, 6), r.range(5.5, 7.5), front, 'hollow');
          this.fence(x, z, lw / 2 - 0.4, ld / 2 - 0.4, front);
          if (r.chance(0.6)) this.trees(x, z, lw, ld, 1);
        });
        break;
      case 'A':
        this.lots(b, 25, 25, 7, (x, z, lw, ld, front) => {
          const form = r.chance(0.35) ? 'collapse' : 'mass';
          this.building(Style.Apartment, x, z, lw / 2, ld / 2, form === 'mass' ? r.range(17, 36) : r.range(12, 18), front, form);
        });
        break;
      case 'C':
        this.lots(b, 23, 25, 7, (x, z, lw, ld, front) => {
          const roll = r.next();
          if (roll < 0.5) this.building(Style.Shop, x, z, lw / 2, ld / 2, r.range(5.5, 9), front, 'hollow');
          else if (roll < 0.75) this.building(Style.Office, x, z, lw / 2, ld / 2, r.range(12, 19), front, 'collapse');
          else this.building(Style.Office, x, z, lw / 2, ld / 2, r.range(20, 42), front, 'mass');
        });
        break;
      case 'D':
        this.lots(b, 25, 27, 8, (x, z, lw, ld, front) => {
          const roll = r.next();
          if (roll < 0.38) this.w.mounds.push({ x, z, hx: lw / 2 + 2, hz: ld / 2 + 2, sin: 0, cos: 1, h: r.range(1.8, 2.9), building: -1 });
          else if (roll < 0.55) this.building(Style.Office, x, z, lw / 2, ld / 2, r.range(14, 20), front, 'collapse');
          else this.building(Style.Tower, x, z, lw / 2, ld / 2, r.range(42, 92), front, 'mass');
        });
        break;
      case 'X':
        for (let i = 0; i < 10; i++) {
          const x = r.range(b.x0, b.x1);
          const z = r.range(b.z0, b.z1);
          if (Math.hypot(x - CRATER.x, z - CRATER.z) > CRATER.r + 3) this.add(Kind.Barrier, x, z, 1.6, 0.4, 0.95, { yaw: r.range(0, 3.1) });
        }
        this.w.fires.push({ x: CRATER.x + 4, z: CRATER.z - 3, size: 1.6 });
        break;
      case 'W': {
        const split = w > 60;
        for (const x of split ? [b.x0 + w * 0.25, b.x0 + w * 0.75] : [cx]) {
          const hx = (split ? w / 4 : w / 2) - 5;
          const hz = d / 2 - 5;
          if (hz < 5 || hx < 5) continue;
          this.building(Style.Warehouse, x, cz, hx, hz, r.range(7.5, 10), r.int(4), 'hollow');
        }
        this.containers(b, 3);
        break;
      }
      case 'K':
        this.building(Style.Garage, cx, cz, Math.min(w / 2 - 6, 24), Math.min(d / 2 - 6, 19), 11, 0, 'hollow');
        break;
      case 'G':
        this.station(cx, cz);
        break;
      case 'R':
        this.railYard(b);
        break;
      case 'P':
        this.trees(cx, cz, w, d, Math.round((w * d) / 130));
        break;
      case 'p':
        this.trees(cx, cz, w, Math.max(4, d), 5);
        break;
    }
  }

  /** Splits a block into lots with alleys between them, and walls off some of the alleys. */
  private lots(b: Block, wantW: number, wantD: number, gap: number, fill: (x: number, z: number, w: number, d: number, front: number) => void): void {
    const w = b.x1 - b.x0;
    const d = b.z1 - b.z0;
    const nx = Math.max(1, Math.round((w + gap) / (wantW + gap)));
    const nz = Math.max(1, Math.round((d + gap) / (wantD + gap)));
    const lw = (w - gap * (nx - 1)) / nx;
    const ld = (d - gap * (nz - 1)) / nz;
    if (lw < 8 || ld < 8) return this.trees((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, w, d, 4);
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < nz; j++) {
        // Face the nearest street.
        const front = nz > 1 || nx === 1 ? (j === nz - 1 ? 0 : 2) : i === nx - 1 ? 1 : 3;
        fill(b.x0 + lw / 2 + i * (lw + gap), b.z0 + ld / 2 + j * (ld + gap), lw, ld, front);
      }
    }
    if (gap < 6) return;
    for (let i = 1; i < nx; i++) {
      const x = b.x0 + i * (lw + gap) - gap / 2;
      const z = this.rng.chance(0.5) ? b.z0 + 1.5 : b.z1 - 1.5;
      if (this.rng.chance(0.5)) this.alleyWall(x, z, gap, true);
    }
  }

  private alleyWall(x: number, z: number, gap: number, alongX: boolean): void {
    for (const side of [-1, 1]) {
      const at = (side * gap) / 4;
      this.add(Kind.Brick, x + (alongX ? at : 0), z + (alongX ? 0 : at), alongX ? gap / 4 : 0.2, alongX ? 0.2 : gap / 4, 3);
    }
  }

  private fence(x: number, z: number, hx: number, hz: number, front: number): void {
    for (let side = 0; side < 4; side++) {
      if (side === front || this.rng.chance(0.3)) continue;
      const alongX = side % 2 === 0;
      const sign = side < 2 ? 1 : -1;
      const len = alongX ? hx : hz;
      for (const half of [-1, 1]) {
        const at = (half * len) / 2;
        this.add(Kind.Fence, x + (alongX ? at : sign * hx), z + (alongX ? sign * hz : at), alongX ? len / 2 : 0.08, alongX ? 0.08 : len / 2, 1.5);
      }
    }
  }

  private trees(x: number, z: number, w: number, d: number, n: number): void {
    for (let i = 0; i < n; i++) {
      const tx = x + this.rng.range(-0.46, 0.46) * w;
      const tz = z + this.rng.range(-0.46, 0.46) * d;
      if (this.free(tx, tz, 2)) this.add(Kind.Tree, tx, tz, 0.3, 0.3, this.rng.range(5, 10), { yaw: this.rng.range(0, 6.2) });
    }
  }

  private containers(b: Block, n: number): void {
    for (let i = 0; i < n; i++) {
      const x = this.rng.range(b.x0 + 4, b.x1 - 4);
      const z = this.rng.chance(0.5) ? b.z0 + 1.6 : b.z1 - 1.6;
      if (this.free(x, z, 4)) this.add(Kind.Container, x, z, 3.1, 1.25, 2.6);
    }
  }

  private station(x: number, z: number): void {
    const shopZ = z - 13;
    if (this.free(x, shopZ, 9)) this.building(Style.Station, x, shopZ, 9, 5, 4.5, 0, 'hollow');
    for (const px of [-5, 5]) for (const pz of [-1, 5]) this.add(Kind.Pump, x + px, z + pz, 0.45, 0.8, 1.7);
    this.add(Kind.Tanker, x + 15, z + 3, 1.3, 5, 3.1, { yaw: 0.2 });
    this.add(Kind.Sign, x - 15, z + 9, 0.3, 0.3, 8);
    this.w.supplies.push({ x, z: z + 2, type: 0 }, { x: x - 10, z: z + 2, type: 1 });
  }

  private railYard(b: Block): void {
    for (let x = b.x0 + 4; x < b.x1 - 3; x += 9.5) {
      for (let z = b.z0 + 7; z < b.z1 - 6; z += 14.5) {
        if (this.rng.chance(0.52)) this.add(Kind.Freight, x, z, 1.5, 6.4, 3.8);
      }
    }
  }

  private streets(): void {
    const r = this.rng;
    const crossings = (road: Road): Road[] => this.w.roads.filter((o) => o.vertical !== road.vertical && road.at >= o.from && road.at <= o.to);
    for (const road of this.w.roads) {
      const cross = crossings(road);
      const nearCross = (t: number, pad: number): boolean => cross.some((c) => Math.abs(t - c.at) < c.half + pad);
      const place = (t: number, off: number): [number, number] => (road.vertical ? [road.at + off, t] : [t, road.at + off]);
      const overWater = (t: number): boolean => road.vertical && t > RIVER.z0 - 8 && t < RIVER.z1 + 8;
      const underHighway = road.vertical && road.at === HIGHWAY.x;
      const along = road.vertical ? 0 : Math.PI / 2;

      let side = 1;
      for (let t = road.from + 14; t < road.to - 10; t += 24) {
        side = -side;
        if (nearCross(t, 2) || overWater(t) || underHighway) continue;
        const [x, z] = place(t, side * (road.half + 1));
        if (this.free(x, z, 0.8)) this.add(Kind.Lamp, x, z, 0.14, 0.14, 8, { yaw: along + (side > 0 ? -Math.PI / 2 : Math.PI / 2) });
      }
      for (let t = road.from + 10; t < road.to - 10; t += r.range(7, 19)) {
        if (nearCross(t, 4) || overWater(t) || underHighway) continue;
        if (r.chance(0.3)) continue;
        const roll = r.next();
        const lane = (r.chance(0.5) ? 1 : -1) * (road.half - 1.6 - r.range(0, road.half > 8 ? 3.5 : 0.6));
        const [x, z] = place(t, lane);
        const yaw = along + (r.chance(0.5) ? Math.PI : 0) + r.range(-0.35, 0.35) * (r.chance(0.3) ? 3 : 0.5);
        if (!this.free(x, z, 2.7)) continue;
        if (roll < 0.66) this.add(Kind.Car, x, z, 0.92, 2.25, 1.45, { yaw });
        else if (roll < 0.8) this.add(Kind.Van, x, z, 1.02, 2.7, 2.2, { yaw });
        else if (roll < 0.88) this.add(Kind.Police, x, z, 0.95, 2.35, 1.5, { yaw });
        else if (roll < 0.92 && road.half > 8) this.add(Kind.Bus, x, z, 1.3, 5.6, 3, { yaw });
        else if (roll < 0.94 && road.half > 8) this.add(Kind.Tanker, x, z, 1.3, 5, 3.1, { yaw });
        else this.add(Kind.Barrier, x, z, 1.6, 0.4, 0.95, { yaw: yaw + 1.2 });
        if (r.chance(0.09)) this.w.fires.push({ x: x + r.range(-1, 1), z: z + r.range(-1, 1), size: r.range(0.7, 1.5) });
      }
      if (road.half > 8 && !underHighway) {
        for (let t = road.from + 20; t < road.to - 10; t += r.range(24, 46)) {
          if (nearCross(t, 5) || overWater(t)) continue;
          const s = r.chance(0.5) ? 1 : -1;
          const [x, z] = place(t, s * (road.half + 1.8));
          if (!this.free(x, z, 2.2)) continue;
          if (r.chance(0.35)) this.add(Kind.Shelter, x, z, 0.7, 1.9, 2.5, { yaw: along });
          else this.add(Kind.Tree, x, z, 0.25, 0.25, r.range(5, 8), { yaw: r.range(0, 6.2) });
        }
      }
    }
    for (const v of this.w.roads.filter((o) => o.vertical && o.half >= 10)) {
      for (const h of this.w.roads.filter((o) => !o.vertical && o.half >= 7 && o.at > v.from && o.at < v.to)) {
        for (const [sx, sz, yaw] of [[1, 1, Math.PI], [-1, -1, 0]] as const) {
          const x = v.at + sx * (v.half + 0.8);
          const z = h.at + sz * (h.half + 0.8);
          if (this.free(x, z, 0.5)) this.add(Kind.Signal, x, z, 0.14, 0.14, 5.5, { yaw });
        }
      }
    }
  }

  private sites(): void {
    // One candidate per district, always beside a road so that several routes lead there.
    const all: Spot[] = [
      { x: -175, z: -160, yaw: 0 }, { x: -5, z: -200, yaw: 0 }, { x: 200, z: -90, yaw: 1.57 }, { x: 27, z: -20, yaw: 1.57 },
      { x: -140, z: 15, yaw: 0 }, { x: 105, z: 50, yaw: 1.57 }, { x: 245, z: 180, yaw: 3.14 }, { x: 25, z: 205, yaw: 1.57 }, { x: -170, z: 205, yaw: 1.57 },
    ];
    // Keep the outcome fair in versus by choosing from the north, middle and south.
    const north = this.rng.shuffle(all.slice(0, 3));
    const middle = this.rng.shuffle(all.slice(3, 6));
    const south = this.rng.shuffle(all.slice(6));
    const extra = this.rng.shuffle([north[1]!, south[1]!]);
    this.w.commandSites.push(north[0]!, south[0]!, middle[0]!, extra[0]!, middle[1]!);

    const supplies: [number, number, 0 | 1][] = [
      [-245, -160, 0], [-105, -90, 1], [27, -160, 1], [200, -20, 0], [-210, 40, 1], [60, 15, 0], [150, 84, 1], [-245, 205, 0], [-105, 262, 1], [200, 205, 0], [262, -235, 1],
    ];
    for (const [x, z, type] of supplies) this.w.supplies.push({ x, z, type });

    for (let i = 0; i < 4; i++) {
      this.w.spawns[0].push({ x: -262 + i * 13, z: -235 + (i % 2) * 5 - 2.5, yaw: Math.PI / 2 });
      this.w.spawns[1].push({ x: 216 - i * 13, z: 262 + (i % 2) * 5 - 2.5, yaw: -Math.PI / 2 });
    }
    // Nothing may block a tank as it appears.
    this.clearSpots();
  }
}

export const CITY: Plan = {
  id: MapId.City,
  half: HALF,
  sky: { time: Time.Night, weather: Weather.Storm },
  weathers: climate({ snow: true }),
  key: 'city',
  name: 'City',
  place: 'the city',
  story: 'Five command tanks hold a burning city. Hunt them down.',
  views: {
    menu: { x: -70.5, z: 22, yaw: 0.25 },
    street: { x: -70, z: 30, yaw: 0 },
    open: { x: -70, z: -30, yaw: Math.PI },
    hill: { x: -245, z: -205, yaw: 0.8 },
  },
  height: baseHeight,
  deep: (_, z, y) => z > RIVER.z0 - 2 && z < RIVER.z1 + 2 && y < -0.6,
  rough: () => 0,
  wet: (_, y, z) => z > RIVER.z0 && z < RIVER.z1 && y < RIVER.water + 1,
  covered: (x, y, z) => Math.abs(x - HIGHWAY.x) < HIGHWAY.half && y < HIGHWAY.y - 1.5 && z > -200 && z < 204,
  build: (w) => new CityLayout(w, hashInt(w.seed, 77)).run(),
};
