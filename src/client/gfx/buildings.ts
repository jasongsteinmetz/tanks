// Shapes of the buildings: ledges, balconies, roofs, ruined crowns, and the blocks
// into which some of them come apart.

import * as THREE from 'three/webgpu';
import { hashInt, Rng } from '../../shared/math.ts';
import { type Building, type Solid, Style } from '../../shared/world.ts';
import { BAY, Face, type FaceBins, FLOOR, type Sides } from './facade.ts';
import { ModelBuilder, type PartStyle, Skin } from './geo.ts';
import type { Template } from './pieces.ts';

const RAW: Sides = [Face.Raw, Face.Raw, Face.Raw, Face.Raw, Face.Raw, Face.Raw];
const TRIM: Sides = [Face.Trim, Face.Trim, Face.Trim, Face.Trim, Face.Trim, Face.Trim];
const IRON: Sides = [Face.Iron, Face.Iron, Face.Iron, Face.Iron, Face.Iron, Face.Iron];
const walls = (kind: number, roof: number = Face.Roof): Sides => [kind, kind, roof, -1, kind, kind];

/** Stretches wall coordinates so that whole windows fit. */
function fit(kind: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
  const whole = (len: number, step: number): number => (Math.max(1, Math.round(len / step)) * step) / len;
  return { ox0: x0, ox1: x1, oy: y0, oz0: z0, oz1: z1, sx: whole(x1 - x0, BAY[kind]!), sz: whole(z1 - z0, BAY[kind]!), sv: whole(y1 - y0, FLOOR[kind]!) };
}

/** Buildings that stand for good. */
export function massBuilding(f: FaceBins, b: Building): void {
  const r = new Rng(hashInt(b.seed, 21));
  const seed = r.next() * 50;
  f.at(b.x, b.z);
  const y = b.y - 1;
  const top = b.y + b.h;
  if (b.style === Style.Tower) return tower(f, b, r, seed);
  const x0 = b.x - b.hx;
  const x1 = b.x + b.hx;
  const z0 = b.z - b.hz;
  const z1 = b.z + b.hz;
  const kind = b.style === Style.Apartment ? Style.Apartment : Style.Office;
  const map = fit(kind, x0, x1, b.y, top, z0, z1);
  f.box(x0, x1, y, top, z0, z1, walls(kind), seed, map);
  const ledge = (h: number, out: number, thick: number): void => f.box(x0 - out, x1 + out, h, h + thick, z0 - out, z1 + out, TRIM, seed);
  ledge(b.y + 3.95, 0.22, 0.28);
  if (r.chance(0.35)) crown(f, r, x0, x1, top, z0, z1, 1 + r.int(2), seed);
  else {
    ledge(top - 0.3, 0.34, 0.3);
    parapet(f, x0, x1, top, z0, z1, seed);
    roofClutter(f, r, x0, x1, top, z0, z1, seed);
  }
  if (kind === Style.Office) {
    for (let h = b.y + 7.4; h < top - 2; h += FLOOR[kind]! / map.sv) f.box(x0 - 0.12, x1 + 0.12, h, h + 0.32, z0 - 0.12, z1 + 0.12, TRIM, seed);
    return;
  }
  const floor = FLOOR[kind]! / map.sv;
  balconies(f, r, b, top, floor, map, seed);
}

function parapet(f: FaceBins, x0: number, x1: number, top: number, z0: number, z1: number, seed: number): void {
  const t = 0.3;
  const h = 0.9;
  f.box(x0, x1, top, top + h, z0, z0 + t, TRIM, seed);
  f.box(x0, x1, top, top + h, z1 - t, z1, TRIM, seed);
  f.box(x0, x0 + t, top, top + h, z0 + t, z1 - t, TRIM, seed);
  f.box(x1 - t, x1, top, top + h, z0 + t, z1 - t, TRIM, seed);
}

function roofClutter(f: FaceBins, r: Rng, x0: number, x1: number, top: number, z0: number, z1: number, seed: number): void {
  const spot = (m: number): [number, number] => [r.range(x0 + m, x1 - m), r.range(z0 + m, z1 - m)];
  const [sx, sz] = spot(4);
  f.box(sx - 1.7, sx + 1.7, top, top + 2.8, sz - 2.2, sz + 2.2, walls(Face.Raw), seed);
  for (let i = r.int(5) + 2; i > 0; i--) {
    const [x, z] = spot(2);
    const w = r.range(0.5, 1.1);
    f.box(x - w, x + w, top + 0.15, top + r.range(0.9, 1.6), z - w * 0.8, z + w * 0.8, IRON, seed);
  }
  if (r.chance(0.5)) {
    // Water tank on legs.
    const [x, z] = spot(3);
    for (const sx2 of [-1, 1]) for (const sz2 of [-1, 1]) f.box(x + sx2 * 1.1 - 0.08, x + sx2 * 1.1 + 0.08, top, top + 2.4, z + sz2 * 1.1 - 0.08, z + sz2 * 1.1 + 0.08, IRON, seed);
    f.box(x - 1.4, x + 1.4, top + 2.4, top + 5, z - 1.4, z + 1.4, IRON, seed);
    f.box(x - 1.0, x + 1.0, top + 5, top + 5.5, z - 1.0, z + 1.0, IRON, seed);
  }
  if (r.chance(0.6)) {
    const [x, z] = spot(1);
    const h = r.range(3, 8);
    f.box(x - 0.05, x + 0.05, top, top + h, z - 0.05, z + 0.05, IRON, seed);
    for (let i = 1; i < 4; i++) f.box(x - 0.6, x + 0.6, top + h - i * 0.4, top + h - i * 0.4 + 0.04, z - 0.02, z + 0.02, IRON, seed);
  }
}

function balconies(f: FaceBins, r: Rng, b: Building, top: number, floor: number, map: ReturnType<typeof fit>, seed: number): void {
  const bay = BAY[1]! / map.sx;
  const n = Math.round((b.hx * 2) / bay);
  const every = 2 + r.int(2);
  for (const side of [-1, 1]) {
    const z = b.z + side * b.hz;
    for (let i = r.int(every); i < n; i += every) {
      const x = b.x - b.hx + (i + 0.5) * bay;
      for (let y = b.y + floor * 2; y < top - floor * 0.9; y += floor) {
        if (r.chance(0.12)) continue;
        const [a, c] = side > 0 ? [z, z + 1.15] : [z - 1.15, z];
        f.box(x - 1.25, x + 1.25, y - 0.14, y, a, c, TRIM, seed);
        // Solid or barred railings.
        const edge = side > 0 ? c : a;
        if (r.chance(0.4)) f.box(x - 1.25, x + 1.25, y, y + 0.95, edge - 0.04, edge + 0.04, IRON, seed);
        else {
          f.box(x - 1.25, x + 1.25, y + 0.92, y + 0.98, edge - 0.03, edge + 0.03, IRON, seed);
          for (let k = -4; k <= 4; k++) f.box(x + k * 0.3 - 0.015, x + k * 0.3 + 0.015, y, y + 0.92, edge - 0.015, edge + 0.015, IRON, seed);
        }
        for (const s of [-1, 1]) f.box(x + s * 1.24 - 0.02, x + s * 1.24 + 0.02, y, y + 0.95, a, c, IRON, seed);
      }
    }
  }
  if (!r.chance(0.6)) return;
  // Fire escape down one side.
  const side = r.chance(0.5) ? 1 : -1;
  const x = b.x + side * b.hx;
  const z = b.z + r.range(-0.3, 0.3) * b.hz;
  const [a, c] = side > 0 ? [x, x + 1.1] : [x - 1.1, x];
  for (let y = b.y + floor * 1.5; y < top - 1; y += floor) {
    f.box(a, c, y, y + 0.06, z - 1.8, z + 1.8, IRON, seed);
    const edge = side > 0 ? c : a;
    f.box(edge - 0.02, edge + 0.02, y + 0.9, y + 0.95, z - 1.8, z + 1.8, IRON, seed);
    for (let k = -3; k <= 3; k++) f.box(edge - 0.015, edge + 0.015, y, y + 0.9, z + k * 0.6 - 0.015, z + k * 0.6 + 0.015, IRON, seed);
    // Steps, drawn as short treads.
    for (let k = 0; k < 7; k++) f.box(a + 0.15, c - 0.15, y + (k * floor) / 7, y + (k * floor) / 7 + 0.05, z - 1.3 + k * 0.36, z - 1.05 + k * 0.36, IRON, seed);
  }
}

/** Bare floors and columns where the top of a building was torn off. */
function crown(f: FaceBins, r: Rng, x0: number, x1: number, y: number, z0: number, z1: number, floors: number, seed: number): void {
  const nx = Math.max(2, Math.round((x1 - x0) / 5));
  const nz = Math.max(2, Math.round((z1 - z0) / 5));
  const wx = (x1 - x0) / nx;
  const wz = (z1 - z0) / nz;
  // Damage spreads from one corner.
  const cx = r.chance(0.5) ? 0 : nx;
  const cz = r.chance(0.5) ? 0 : nz;
  let alive = Array.from({ length: nx * nz }, () => true);
  for (let level = 0; level < floors; level++) {
    const base = y + level * 3.5;
    const next = alive.map((ok, i) => {
      const d = Math.hypot((i % nx) + 0.5 - cx, Math.floor(i / nx) + 0.5 - cz) / Math.hypot(nx, nz);
      return ok && d + r.range(-0.18, 0.18) > 0.3 + level * 0.2;
    });
    next.forEach((ok, i) => {
      if (!ok) return;
      const ax = x0 + (i % nx) * wx;
      const az = z0 + Math.floor(i / nx) * wz;
      f.box(ax, ax + wx, base + 3.2, base + 3.5, az, az + wz, RAW, seed);
      for (const px of [ax + 0.3, ax + wx - 0.3]) for (const pz of [az + 0.3, az + wz - 0.3]) f.box(px - 0.24, px + 0.24, base, base + 3.2, pz - 0.24, pz + 0.24, RAW, seed);
      const edge = (cond: boolean, a: number, b: number, c: number, d: number): void => {
        if (cond && r.chance(0.55)) f.box(a, b, base, base + r.range(1, 3.2), c, d, RAW, seed);
      };
      edge(i % nx === 0, ax, ax + 0.25, az, az + wz);
      edge(i % nx === nx - 1, ax + wx - 0.25, ax + wx, az, az + wz);
      edge(i < nx, ax, ax + wx, az, az + 0.25);
      edge(i >= nx * (nz - 1), ax, ax + wx, az + wz - 0.25, az + wz);
    });
    // Bent reinforcing bars where slabs ended.
    alive.forEach((ok, i) => {
      if (!ok || next[i]) return;
      const ax = x0 + (i % nx) * wx;
      const az = z0 + Math.floor(i / nx) * wz;
      for (let k = 0; k < 4; k++) {
        const px = ax + r.next() * wx;
        const pz = az + r.next() * wz;
        const h = r.range(0.6, 2.4);
        f.box(px - 0.025, px + 0.025, base, base + h, pz - 0.025, pz + 0.025, IRON, seed);
      }
    });
    alive = next;
  }
}

function tower(f: FaceBins, b: Building, r: Rng, seed: number): void {
  const y = b.y - 1;
  const podium = b.y + 3.6 * (2 + r.int(2));
  const kind = r.chance(0.6) ? Style.Tower : Style.Office;
  const x0 = b.x - b.hx;
  const x1 = b.x + b.hx;
  const z0 = b.z - b.hz;
  const z1 = b.z + b.hz;
  f.box(x0, x1, y, podium, z0, z1, walls(Style.Office), seed, fit(Style.Office, x0, x1, b.y, podium, z0, z1));
  f.box(x0 - 0.3, x1 + 0.3, podium, podium + 0.5, z0 - 0.3, z1 + 0.3, TRIM, seed);
  let inset = r.range(1.2, 2.6);
  let from = podium;
  const steps = b.h > 60 ? 2 : 1;
  const ruined = r.chance(0.55);
  for (let i = 0; i < steps; i++) {
    const to = i === steps - 1 ? b.y + b.h : podium + (b.h * 0.55);
    const a0 = x0 + inset;
    const a1 = x1 - inset;
    const c0 = z0 + inset;
    const c1 = z1 - inset;
    // Two floors of offset keep street-level shutters off the upper walls.
    const map = fit(kind, a0, a1, from, to, c0, c1);
    map.oy = from - (FLOOR[kind]! * 2) / map.sv;
    f.box(a0, a1, from, to, c0, c1, walls(kind), seed + i, map);
    if (kind === Style.Tower) {
      // Fins between groups of windows.
      const n = Math.max(3, Math.round((a1 - a0) / 5.7));
      for (let k = 0; k <= n; k++) {
        const x = a0 + ((a1 - a0) * k) / n;
        f.box(x - 0.16, x + 0.16, from, to, c0 - 0.35, c0, TRIM, seed);
        f.box(x - 0.16, x + 0.16, from, to, c1, c1 + 0.35, TRIM, seed);
      }
      const m = Math.max(3, Math.round((c1 - c0) / 5.7));
      for (let k = 0; k <= m; k++) {
        const z = c0 + ((c1 - c0) * k) / m;
        f.box(a0 - 0.35, a0, from, to, z - 0.16, z + 0.16, TRIM, seed);
        f.box(a1, a1 + 0.35, from, to, z - 0.16, z + 0.16, TRIM, seed);
      }
    }
    if (i === steps - 1) {
      if (ruined) crown(f, r, a0, a1, to, c0, c1, 3 + r.int(3), seed);
      else {
        parapet(f, a0, a1, to, c0, c1, seed);
        roofClutter(f, r, a0, a1, to, c0, c1, seed);
        f.box(b.x - 0.2, b.x + 0.2, to, to + 14, b.z - 0.2, b.z + 0.2, IRON, seed);
      }
    } else f.box(a0 - 0.3, a1 + 0.3, to, to + 0.5, c0 - 0.3, c1 + 0.3, TRIM, seed);
    from = to;
    inset += r.range(1.4, 2.4);
  }
}

/** Buildings made of blocks that fall when the building does. `id` is its entry in the state texture. */
export function fallingBuilding(f: FaceBins, b: Building, id: number): void {
  const r = new Rng(hashInt(b.seed, 22));
  const seed = r.next() * 50;
  const kind = b.style === Style.Apartment ? Style.Apartment : Style.Office;
  const x0 = b.x - b.hx;
  const x1 = b.x + b.hx;
  const z0 = b.z - b.hz;
  const z1 = b.z + b.hz;
  const top = b.y + b.h;
  const map = fit(kind, x0, x1, b.y, top, z0, z1);
  const nx = Math.max(3, Math.round((x1 - x0) / 4.6));
  const nz = Math.max(3, Math.round((z1 - z0) / 4.6));
  const ny = Math.max(2, Math.round((b.h * map.sv) / FLOOR[kind]!));
  const wx = (x1 - x0) / nx;
  const wz = (z1 - z0) / nz;
  const wy = b.h / ny;
  f.at(b.x, b.z, id);
  for (let j = 0; j < ny; j++) {
    const y0 = j === 0 ? b.y - 1 : b.y + j * wy;
    const y1 = b.y + (j + 1) * wy;
    for (let k = 0; k < nz; k++) {
      for (let i = 0; i < nx; i++) {
        const shell = i === 0 || k === 0 || i === nx - 1 || k === nz - 1;
        const roof = j === ny - 1;
        if (!shell && !roof && (i + k + j) % 2) continue;
        const a0 = x0 + i * wx;
        const c0 = z0 + k * wz;
        const rnd = r.next();
        f.piece(a0 + wx / 2, (y0 + y1) / 2, c0 + wz / 2, rnd);
        const side = (out: boolean): number => (out ? kind : Face.Raw);
        // Hidden faces only show once the block has moved.
        f.box(a0, a0 + wx, y0, y1, c0, c0 + wz, [side(i === nx - 1), side(i === 0), roof ? Face.Roof : Face.Raw, Face.Raw, side(k === nz - 1), side(k === 0)], seed, map);
        if (!shell) continue;
        if (roof || j === 1) {
          const o = roof ? 0.3 : 0.2;
          f.box(a0 - (i ? 0 : o), a0 + wx + (i === nx - 1 ? o : 0), y1 - (roof ? 0.1 : wy + 0.1), y1 + (roof ? 0.55 : 0.2 - wy), c0 - (k ? 0 : o), c0 + wz + (k === nz - 1 ? o : 0), TRIM, seed);
        }
      }
    }
  }
}

const CONCRETE: PartStyle = { color: 0x4f4c47, rough: 0.92, metal: 0, blink: Skin.Concrete };
const ROOFING: PartStyle = { color: 0x1d1c1c, rough: 0.8, metal: 0 };
const TIMBER: PartStyle = { color: 0x3a2f24, rough: 0.92, metal: 0, blink: Skin.Wood };

/** Everything above the breakable walls of a building that a tank can drive through. */
export function shellTemplate(b: Building, paint: number): Template {
  const m = new ModelBuilder(true);
  const r = new Rng(hashInt(b.seed, 23));
  const wallH = Math.min(b.h, 5);
  const { hx, hz, h } = b;
  const brick: PartStyle = { color: paint, rough: 0.9, metal: 0, blink: Skin.Brick };
  const sheet: PartStyle = { color: paint, rough: 0.6, metal: 0.5, blink: Skin.Metal };
  const upper = (st: PartStyle, t: number, piece: number, y0: number, y1: number): void => {
    if (y1 - y0 < 0.3) return;
    const rows = Math.max(1, Math.round((y1 - y0) / 1.7));
    for (let j = 0; j < rows; j++) {
      const y = y0 + ((y1 - y0) * (j + 0.5)) / rows;
      const dy = (y1 - y0) / rows;
      for (const s of [-1, 1]) {
        const n = Math.max(2, Math.round((hx * 2) / piece));
        for (let i = 0; i < n; i++) m.box([-hx + (hx * 2 * (i + 0.5)) / n, y, s * (hz - 0.2)], [(hx * 2) / n, dy, t], st, undefined, 0);
        const k = Math.max(2, Math.round((hz * 2) / piece));
        for (let i = 0; i < k; i++) m.box([s * (hx - 0.2), y, -hz + (hz * 2 * (i + 0.5)) / k], [t, dy, (hz * 2) / k], st, undefined, 0);
      }
    }
  };
  const slabs = (y: number, st: PartStyle, piece: number, holes: number, thick = 0.24): void => {
    const nx = Math.max(2, Math.round((hx * 2) / piece));
    const nz = Math.max(2, Math.round((hz * 2) / piece));
    for (let i = 0; i < nx; i++) {
      for (let k = 0; k < nz; k++) {
        if (r.chance(holes)) continue;
        m.box([-hx + (hx * 2 * (i + 0.5)) / nx, y, -hz + (hz * 2 * (k + 0.5)) / nz], [(hx * 2) / nx, thick, (hz * 2) / nz], st, undefined, 0);
      }
    }
  };
  switch (b.style) {
    case Style.House: {
      const rise = 2.6;
      const n = 5;
      const rows = 4;
      // Pitched roof with its ridge along x.
      const len = Math.hypot(hz + 0.5, rise);
      const tilt = Math.atan2(rise, hz + 0.5);
      for (const s of [-1, 1]) {
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < rows; j++) {
            if (r.chance(0.09)) continue;
            const t = (j + 0.5) / rows;
            m.box([-hx - 0.4 + ((hx * 2 + 0.8) * (i + 0.5)) / n, wallH + rise * t, s * (hz + 0.5) * (1 - t)], [(hx * 2 + 0.8) / n, 0.12, len / rows], { color: 0x2a1c17, rough: 0.8, metal: 0, blink: Skin.Wood }, [s * tilt, 0, 0], 0);
          }
        }
      }
      for (const s of [-1, 1]) for (let j = 0; j < 4; j++) {
        const w = hz * (1 - (j + 0.5) / 4);
        m.box([s * (hx - 0.15), wallH + (rise * (j + 0.5)) / 4, 0], [0.24, rise / 4, w * 2], TIMBER, undefined, 0);
      }
      m.box([hx * 0.5, wallH + rise + 0.2, hz * 0.3], [0.8, 2.6, 0.8], brick, undefined, 0);
      m.box([0, wallH - 0.1, 0], [0.2, 0.2, hz * 2], TIMBER, undefined, 0);
      break;
    }
    case Style.Shop:
    case Style.Station:
      upper(brick, 0.4, 3, wallH, h + 0.7);
      slabs(h - 0.1, ROOFING, 3.4, 0.07);
      if (h > 7) slabs(wallH - 0.1, CONCRETE, 3.6, 0.16);
      for (let i = 0; i < 3; i++) m.box([r.range(-hx * 0.6, hx * 0.6), h + 0.6, r.range(-hz * 0.6, hz * 0.6)], [1.4, 1, 1.1], { color: 0x3c3c3a, rough: 0.6, metal: 0.5 }, undefined, 0);
      break;
    case Style.Warehouse: {
      upper(sheet, 0.1, 4.4, wallH, h);
      const nx = Math.max(3, Math.round((hx * 2) / 5));
      const nz = Math.max(3, Math.round((hz * 2) / 5));
      for (let i = 0; i < nx; i++) {
        for (let k = 0; k < nz; k++) {
          if (r.chance(0.12)) continue;
          const t = (k + 0.5) / nz;
          const y = h + (1 - Math.abs(t * 2 - 1)) * 1.8;
          m.box([-hx + (hx * 2 * (i + 0.5)) / nx, y, -hz + hz * 2 * t], [(hx * 2) / nx - 0.02, 0.06, (hz * 2) / nz + 0.1], k % 3 === 1 && i % 2 ? { color: 0x6a7478, rough: 0.2, metal: 0.1, blink: Skin.Glass } : sheet, [(t < 0.5 ? -1 : 1) * Math.atan2(1.8, hz), 0, 0], 0);
        }
      }
      for (let i = 1; i < nx; i++) {
        const x = -hx + (hx * 2 * i) / nx;
        m.box([x, h - 0.1, 0], [0.14, 0.22, hz * 2 - 0.4], { color: 0x3a241a, rough: 0.8, metal: 0.5 }, undefined, 0);
        for (let k = 0; k < 6; k++) m.box([x, h + 0.5, -hz + (hz * 2 * (k + 0.5)) / 6], [0.07, 1.2, 0.07], { color: 0x3a241a, rough: 0.8, metal: 0.5 }, [k < 3 ? 0.5 : -0.5, 0, 0], 0);
      }
      break;
    }
    case Style.Garage:
      for (const y of [5, 8, 11]) {
        slabs(y, CONCRETE, 5, y === 11 ? 0.12 : 0.05, 0.35);
        for (const s of [-1, 1]) {
          for (let i = 0; i < 6; i++) m.box([-hx + (hx * 2 * (i + 0.5)) / 6, y + 0.65, s * (hz - 0.12)], [(hx * 2) / 6 - 0.03, 1, 0.24], CONCRETE, undefined, 0);
          for (let i = 0; i < 5; i++) m.box([s * (hx - 0.12), y + 0.65, -hz + (hz * 2 * (i + 0.5)) / 5], [0.24, 1, (hz * 2) / 5 - 0.03], CONCRETE, undefined, 0);
        }
        if (y === 11) continue;
        for (let x = -hx + 0.5; x <= hx; x += (hx * 2 - 1) / 4) for (let z = -hz + 0.5; z <= hz; z += (hz * 2 - 1) / 3) m.box([x, y + 1.6, z], [0.6, 2.9, 0.6], CONCRETE, undefined, 0);
      }
      break;
  }
  return { geometry: m.build(), loose: true };
}

/** Jagged ruins that close off the map. */
export function ruinedEdge(f: FaceBins, s: Solid): void {
  const r = new Rng(hashInt(s.variant, s.id));
  const seed = r.next() * 50;
  f.at(s.x, s.z);
  const long = s.hx > s.hz;
  const n = 3;
  const kind = r.chance(0.5) ? Style.Apartment : Style.Office;
  for (let i = 0; i < n; i++) {
    const w = (long ? s.hx : s.hz) / n;
    const c = -(long ? s.hx : s.hz) + w * (2 * i + 1);
    const top = s.y1 - r.range(0, (s.y1 - s.y0) * 0.35);
    const x0 = s.x + (long ? c - w : -s.hx);
    const x1 = s.x + (long ? c + w : s.hx);
    const z0 = s.z + (long ? -s.hz : c - w);
    const z1 = s.z + (long ? s.hz : c + w);
    f.box(x0, x1, s.y0, top, z0, z1, walls(kind), seed, { ...fit(kind, x0, x1, s.y0 + 6, top, z0, z1) });
    crown(f, r, x0, x1, top, z0, z1, 1 + r.int(2), seed);
  }
}

/** Matrix that puts a template at a solid's place. */
export function matrixOf(s: { x: number; z: number; yaw: number }, y: number, out: THREE.Matrix4, scale = 1): THREE.Matrix4 {
  return out.makeRotationY(s.yaw).scale(new THREE.Vector3(scale, scale, scale)).setPosition(s.x, y, s.z);
}

