// Puts a real place on screen, all from its map data: every building gets walls from the template
// pictures, and streets, lamps, cars and trees come from the city.

import * as THREE from 'three/webgpu';
import { hashInt, Rng } from '../../shared/math.ts';
import { CityTree, isPlace, type Land, type P, type PlaceData, points, POST, QUAY } from '../../shared/place.ts';
import { LANDMARKS } from '../../shared/landmarks.ts';
import { Kind, type Solid, type World } from '../../shared/world.ts';
import { sheetOf, startArt, type TemplateArt } from '../templates/art.ts';
import { templateMaterial } from '../templates/material.ts';
import { type Block, plan, type Plan, ShellBuilder, type Site, templateLayout } from '../templates/shell.ts';
import type { Region, StyleName } from '../templates/styles.ts';
import { City } from './city.ts';
import { Face, type FaceBins } from './facade.ts';
import type { Ground } from './ground.ts';
import { landmark } from './landmarks.ts';
import { shaped } from './shaped.ts';
import type { Lights } from './lights.ts';
import { matrixOf } from './buildings.ts';
import { type Broken, Panes } from './panes.ts';
import { Move, type PieceBins } from './pieces.ts';
import { along, PlaceGround } from './placeground.ts';
import { blastWall, boom, OAK, oak, PALM, palm, railing } from './subtropic.ts';
import { rails, wirePost } from './streetcar.ts';
import type { Surfaces } from './textures.ts';

/** Pictures of the last place, kept for a moment in case the same one is built again. */
let kept: { key: string; art: TemplateArt } | null = null;

const landOf = (w: World): Land => {
  if (!isPlace(w.plan)) throw new Error(`${w.plan.name} is no real place`);
  return w.plan.land();
};

export class Place extends City {
  // Set while the city class builds the scene, so they must not be reset afterwards.
  protected declare art: TemplateArt;
  protected declare walls: Panes;

  constructor(world: World, s: Surfaces, lights: Lights) {
    super(world, s, lights);
  }

  /** Resolves when all pictures are on the walls. */
  get ready(): Promise<void> {
    return this.art.ready;
  }

  protected override lay(world: World, s: Surfaces): Ground {
    return new PlaceGround(world, s);
  }

  protected override raise(still: FaceBins, _falling: FaceBins, pieces: PieceBins): void {
    const { world, surfaces: s } = this;
    const { data, lines } = landOf(world);
    const land = landOf(world);
    const streets = lines.flatMap((l, i) => (data.streets[i]!.rank ? l.points : []));
    const standing = new Map(world.buildings.map((b) => [(b.look ?? 0) - 1, b]));
    const list: { site: Site; plan: Plan; id: number; blocks: Block[]; yaw: number }[] = [];
    data.houses.forEach((h, i) => {
      const b = standing.get(i);
      if ((!b && !h.far) || h.own) return;
      const outline = points(h.outline);
      const mid = outline.reduce((m, p): P => [m[0] + p[0] / outline.length, m[1] + p[1] / outline.length], [0, 0] as P);
      let near = Infinity;
      let street: P = [0, 1];
      for (const p of streets) {
        const d = (p[0] - mid[0]) ** 2 + (p[1] - mid[1]) ** 2;
        if (d < near) [near, street] = [d, [p[0] - mid[0], p[1] - mid[1]]];
      }
      const site: Site = { outline, street, seed: hashInt(i, 91) & 0xfffff, style: h.look as StyleName, tags: { ...h.tags, height: String(h.tall / 10) }, y: b?.y ?? Math.min(...outline.map((p) => land.heightAt(...p))) };
      const made = plan(site, data.region as Region, sheetOf);
      if (made) list.push({ site, plan: made, id: h.weak && b ? b.id : -1, blocks: h.boxes.map(([x, z, hx, hz]) => ({ x: x! / 10, z: z! / 10, hx: hx! / 10, hz: hz! / 10 })), yaw: h.yaw / 1024 });
    });
    const own = (data.marks ?? []).flatMap((m) => Object.values(LANDMARKS).find((l) => l.key === m.key)?.own?.pictures ?? []);
    const paints = [...new Set((data.marks ?? []).flatMap((m) => Object.values(m.model?.paints ?? {})).filter((p) => typeof p === 'string'))];
    const pictures = { facades: [...own.flatMap((p) => p.facades), ...(paints.length ? ['church-windows'] : [])], walls: [...own.flatMap((p) => p.walls), ...paints.filter((p) => p.startsWith('wall'))], roofs: [...own.flatMap((p) => p.roofs), ...paints.filter((p) => p.startsWith('roof'))] };
    const key = placeKey(data);
    if (kept && kept.key !== key) kept.art.dispose();
    const art = kept?.key === key ? kept.art : startArt(list.map((e) => e.plan), pictures);
    kept = null;
    this.art = art;
    this.walls = new Panes(templateLayout(() => art.facades.glass));
    const firm = new ShellBuilder(art.sheet, art.layer, this.walls);
    const loose = new ShellBuilder(art.sheet, art.layer, this.walls);
    for (const e of list) {
      if (e.id < 0) firm.add(e.site, e.plan);
      else {
        const entry = world.solids.length + e.id;
        this.state.define(entry, world.buildings[e.id]!.y, Move.Module);
        loose.addFalling(e.site, e.plan, entry, e.blocks, e.yaw);
      }
    }
    for (const mark of data.marks ?? []) {
      const [x, z, yaw] = [mark.at[0]! / 10, mark.at[1]! / 10, mark.yaw / 1024];
      const [sin, cos] = [Math.sin(yaw), Math.cos(yaw)];
      const foot = (mark.foot ?? []).map(([a, b]) => land.heightAt(x + (a! * cos + b! * sin) / 10, z + (b! * cos - a! * sin) / 10));
      const y = foot.length ? foot.reduce((s, h) => s + h, 0) / foot.length : land.heightAt(x, z);
      const model = (mark.model ? shaped.bind(null, mark) : landmark.bind(null, mark.key))(firm, (p) => [x + p[0] * cos + p[2] * sin, y + p[1], z - p[0] * sin + p[2] * cos]);
      if (model) pieces.place(model, new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z), this.rubbleEntry, 0, 0.5);
    }
    this.walls.finish();
    const { noise } = s;
    this.show(firm.build(templateMaterial(art.facades, art.walls, noise, this.walls), templateMaterial(art.roofs, art.walls, noise)), 1300);
    this.show(loose.build(templateMaterial(art.facades, art.walls, noise, this.walls, this.state), templateMaterial(art.roofs, art.walls, noise, null, this.state)), 700);
    this.shore(still, land);
    this.bridges(still, land);
    this.group.add(rails(world, s));
  }

  /** Paved strip and wall along the water. */
  private shore(f: FaceBins, land: Land): void {
    for (const w of land.data.waters) {
      const corners = points(w);
      const sign = corners.reduce((s, p, i) => s + p[0] * corners[(i + 1) % corners.length]![1] - corners[(i + 1) % corners.length]![0] * p[1], 0) > 0 ? 1 : -1;
      const ring: P[] = [];
      corners.forEach((a, i) => {
        const b = corners[(i + 1) % corners.length]!;
        const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 2.5));
        for (let k = 0; k < n; k++) ring.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
      });
      const n = ring.length;
      const out = ring.map((_, i): P => {
        const [a, b] = [ring[(i + n - 1) % n]!, ring[(i + 1) % n]!];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [((b[1] - a[1]) / len) * sign, (-(b[0] - a[0]) / len) * sign];
      });
      const far = (i: number, d: number): P => [ring[i]![0] + out[i]![0] * d, ring[i]![1] + out[i]![1] * d];
      const top = ring.map((_, i) => {
        const [x, z] = far(i, QUAY);
        return Math.max(land.water + 0.7, land.under(x, z) + 0.03);
      });
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const [a, b] = [ring[i]!, ring[j]!];
        if (Math.max(Math.abs(a[0]), Math.abs(a[1])) > land.reach - 6) continue;
        const [c, d] = [far(j, QUAY + 0.6), far(i, QUAY + 0.6)];
        // Where another shore is close, the strip would lie over open water.
        if (land.afloat(...far(i, QUAY)) || land.afloat(...far(j, QUAY))) continue;
        const y0 = land.water - 3.2;
        face(f, [[a[0], top[i]!, a[1]], [b[0], top[j]!, b[1]], [c[0], top[j]!, c[1]], [d[0], top[i]!, d[1]]], [0, 1, 0], Face.Raw);
        face(f, [[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], top[j]!, b[1]], [a[0], top[i]!, a[1]]], [-out[i]![0], 0, -out[i]![1]], Face.Raw);
      }
    }
  }

  /** Arches under every bridge. */
  private bridges(f: FaceBins, land: Land): void {
    for (const b of land.data.bridges) {
      const line = points(b.at);
      const half = b.half / 10 + 0.3;
      const foot = land.water - 2.8;
      const spans = Math.max(1, Math.round((line.length * 3) / 24));
      const top = line.map((p) => land.heightAt(...p));
      const low = line.map((_, i) => {
        const u = ((i / (line.length - 1)) * spans) % 1;
        const lift = Math.sqrt(Math.max(0, 1 - ((u * 2 - 1) / 0.9) ** 2));
        return Math.min(top[i]! - 0.7, foot + (top[i]! - 0.9 - foot) * lift);
      });
      for (let i = 1; i < line.length; i++) {
        const edge = (k: number, side: number, y: number): V3 => {
          const [dx, dz] = along(line, k);
          return [line[k]![0] + dz * side * half, y, line[k]![1] - dx * side * half];
        };
        const [dx, dz] = along(line, i);
        for (const side of [-1, 1]) {
          face(f, [edge(i - 1, side, low[i - 1]!), edge(i, side, low[i]!), edge(i, side, top[i]!), edge(i - 1, side, top[i - 1]!)], [dz * side, 0, -dx * side], Face.Raw);
        }
        face(f, [edge(i - 1, 1, low[i - 1]!), edge(i, 1, low[i]!), edge(i, -1, low[i]!), edge(i - 1, -1, low[i - 1]!)], [0, -1, 0], Face.Raw);
      }
    }
  }

  protected override special(s: Solid, pieces: PieceBins, m: THREE.Matrix4, rnd: number): boolean {
    const { world, state } = this;
    const land = landOf(world);
    const ground = world.plan.height(s.x, s.z);
    if (s.kind === Kind.Tree) {
      const look = s.variant >> 12;
      const n = s.variant % 5;
      state.define(s.id, ground, Move.Topple);
      if (look === CityTree.Palm) pieces.place(this.template(`palm${n}`, () => palm(n)), matrixOf(s, ground, m, (s.y1 - ground) / PALM), s.id, 0, rnd);
      else pieces.place(this.template(`oak${n}`, () => oak(n)), matrixOf(s, ground, m, (s.y1 - ground) / OAK), s.id, 0, rnd);
      return true;
    }
    if (s.kind === Kind.Parapet && s.hx < 0.25) {
      state.define(s.id, ground, Move.Still);
      pieces.place(this.template(`railing${s.hz.toFixed(1)}`, () => railing(s.hz, 1.05)), matrixOf(s, land.under(s.x, s.z), m), s.id, 0, rnd);
      return true;
    }
    if (s.kind === Kind.Lamp && s.hx === POST && land.tram) {
      // The arm reaches over both tracks where they lie side by side.
      const off = [land.tram.there, land.tram.back].map((r) => Math.min(...r.points.map((p) => Math.hypot(p[0] - s.x, p[1] - s.z)))).filter((d) => d < 8);
      const arm = Math.round((Math.max(2.4, ...off) + 0.15) * 4) / 4;
      state.define(s.id, ground, Move.Topple);
      pieces.place(this.template(`post${arm}`, () => ({ geometry: wirePost(arm), loose: false })), matrixOf(s, ground, m), s.id, 0, rnd);
      return true;
    }
    if (s.kind !== Kind.Edge) return false;
    // Blast walls close the streets, and floats the river.
    const across = s.hx > s.hz;
    const n = Math.round((Math.max(s.hx, s.hz) * 2) / 3);
    for (let i = 0; i < n; i++) {
      const at = (i + 0.5) * 3 - n * 1.5;
      const in1 = world.half + 0.5;
      const [x, z] = across ? [s.x + at, Math.sign(s.z) * in1] : [Math.sign(s.x) * in1, s.z + at];
      // The tracks go through between the blast walls.
      if (land.railGap(x, z) < 3) continue;
      const wet = land.afloat(x, z);
      m.makeRotationY(across ? 0 : Math.PI / 2).setPosition(x, wet ? land.water : land.heightAt(x, z), z);
      pieces.place(wet ? this.template('boom', boom) : this.template(`blast${(s.id + i) % 4}`, () => blastWall((s.id + i) % 4)), m, this.rubbleEntry, 0, rnd);
    }
    return true;
  }

  protected override weeds(): void {
    const { world } = this;
    const { data } = landOf(world);
    if (data.dry) return;
    const r = new Rng(hashInt(world.seed, 31));
    this.grass(r, (put) => {
      const n = Math.min(26000, world.half * world.half * 0.16);
      for (let i = 0; i < n; i++) {
        const [x, z] = [r.range(-1, 1) * world.half, r.range(-1, 1) * world.half];
        if (this.ground.softness(x, z) < 0.85 || landOf(world).afloat(x, z) || landOf(world).railGap(x, z) < 1.5) continue;
        put(x, z, data.snow ? r.range(0.4, 1) : r.range(0.35, 0.75));
      }
    });
  }

  override smash(x: number, y: number, z: number, r: number, near = r): Broken[] {
    return [...super.smash(x, y, z, r, near), ...this.walls.smash(x, y, z, r, near)];
  }

  override renew(world: World): void {
    super.renew(world);
    this.walls.mend();
  }

  override dispose(): void {
    super.dispose();
    this.walls.tex.dispose();
    const { data } = landOf(this.world);
    const mine = (kept = { key: placeKey(data), art: this.art });
    setTimeout(() => {
      if (kept !== mine) return;
      mine.art.dispose();
      kept = null;
    });
  }
}

type V3 = [number, number, number];

const placeKey = (d: PlaceData): string => `${d.key}/${d.houses.length}/${(d.marks ?? []).map((m) => m.key).join()}`;

/** Four corners in any order round, as a face that looks along `n`. */
function face(f: FaceBins, c: V3[], n: readonly [number, number, number], kind: number): void {
  const [a, b, d] = [c[0]!, c[1]!, c[3]!];
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]] as const;
  const dot = (u[1] * v[2] - u[2] * v[1]) * n[0] + (u[2] * v[0] - u[0] * v[2]) * n[1] + (u[0] * v[1] - u[1] * v[0]) * n[2];
  const p = dot < 0 ? [c[1]!, c[0]!, c[3]!, c[2]!] : c;
  const upright = Math.abs(n[1]) < 0.5;
  f.at(a[0], a[2]).quad(p.flat(), n, p.flatMap((q) => (upright ? [q[0] * n[2] - q[2] * n[0], q[1]] : [q[0], q[2]])), kind, 0.3);
}
