// Shapes of the desert buildings: flat mud-brick houses, concrete blocks, sheds, hardened
// aircraft shelters, oil tanks and the water tower. All are cut into chunks that can fly off.

import { hashInt, Rng } from '../../shared/math.ts';
import { type Building, type Solid, Style, type World } from '../../shared/world.ts';
import { BAY, Clay, STOREY, WINDOW } from './adobe.ts';
import type { FaceBins } from './facade.ts';
import { corners, Mason, spans, type V3, wallFrame } from './houses.ts';

type Quad = [V3, V3, V3, V3];

export function buildDesert(f: FaceBins, w: World, b: Building): void {
  const r = new Rng(hashInt(b.seed, 24));
  const m = new Mason(f, b, r.int(64) / 64, r);
  const entry = w.solids.length + b.id;
  f.soot = b.wear === 2 ? r.range(0.35, 0.8) : b.wear === 1 ? r.range(0.08, 0.35) : 0;
  switch (b.style) {
    case Style.Bunker: bunker(m, b, w.solids[b.first]!.id, r); break;
    case Style.Silo: silo(m, b, entry, r); break;
    case Style.Watertower: tower(m, b, entry); break;
    case Style.Shed: shed(m, w, b, entry, r); break;
    default: house(m, w, b, entry, r);
  }
  f.soot = 0;
}

const odd = (width: number): number => Math.max(1, Math.round((width / BAY - 1) / 2)) * 2 + 1;

function house(m: Mason, w: World, b: Building, entry: number, r: Rng): void {
  const { f } = m;
  const plain = b.style === Style.Block;
  const coat = plain ? Clay.Concrete : r.chance(0.62) ? Clay.Mud : Clay.Plaster;
  const storeys = Math.max(1, Math.round(b.eaves / 3.2));
  const S = b.eaves / storeys;
  // The airfield has a glazed cab on its tower.
  const cab = plain && b.h - b.eaves > 2;
  const parapet = cab ? 0.6 : b.h - b.eaves;
  const wreck = b.wear === 2;
  const { soot } = f;
  const t = b.hollow ? 0.4 : 0.5;
  const parts = spans(w, b, entry);
  const door = 1 + 2 * r.int(Math.max(1, (odd((b.front ? b.hz : b.hx) * 2) - 1) >> 1));
  for (let side = 0; side < 4; side++) {
    const wall = wallFrame(b.hx, b.hz, side);
    const n = odd(wall.width);
    const scale = (n * BAY) / wall.width;
    const gone = new Set<string>();
    const crook = (u: number, y: number): readonly [number, number] => {
      if (!b.wear || u < 0.05 || u > wall.width - 0.05 || y < 0.1 || y > b.eaves - 0.1) return [u, y];
      const h = hashInt(Math.round(u * 50) * 4 + side, Math.round(y * 50), b.seed);
      const most = wreck ? 0.4 : 0.25;
      return [u + ((h & 1023) / 1023 - 0.5) * 2 * most, y + (((h >>> 10) & 1023) / 1023 - 0.5) * 2 * most];
    };
    for (const p of parts[side]!) {
      const cols = Math.max(1, Math.round((p.u1 - p.u0) / 1.5));
      for (let c = 0; c < cols; c++) {
        const u0 = p.u0 + ((p.u1 - p.u0) * c) / cols;
        const u1 = p.u0 + ((p.u1 - p.u0) * (c + 1)) / cols;
        let open = false;
        for (let half = 0; half < storeys * 2; half++) {
          const top = half === storeys * 2 - 1;
          const lost = wreck ? (top ? 0.45 : half ? 0.12 : 0.02) : b.wear ? 0.03 : 0;
          if (open && wreck) break;
          if (r.chance(lost)) {
            gone.add(`${Math.floor((((u0 + u1) / 2) * scale) / BAY)},${half >> 1}`);
            open = true;
            continue;
          }
          const y0 = half ? (half * S) / 2 : -0.7;
          const y1 = ((half + 1) * S) / 2;
          f.soot = soot * (wreck ? 1 : r.next());
          const c4 = [crook(u0, y0), crook(u1, y0), crook(u1, y1), crook(u0, y1)];
          const at = (out: number): Quad => c4.map(([u, y]) => wall.at(u, out, y)) as unknown as Quad;
          m.block(p.id, at(0), at(-t), [coat, Clay.Inside, coat === Clay.Concrete ? Clay.Slab : Clay.Bricks], c4.flatMap(([u, y]) => [u * scale, (y / S) * STOREY]));
        }
        // Low wall around the flat roof, never quite level.
        if (open || (wreck && r.chance(0.7))) continue;
        const ragged = plain ? 0 : r.range(-0.06, 0.06);
        const cap = parapet + ragged - (b.wear && r.chance(0.25) ? r.range(0.1, 0.5) : 0);
        const k = plain ? Clay.Slab : Clay.Bricks;
        const k2 = plain ? Clay.Slab : coat === Clay.Mud ? Clay.Roof : Clay.Bricks;
        m.block(p.id, corners(wall, u0, u1, 0.03, b.eaves, b.eaves + cap), corners(wall, u0, u1, -0.3, b.eaves, b.eaves + cap), [k2, k, k2]);
      }
    }
    f.soot = soot;
    for (let level = 0; level < storeys; level++) {
      for (let bay = 1; bay < n; bay += 2) {
        const u = ((bay + 0.5) * BAY) / scale;
        const p = parts[side]!.find((q) => u >= q.u0 && u < q.u1);
        if (!p || gone.has(`${bay},${level}`)) continue;
        const slab = (u0: number, u1: number, y0: number, y1: number, o0: number, o1: number, k: number): void => m.block(p.id, corners(wall, u0, u1, o1, y0, y1), corners(wall, u0, u1, o0, y0, y1), [k, -1, k]);
        if (side === b.front && level === 0 && bay === door) {
          slab(u - 0.76, u + 0.76, -0.4, 2.5, 0, 0.07, plain ? Clay.Slab : Clay.Roof);
          slab(u - 0.56, u + 0.56, 0.05, 2.2, 0.07, 0.1, Clay.Door);
          slab(u - 0.9, u + 0.9, -0.5, 0.1, 0, 0.55, Clay.Slab);
          if (!wreck && r.chance(0.5)) slab(u - 1.1, u + 1.1, 2.62, 2.74, 0, 0.9, plain ? Clay.Slab : Clay.Tin);
          continue;
        }
        const y = (level + WINDOW.y / STOREY) * S;
        const hy = (WINDOW.hy * S) / STOREY;
        const hx = WINDOW.hx / scale;
        slab(u - hx - 0.1, u + hx + 0.1, y - hy - 0.1, y - hy, 0, 0.1, plain ? Clay.Slab : Clay.Roof);
        slab(u - hx - 0.14, u + hx + 0.14, y + hy, y + hy + 0.13, 0, 0.07, plain ? Clay.Slab : Clay.Beam);
      }
    }
    // Round beams of the ceiling stick out under the roof.
    if (!plain && side % 2 === 1) for (let u = 0.5; u < wall.width - 0.2; u += 0.95) {
      const p = parts[side]!.find((q) => u >= q.u0 && u < q.u1);
      if (!p || (wreck && r.chance(0.6))) continue;
      const [y0, y1] = [b.eaves - 0.42, b.eaves - 0.27];
      m.block(p.id, corners(wall, u - 0.075, u + 0.075, r.range(0.25, 0.45), y0, y1), corners(wall, u - 0.075, u + 0.075, 0, y0, y1), [Clay.Beam, -1, Clay.Beam]);
    }
  }
  f.soot = soot * 0.6;
  const [x, z] = [b.hx - 0.25, b.hz - 0.25];
  const loft = (zz: number): number => (b.hollow ? b.first + b.count - (zz < 0 ? 2 : 1) : entry);
  if (!wreck) {
    const hole = b.wear ? { x: r.range(-0.5, 0.5) * x, z: r.range(-0.5, 0.5) * z } : null;
    const [nx, nz] = [Math.max(3, Math.round(x / 0.9)), Math.max(4, Math.round(z / 0.9) & ~1)];
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const [x0, x1] = [-x + (2 * x * i) / nx, -x + (2 * x * (i + 1)) / nx];
      const [z0, z1] = [-z + (2 * z * j) / nz, -z + (2 * z * (j + 1)) / nz];
      if (hole && Math.hypot((x0 + x1) / 2 - hole.x, (z0 + z1) / 2 - hole.z) < 1.3) continue;
      m.box(loft((z0 + z1) / 2), x0, x1, b.eaves - 0.18, b.eaves + 0.08, z0, z1, plain ? Clay.Slab : Clay.Roof);
    }
  }
  for (let zz = -z + 0.5; zz < z; zz += 1.3) if (!wreck || r.chance(0.35)) m.box(wreck ? entry : loft(zz), -x, x, b.eaves - 0.36, b.eaves - 0.18, zz - 0.08, zz + 0.08, Clay.Beam);
  if (cab) {
    const [c, y] = [Math.min(b.hx, b.hz) - 1.1, b.eaves];
    m.box(entry, -c, c, y, y + 0.9, -c, c, Clay.Slab);
    m.box(entry, -c + 0.1, c - 0.1, y + 0.9, b.h - 0.35, -c + 0.1, c - 0.1, Clay.Glass);
    for (const [a, e] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [0, 1], [1, 0], [-1, 0]] as const) m.box(entry, a * c - 0.09, a * c + 0.09, y + 0.9, b.h - 0.35, e * c - 0.09, e * c + 0.09, Clay.Slab);
    m.box(entry, -c - 0.6, c + 0.6, b.h - 0.35, b.h, -c - 0.6, c + 0.6, Clay.Slab);
  } else if (!wreck) {
    // Water drums and a hut over the stairs.
    if (!b.hollow && !plain) m.box(entry, -x + 0.3, -x + 2.3, b.eaves, b.eaves + 1.9, -z + 0.3, -z + 2.6, Clay.Plaster);
    if (r.chance(0.6)) m.box(loft(1), x - 1.6, x - 0.5, b.eaves + 0.08, b.eaves + 1, z - 1.8, z - 0.7, Clay.Tin);
  }
}

/** Half-round vault of thick concrete, with sand piled against its foot. */
function bunker(m: Mason, b: Building, id: number, r: Rng): void {
  const n = 14;
  const at = (i: number, hx: number, h: number, z: number): V3 => {
    const a = (i / n) * Math.PI;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [Math.sign(c) * Math.abs(c) ** 0.62 * hx, i === 0 || i === n ? -0.8 : s ** 0.7 * h, z];
  };
  const long = 5;
  const burnt = m.f.soot;
  const hit = b.wear ? r.int(long) : -1;
  for (let k = 0; k < long; k++) {
    const z0 = -b.hz + (2 * b.hz * k) / long;
    const z1 = -b.hz + (2 * b.hz * (k + 1)) / long;
    for (let i = 0; i < n; i++) {
      m.f.soot = k === hit && Math.abs(i - n / 2) < 3 ? 0.9 : burnt * 0.3;
      const ring = (hx: number, h: number): Quad => [at(i, hx, h, z1), at(i, hx, h, z0), at(i + 1, hx, h, z0), at(i + 1, hx, h, z1)];
      const u = (i / n) * 20;
      m.block(id, ring(b.hx, b.h), ring(b.hx - 1.9, b.eaves + 0.1), [Clay.Slab, Clay.Inside, Clay.Slab], [z1, u, z0, u, z0, u + 20 / n, z1, u + 20 / n]);
    }
  }
  m.f.soot = 0;
  // Buttresses and the rails of the steel doors that were blown off.
  for (const s of [-1, 1]) for (const z of [-1, 1]) m.box(id, s > 0 ? b.hx - 2 : -b.hx - 0.4, s > 0 ? b.hx + 0.4 : -b.hx + 2, -0.8, 3.2, z > 0 ? b.hz - 0.2 : -b.hz - 0.5, z > 0 ? b.hz + 0.5 : -b.hz + 0.2, Clay.Slab);
}

function ringPoint(a: number, rad: number, y: number): V3 {
  return [Math.sin(a) * rad, y, Math.cos(a) * rad];
}

/** Wall between two circles, cut into chunks. */
function drum(m: Mason, id: number, r0: number, r1: number, y0: number, y1: number, kind: number, sides: number, thick = 0.12): void {
  for (let i = 0; i < sides; i++) {
    const [a, b] = [(i / sides) * Math.PI * 2, ((i + 1) / sides) * Math.PI * 2];
    const u = (r0 + r1) / 2;
    const face = (d: number): Quad => [ringPoint(a, r0 - d, y0), ringPoint(b, r0 - d, y0), ringPoint(b, r1 - d, y1), ringPoint(a, r1 - d, y1)];
    m.block(id, face(0), face(thick), [kind, kind, kind], [a * u, y0, b * u, y0, b * u, y1, a * u, y1]);
  }
}

function silo(m: Mason, b: Building, id: number, r: Rng): void {
  const rad = b.hx / 0.94;
  const sides = 24;
  const tiers = Math.round(b.eaves / 1.8);
  for (let t = 0; t < tiers; t++) drum(m, id, rad, rad, t ? (b.eaves * t) / tiers : -0.7, (b.eaves * (t + 1)) / tiers, Clay.Steel, sides);
  drum(m, id, rad + 0.14, rad + 0.14, b.eaves - 0.12, b.eaves + 0.06, Clay.Steel, sides, 0.3);
  drum(m, id, rad + 0.05, rad * 0.5, b.eaves, b.eaves + 0.55, Clay.Steel, sides, 0.08);
  drum(m, id, rad * 0.5, 0.05, b.eaves + 0.55, b.h, Clay.Steel, 12, 0.04);
  // Stairs wind up the outside, with a rail.
  const from = r.range(0, 6.2);
  const steps = Math.round(b.eaves / 0.28);
  for (let i = 0; i < steps; i++) {
    const a = from + (i * 0.36) / rad;
    const [sin, cos] = [Math.sin(a), Math.cos(a)];
    const y = (b.eaves * (i + 1)) / steps;
    const bend = (p: V3): V3 => [p[0] * cos + p[2] * sin, p[1], -p[0] * sin + p[2] * cos];
    m.box(id, -0.18, 0.18, y - 0.05, y, rad, rad + 0.85, Clay.Tin, bend);
    if (i % 3 === 0) m.box(id, -0.025, 0.025, y, y + 1, rad + 0.8, rad + 0.85, Clay.Tin, bend);
    m.box(id, -0.2, 0.2, y + 0.98, y + 1.03, rad + 0.8, rad + 0.85, Clay.Tin, bend);
  }
}

/** Water tower shaped like a mushroom. */
function tower(m: Mason, b: Building, id: number): void {
  const n = 7;
  const shaft = (t: number): number => 2.5 - 0.75 * Math.sin(t * Math.PI * 0.5);
  const neck = b.eaves - 1.5;
  for (let i = 0; i < n; i++) drum(m, id, shaft(i / n), shaft((i + 1) / n), i ? (neck * i) / n : -0.8, (neck * (i + 1)) / n, Clay.Slab, 12, 0.35);
  const bowl: [number, number][] = [[1.75, neck], [2.6, neck + 0.9], [4.2, neck + 2.3], [5.3, neck + 3.7], [5.5, neck + 4.4], [4.9, b.h - 0.5], [2.6, b.h - 0.1], [0.05, b.h + 0.2]];
  for (let i = 1; i < bowl.length; i++) drum(m, id, bowl[i - 1]![0], bowl[i]![0], bowl[i - 1]![1], bowl[i]![1], Clay.Slab, 16, 0.04);
  m.box(id, -0.05, 0.05, b.h, b.h + 3, -0.05, 0.05, Clay.Tin);
}

/** Steel frame with corrugated sheets and a low roof, open at both ends. */
function shed(m: Mason, w: World, b: Building, entry: number, r: Rng): void {
  const { f } = m;
  const wreck = b.wear === 2;
  const parts = spans(w, b, entry);
  const rise = b.h - b.eaves;
  const under = (x: number): number => b.eaves + rise * (1 - Math.abs(x) / b.hx);
  const loft = (z: number): number => (wreck ? entry : b.first + b.count - (z < 0 ? 2 : 1));
  for (let side = 0; side < 4; side++) {
    const wall = wallFrame(b.hx, b.hz, side);
    for (const p of parts[side]!) {
      const cols = Math.max(1, Math.round((p.u1 - p.u0) / 1.3));
      for (let c = 0; c < cols; c++) {
        const u0 = p.u0 + ((p.u1 - p.u0) * c) / cols;
        const u1 = p.u0 + ((p.u1 - p.u0) * (c + 1)) / cols;
        for (let row = 0; row < 2; row++) {
          if (r.chance(wreck ? (row ? 0.55 : 0.2) : b.wear ? 0.08 : 0.015)) continue;
          const [y0, y1] = [row ? b.eaves / 2 : -0.5, row ? b.eaves : b.eaves / 2 + 0.05];
          const o = r.range(-0.03, 0.03);
          m.block(p.id, corners(wall, u0, u1, o, y0, y1), corners(wall, u0, u1, o - 0.05, y0, y1), [Clay.Tin, Clay.Tin, Clay.Tin]);
        }
      }
      for (const u of [p.u0 + 0.1, p.u1 - 0.1]) m.block(p.id, corners(wall, u - 0.1, u + 0.1, -0.06, -0.5, b.eaves), corners(wall, u - 0.1, u + 0.1, -0.3, -0.5, b.eaves), [Clay.Beam, Clay.Beam, Clay.Beam]);
    }
  }
  // Frames across, which stay when the sheets are gone.
  const frames = Math.round((b.hz * 2) / 3.2);
  for (let i = 0; i <= frames; i++) {
    const z = -b.hz + 0.15 + ((b.hz * 2 - 0.3) * i) / frames;
    for (const s of [-1, 1]) {
      const low = under(s * b.hx) - 0.1;
      const top = under(0) - 0.1;
      const [xa, xb, ya, yb] = s > 0 ? [0, b.hx, top, low] : [-b.hx, 0, low, top];
      if (wreck && r.chance(0.3)) continue;
      const face = (zz: number): Quad => [[xa, ya - 0.22, zz], [xb, yb - 0.22, zz], [xb, yb, zz], [xa, ya, zz]];
      m.block(loft(z), face(z + 0.08), face(z - 0.08), [Clay.Beam, Clay.Beam, Clay.Beam]);
    }
  }
  if (wreck) return;
  const [nx, nz] = [Math.max(3, Math.round(b.hx / 1.6)), Math.max(4, Math.round((b.hz * 2) / 1.7) & ~1)];
  const hole = b.wear ? { x: r.range(-0.7, 0.7) * b.hx, z: r.range(-0.7, 0.7) * b.hz } : null;
  for (const s of [-1, 1]) for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const reach = b.hx + 0.35;
    const [t0, t1] = [(reach * i) / nx, (reach * (i + 1)) / nx];
    const [z0, z1] = [-b.hz - 0.3 + ((b.hz * 2 + 0.6) * j) / nz, -b.hz - 0.3 + ((b.hz * 2 + 0.6) * (j + 1)) / nz];
    if (r.chance(0.02) || (hole && Math.hypot(((t0 + t1) / 2) * s - hole.x, (z0 + z1) / 2 - hole.z) < 1.9)) continue;
    const [za, zb] = s > 0 ? [z1, z0] : [z0, z1];
    const q = (d: number): Quad => [[s * t1, under(t1) + d, za], [s * t1, under(t1) + d, zb], [s * t0, under(t0) + d, zb], [s * t0, under(t0) + d, za]];
    f.soot = b.wear ? r.range(0, 0.4) : 0;
    m.block(loft((z0 + z1) / 2), q(0.06), q(0), [Clay.Tin, Clay.Tin, Clay.Tin], [za, t1, zb, t1, zb, t0, za, t0]);
  }
  // Sheets above the gates.
  for (const g of [-1, 1]) for (let i = 0; i < 6; i++) {
    const [x0, x1] = [-b.hx + (b.hx * i) / 3, -b.hx + (b.hx * (i + 1)) / 3];
    const z = g * (b.hz - 0.02);
    const [l, e] = g > 0 ? [x0, x1] : [x1, x0];
    const q = (zz: number): Quad => [[l, b.eaves, zz], [e, b.eaves, zz], [e, under(e), zz], [l, under(l), zz]];
    m.block(loft(z), q(z), q(z - g * 0.05), [Clay.Tin, Clay.Tin, -1]);
  }
}

/** A mud wall that stands by itself, or what is left of a house. */
export function mudWall(f: FaceBins, s: Solid, y: number, ragged: boolean): void {
  const r = new Rng(hashInt(s.variant, s.id));
  const m = new Mason(f, { x: s.x, y, z: s.z, sin: s.sin, cos: s.cos }, r.int(64) / 64, r);
  const alongX = s.hx > s.hz;
  const half = Math.max(s.hx, s.hz);
  const t = Math.min(s.hx, s.hz);
  const h = s.y1 - y;
  const cols = Math.max(2, Math.round((half * 2) / 1.1));
  const rows = Math.max(1, Math.round(h / 0.95));
  const kind = r.chance(0.5) ? Clay.Bricks : Clay.Roof;
  const turn = (p: V3): V3 => (alongX ? p : [p[2], p[1], -p[0]]);
  f.soot = ragged ? r.range(0, 0.6) : 0;
  let left = h * (ragged ? r.range(0.3, 1) : r.range(0.94, 1));
  for (let c = 0; c < cols; c++) {
    const right = h * (ragged ? r.range(0.3, 1) : r.chance(0.08) ? 0.7 : r.range(0.93, 1));
    const [x0, x1] = [-half + (half * 2 * c) / cols, -half + (half * 2 * (c + 1)) / cols];
    for (let j = 0; j < rows; j++) {
      const y0 = (h * j) / rows;
      if (Math.max(left, right) <= y0 + 0.04) break;
      const top = j === rows - 1 ? h : (h * (j + 1)) / rows;
      const [a, b] = [Math.max(y0, Math.min(left, top)), Math.max(y0, Math.min(right, top))];
      // Mud walls are thicker at the foot.
      const w = (yy: number): number => t * (1.12 - 0.3 * (yy / h));
      const low = j ? y0 : -0.6;
      const q = (s1: number): Quad => (s1 > 0
        ? [turn([x0, low, w(y0)]), turn([x1, low, w(y0)]), turn([x1, b, w(b)]), turn([x0, a, w(a)])]
        : [turn([x0, low, -w(y0)]), turn([x1, low, -w(y0)]), turn([x1, b, -w(b)]), turn([x0, a, -w(a)])]);
      m.block(s.id, q(1), q(-1), [kind, ragged ? Clay.Inside : kind, kind], [x0, low, x1, low, x1, b, x0, a]);
    }
    left = right;
  }
  f.soot = 0;
}
