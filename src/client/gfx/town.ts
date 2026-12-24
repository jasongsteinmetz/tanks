// Puts the old town of Rothenburg on screen. Houses, ground and loose things are drawn the way
// the village draws them. The gate towers, the town wall and the rows beyond the map are its own.

import { hashInt, Rng, smoothstep } from '../../shared/math.ts';
import { ARCH, below, type Gate, GATES, slopeAt, WALL } from '../../shared/rothenburg.ts';
import { type Building, type Solid, Style, type World } from '../../shared/world.ts';
import { NAMES } from './boards.ts';
import type { FaceBins } from './facade.ts';
import { buildTower } from './fine.ts';
import { buildHouse, corners, type Front, Mason, type V3, wallFrame } from './houses.ts';
import { Move } from './pieces.ts';
import { Wall } from './timber.ts';
import { Village } from './village.ts';

export class Town extends Village {
  protected override get level(): boolean {
    return true;
  }

  protected override landmarks(walls: FaceBins): void {
    for (const g of GATES) this.gate(walls, g);
    this.beyond(walls);
  }

  /** The Tauber valley is wooded. Everywhere else the town goes on. */
  protected override wooded(x: number, z: number): number {
    return below(x, z) ? smoothstep(6, 22, slopeAt(x, z)) : 0;
  }

  protected override busy(b: Building): boolean {
    return b.style === Style.Townhouse && !b.hollow;
  }

  protected override nameOf({ building: b }: Front): number {
    return b.style === Style.Hall ? NAMES.indexOf('Rathaus') : -1;
  }

  protected override blind(b: Building): readonly boolean[] {
    const near = this.world.buildings.filter((o) => o !== b && !o.hollow && o.wear < 2 && o.eaves > b.eaves - 1 && Math.hypot(o.x - b.x, o.z - b.z) < b.hx + b.hz + o.hx + o.hz);
    return [0, 1, 2, 3].map((side) => {
      const wall = wallFrame(b.hx, b.hz, side);
      return [0.12, 0.35, 0.65, 0.88].every((t) => {
        const [a, , c] = wall.at(wall.width * t, 0.55, 0);
        const [x, z] = [b.x + a * b.cos + c * b.sin, b.z - a * b.sin + c * b.cos];
        return near.some((o) => Math.abs((x - o.x) * o.cos - (z - o.z) * o.sin) < o.hx && Math.abs((x - o.x) * o.sin + (z - o.z) * o.cos) < o.hz);
      });
    });
  }

  /** Tower over a street: two legs, a round arch, and a tall shaft with a steep roof. */
  private gate(f: FaceBins, g: Gate): void {
    const m = new Mason(f, { x: g.x, y: this.world.plan.height(g.x, g.z), z: g.z, sin: Math.sin(g.yaw), cos: Math.cos(g.yaw) }, 0.35, new Rng(hashInt(Math.round(g.x), 1204)));
    const id = this.rubbleEntry;
    const { half, deep, open } = g;
    const arch = ARCH;
    const spring = arch - 1.9;
    for (const s of [-1, 1]) m.box(id, s > 0 ? open : -half, s > 0 ? half : -open, -1.5, spring, -deep, deep, Wall.Ashlar);
    // The arch, in wedges that share their edges.
    const n = 12;
    const at = (i: number): V3 => [-open * Math.cos((i / n) * Math.PI), spring + (arch - spring - 0.1) * Math.sin((i / n) * Math.PI), 0];
    const top = arch + 0.5;
    for (let i = 0; i < n; i++) {
      const [a, b] = [at(i), at(i + 1)];
      const z = (p: V3, zz: number, y = p[1]): V3 => [p[0], y, zz];
      m.block(id, [z(a, deep), z(b, deep), z(b, deep, top), z(a, deep, top)], [z(a, -deep), z(b, -deep), z(b, -deep, top), z(a, -deep, top)], [Wall.Ashlar, Wall.Ashlar, Wall.Ashlar], [a[0], a[1], b[0], b[1], b[0], top, a[0], top]);
    }
    for (const s of [-1, 1]) m.box(id, s > 0 ? open : -half, s > 0 ? half : -open, spring, top, -deep, deep, Wall.Ashlar);
    if (g.look) {
      this.shine(buildTower(f, this.trim, id, g, this.world.plan.height(g.x, g.z)).lamps, 0, -1, id);
      return;
    }
    // The shaft is a little narrower than its foot.
    const [w, d] = [half - 0.9, deep - 0.25];
    m.box(id, -half - 0.12, half + 0.12, top, top + 0.4, -deep - 0.12, deep + 0.12, Wall.Ashlar);
    const rows = Math.round((g.eaves - top) / 2.4);
    const step = (g.eaves - top - 0.4) / rows;
    for (let j = 0; j < rows; j++) m.box(id, -w, w, top + 0.4 + step * j, top + 0.4 + step * (j + 1), -d, d, j === rows - 1 ? Wall.Plaster : Wall.Rough);
    m.box(id, -w - 0.25, w + 0.25, g.eaves - step - 0.3, g.eaves - step, -d - 0.25, d + 0.25, Wall.Ashlar);
    for (const side of [0, 1, 2, 3]) {
      const wall = wallFrame(w, d, side);
      const mid = wall.width / 2;
      const slit = (u: number, y: number, a: number, b: number, kind: number): void => {
        m.block(id, corners(wall, u - a - 0.16, u + a + 0.16, 0.06, y - b - 0.16, y + b + 0.16), corners(wall, u - a - 0.16, u + a + 0.16, 0, y - b - 0.16, y + b + 0.16), [Wall.Ashlar, -1, Wall.Ashlar]);
        m.card(id, wall.at(u, 0.08, y), wall.right, a, b, kind);
      };
      for (let j = 1; j < rows - 1; j += 2) slit(mid, top + 1.6 + step * j, 0.3, 0.6, Wall.Pane);
      for (const s of [-1, 1]) slit(mid + s * wall.width * 0.24, g.eaves - step * 0.5, 0.42, 0.62, Wall.Pane);
      if (side % 2 === 0) m.card(id, wall.at(mid, 0.14, g.eaves - step * 2 - 0.2), wall.right, 1.25, 1.25, Wall.Clock);
    }
    // Hipped roof with a small bell turret.
    const [rw, rd] = [w + 0.55, d + 0.55];
    const [tw, td, ty] = [1.1, 0.9, g.eaves + g.rise];
    for (const side of [0, 1, 2, 3]) {
      const [lo, hi] = [wallFrame(rw, rd, side), wallFrame(tw, td, side)];
      for (let j = 0; j < 4; j++) {
        const p = (t: number, u: number, inn: number): V3 => {
          const [a, b] = [lo.at(lo.width * u, -inn, g.eaves), hi.at(hi.width * u, -inn, ty)];
          return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        };
        const [t0, t1] = [j / 4, (j + 1) / 4];
        const long = Math.hypot(g.rise, rd - td);
        const uv = (t: number, u: number): [number, number] => [(u - 0.5) * (lo.width + (hi.width - lo.width) * t) + 20, t * long];
        m.block(id, [p(t0, 0, 0), p(t0, 1, 0), p(t1, 1, 0), p(t1, 0, 0)], [p(t0, 0, 0.2), p(t0, 1, 0.2), p(t1, 1, 0.2), p(t1, 0, 0.2)], [Wall.Tiles, Wall.Board, -1], [...uv(t0, 0), ...uv(t0, 1), ...uv(t1, 1), ...uv(t1, 0)]);
      }
      const base = wallFrame(tw + 0.2, td + 0.2, side);
      m.block(id, [base.at(0, 0, ty + 1.8), base.at(base.width, 0, ty + 1.8), [0, ty + 4.6, 0], [0, ty + 4.6, 0]], [base.at(0, -0.1, ty + 1.7), base.at(base.width, -0.1, ty + 1.7), [0, ty + 4.4, 0], [0, ty + 4.4, 0]], [Wall.Slate, Wall.Board, -1], [0, 0, base.width, 0, base.width / 2, 3, base.width / 2, 3]);
    }
    m.box(id, -tw, tw, ty - 0.2, ty + 1.8, -td, td, Wall.Louvre);
  }

  /** Town wall: rough stone, a covered walk along the inner side, and a narrow tiled roof. */
  protected override townWall(s: Solid, y: number, f: FaceBins): void {
    this.state.define(s.id, y, Move.Shatter);
    const m = new Mason(f, { x: s.x, y, z: s.z, sin: s.sin, cos: s.cos }, ((s.variant & 63) / 64), new Rng(s.variant));
    const { half, height } = WALL;
    const l = s.hz;
    const cols = 3;
    for (let c = 0; c < cols; c++) {
      const [z0, z1] = [-l + (2 * l * c) / cols, -l + (2 * l * (c + 1)) / cols];
      for (const [y0, y1] of [[-1.5, 1.6], [1.6, 3.4], [3.4, height - 1.2]] as const) m.box(s.id, -half, half, y0, y1, z0, z1, Wall.Rough);
    }
    // The walk lies on beams on the side of the town, which is the side towards the middle of the map.
    const town = -s.x * s.cos + -(s.z + 30) * -s.sin > 0 ? 1 : -1;
    const x = (a: number, b: number): [number, number] => (town > 0 ? [a, b] : [-b, -a]);
    m.box(s.id, ...x(half, half + 1.5), 3.3, 3.45, -l, l, Wall.Board);
    for (const z of [-l * 0.6, l * 0.6]) {
      m.box(s.id, ...x(half, half + 1.5), 3.08, 3.3, z - 0.09, z + 0.09, Wall.Beam);
      m.box(s.id, ...x(half + 1.32, half + 1.46), 3.45, height - 0.6, z - 0.07, z + 0.07, Wall.Beam);
    }
    m.box(s.id, ...x(half + 1.36, half + 1.43), 4.3, 4.42, -l, l, Wall.Beam);
    m.box(s.id, -half + 0.1, half - 0.35, height - 1.2, height - 0.2, -l, l, Wall.Rough);
    // Roof over wall and walk.
    const [out, inn] = [-half - 0.45, half + 1.9];
    const top = height + 0.75;
    const ridge = 0.15;
    for (const [a, b, ya] of [[out, ridge, height - 0.35], [inn, ridge, height - 1]] as const) {
      const [xa, xb] = [a * town, b * town];
      const long = Math.hypot(b - a, top - ya);
      const [za, zb] = xa < xb ? [-l, l] : [l, -l];
      m.block(s.id, [[xa, ya, za], [xa, ya, zb], [xb, top, zb], [xb, top, za]], [[xa, ya - 0.14, za], [xa, ya - 0.14, zb], [xb, top - 0.14, zb], [xb, top - 0.14, za]], [Wall.Tiles, Wall.Board, Wall.Beam], [za, 0, zb, 0, zb, long, za, long]);
    }
  }

  /** Rows of houses at the limit of the map, where the real town goes on. */
  private beyond(f: FaceBins): void {
    const { world } = this;
    const { half } = world;
    const r = new Rng(1631);
    // They share the entry of things that never move.
    const id = world.buildings.length;
    const empty = { ...world, solids: world.solids, buildings: world.buildings } as World;
    for (let side = 0; side < 4; side++) {
      for (let along = -half - 6; along < half + 6;) {
        const hx = r.range(4.2, 6);
        const hz = r.range(6, 8);
        const mid = along + hx;
        along += hx * 2 + (r.chance(0.25) ? 0.9 : 0.1);
        const out = half + hz + r.range(0.6, 1.4);
        const [x, z] = ([[mid, -out], [out, mid], [-mid, out], [-out, -mid]] as const)[side]!;
        if (this.wooded(Math.max(-half, Math.min(half, x)), Math.max(-half, Math.min(half, z))) > 0.3) continue;
        const yaw = [0, -Math.PI / 2, Math.PI, Math.PI / 2][side]!;
        const eaves = r.range(5.4, 8.4);
        const rise = hx * 1.2;
        const b: Building = {
          id, style: eaves > 7 ? Style.Townhouse : Style.Cottage, x, z, hx, hz, yaw, sin: Math.sin(yaw), cos: Math.cos(yaw), y: world.plan.height(x, z) - 0.2, h: eaves + rise, eaves,
          wear: 0, hollow: false, first: 0, count: 0, front: 0, seed: r.int(1 << 30), mound: -1,
        };
        buildHouse(f, empty, b, [false, true, true, true], this.trim);
      }
    }
  }
}

