// Landmarks as plain data. A model is a list of simple solids in groups, with rules that repeat them.
// It holds no code, so a model that a program wrote can be sent to every player. This file checks
// such data and turns it into triangles, for the screen as well as for the walls that stop shells.

import { ShapeUtils, Vector2 } from 'three';

export type V2 = readonly [number, number];
export type V3 = readonly [number, number, number];

/** A colour with its shine, or the name of one of the game's wall and roof pictures. */
export type Paint = string | { color: string; rough?: number; metal?: number };

export interface Opening {
  /** Middle of its foot, and width and height with the arch. */
  at: V2;
  size: V2;
  top?: 'flat' | 'round' | 'pointed';
  /** Copies of it: how many, and the way from one to the next. */
  row?: { n: number; step: V2 };
}

/** A corner, or an arc around a middle: x, y, radius, radius, first and last angle in degrees from the right, upwards. */
export type Corner = V2 | { arc: readonly [number, number, number, number, number, number] };

export interface Part {
  // One of these says what it is.
  box?: V3;
  round?: readonly V2[];
  dome?: V2;
  prism?: readonly Corner[];
  wall?: readonly Corner[];
  beam?: readonly V3[];
  lattice?: readonly (readonly [number, number, number, number, number])[];
  use?: string;
  // Measures of some of them.
  h?: number;
  top?: number | readonly V2[];
  thick?: number;
  openings?: readonly Opening[];
  sides?: number;
  hollow?: boolean;
  squash?: V2;
  size?: number | V2;
  bar?: number;
  bays?: number;
  // Where it is.
  at?: V3;
  turn?: number;
  tilt?: V2;
  scale?: number | V3;
  row?: { n: number; step: V3 } | readonly { n: number; step: V3 }[];
  ring?: { n: number; rx?: number; rz?: number; from?: number; to?: number };
  mirror?: 'x' | 'z' | 'xz';
  paint?: string;
  /** False for what neither stops a tank nor a shell. */
  solid?: boolean;
}

export interface Model {
  paints: Readonly<Record<string, Paint>>;
  groups: Readonly<Record<string, readonly Part[]>>;
}

const KINDS = ['box', 'round', 'dome', 'prism', 'wall', 'beam', 'lattice', 'use'] as const;
export const MOST_TRIANGLES = 60_000;
/** Metres from the middle to the farthest thing, and the highest point. */
const REACH = 400;
const TALLEST = 900;

/** Three rows of a matrix: turned axes, then the place. */
type M = readonly [number, number, number, number, number, number, number, number, number, number, number, number];
const ONE: M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const mul = (a: M, b: M): M => {
  const o: number[] = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o.push(a[r * 4]! * b[c]! + a[r * 4 + 1]! * b[4 + c]! + a[r * 4 + 2]! * b[8 + c]! + (c === 3 ? a[r * 4 + 3]! : 0));
  return o as unknown as M;
};
const move = (x: number, y: number, z: number): M => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
const size = (x: number, y: number, z: number): M => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0];
const rad = (d: number): number => (d * Math.PI) / 180;
/** Turns z towards x, as every angle in the game does. */
const spin = (d: number): M => {
  const [s, c] = [Math.sin(rad(d)), Math.cos(rad(d))];
  return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0];
};
const lean = ([x, z]: V2): M => {
  const [s, c, t, d] = [Math.sin(rad(x)), Math.cos(rad(x)), Math.sin(rad(z)), Math.cos(rad(z))];
  return mul([1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0], [d, -t, 0, 0, t, d, 0, 0, 0, 0, 1, 0]);
};
const put = (m: M, x: number, y: number, z: number): [number, number, number] => [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];

/** Triangles of one paint, nine numbers each. */
export interface Mesh {
  at: number[];
  /** Only for round things. Others are flat. */
  normals: number[];
}

type Tri = (a: V3, b: V3, c: V3, na?: V3, nb?: V3, nc?: V3) => void;

const quad = (tri: Tri, a: V3, b: V3, c: V3, d: V3): void => {
  tri(a, b, c);
  tri(a, c, d);
};

/** Corners with their arcs drawn out, counter-clockwise where the second axis points up. */
function corners(list: readonly Corner[]): V2[] {
  const out: V2[] = [];
  for (const c of list) {
    if (!('arc' in c)) {
      out.push(c);
      continue;
    }
    const [x, y, rx, ry, a, b] = c.arc;
    const n = Math.max(2, Math.min(24, Math.ceil(Math.abs(b - a) / 15)));
    for (let i = 0; i <= n; i++) {
      const t = rad(a + ((b - a) * i) / n);
      out.push([x + Math.cos(t) * rx, y + Math.sin(t) * ry]);
    }
  }
  const same = (p: V2, q: V2): boolean => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) < 1e-4;
  const l = out.filter((p, i) => !same(p, out[(i + 1) % out.length]!));
  return ShapeUtils.area(l.map(([x, y]) => new Vector2(x, y))) < 0 ? l.reverse() : l;
}

function hole(o: Opening, x: number, y: number): V2[] {
  const [w, h] = o.size;
  const half = w / 2;
  if (!o.top || o.top === 'flat') return corners([[x - half, y], [x + half, y], [x + half, y + h], [x - half, y + h]]);
  const rise = Math.min(h, o.top === 'round' ? half : w * 0.87);
  if (o.top === 'round') return corners([[x - half, y], [x + half, y], { arc: [x, y + h - rise, half, rise, 0, 180] }]);
  const side = (s: number): V2[] => Array.from({ length: 6 }, (_, i): V2 => {
    const t = (i / 6) * (Math.PI / 3);
    return [x + s * (half - w * (1 - Math.cos(t))), y + h - rise + (Math.sin(t) / Math.sin(Math.PI / 3)) * rise];
  });
  return corners([[x - half, y], [x + half, y], ...side(1), [x, y + h], ...side(-1).reverse()]);
}

const holes = (list: readonly Opening[]): V2[][] => list.flatMap((o) => Array.from({ length: o.row?.n ?? 1 }, (_, i) => hole(o, o.at[0] + i * (o.row?.step[0] ?? 0), o.at[1] + i * (o.row?.step[1] ?? 0))));

/** Slab between z = -t/2 and t/2 with holes through it. */
function slab(tri: Tri, outline: V2[], cuts: V2[][], t: number): void {
  const all = [...outline, ...cuts.flat()];
  const f = ShapeUtils.triangulateShape(outline.map(([x, y]) => new Vector2(x, y)), cuts.map((c) => [...c].reverse().map(([x, y]) => new Vector2(x, y))));
  // Holes go to the triangulation the other way round, so their corners are counted from the back.
  const at: V2[] = [...outline, ...cuts.flatMap((c) => [...c].reverse())];
  if (all.length !== at.length) return;
  for (const [a, b, c] of f as [number, number, number][]) {
    const [p, q, r] = [at[a]!, at[b]!, at[c]!];
    tri([p[0], p[1], t / 2], [q[0], q[1], t / 2], [r[0], r[1], t / 2]);
    tri([p[0], p[1], -t / 2], [r[0], r[1], -t / 2], [q[0], q[1], -t / 2]);
  }
  const rim = (l: V2[]): void => l.forEach((a, i) => {
    const b = l[(i + 1) % l.length]!;
    quad(tri, [a[0], a[1], -t / 2], [b[0], b[1], -t / 2], [b[0], b[1], t / 2], [a[0], a[1], t / 2]);
  });
  rim(outline);
  for (const c of cuts) rim([...c].reverse());
}

/** Solid between two outlines seen from above, with as many corners each. */
function loft(tri: Tri, low: readonly V2[], high: readonly V2[], y0: number, y1: number): void {
  const n = low.length;
  // Seen from above with z towards the viewer, counter-clockwise on paper runs the other way.
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    quad(tri, [low[j]![0], y0, low[j]![1]], [low[i]![0], y0, low[i]![1]], [high[i]![0], y1, high[i]![1]], [high[j]![0], y1, high[j]![1]]);
  }
  const lid = (l: readonly V2[], y: number, up: boolean): void => {
    for (const [a, b, c] of ShapeUtils.triangulateShape(l.map(([x, z]) => new Vector2(x, z)), []) as [number, number, number][]) {
      const p = [l[a]!, l[b]!, l[c]!].map(([x, z]): V3 => [x, y, z]) as [V3, V3, V3];
      if (up) tri(p[0], p[2], p[1]);
      else tri(p[0], p[1], p[2]);
    }
  };
  lid(low, y0, false);
  const wide = Math.max(...high.map((p) => Math.hypot(p[0] - high[0]![0], p[1] - high[0]![1])));
  if (wide > 1e-3) lid(high, y1, true);
}

function turned(tri: Tri, line: readonly V2[], sides: number, loop: boolean): void {
  const l = loop ? [...line, line[0]!] : line;
  // The sum tells whether the outline runs upwards on its outer side.
  const up = loop ? ShapeUtils.area(line.map(([r, y]) => new Vector2(r, y))) > 0 : l.at(-1)![1] >= l[0]![1];
  const run = up ? l : [...l].reverse();
  const smooth = sides >= 14;
  const slope = run.slice(1).map((b, i): V2 => {
    const a = run[i]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[1] - a[1]) / len, (a[0] - b[0]) / len];
  });
  // Soft edges are smoothed over, sharp ones stay.
  const at = (i: number, k: number): V2 => {
    const [own, other] = [slope[i]!, slope[k]];
    if (!other || own[0] * other[0] + own[1] * other[1] < 0.8) return own;
    const [x, y] = [own[0] + other[0], own[1] + other[1]];
    const len = Math.hypot(x, y);
    return [x / len, y / len];
  };
  for (let s = 0; s < sides; s++) {
    const [a, b] = [(s / sides) * Math.PI * 2, ((s + 1) / sides) * Math.PI * 2];
    const p = ([r, y]: V2, t: number): V3 => [Math.sin(t) * r, y, Math.cos(t) * r];
    for (let i = 0; i + 1 < run.length; i++) {
      const [q, w] = [run[i]!, run[i + 1]!];
      const [n0, n1] = [at(i, i - 1), at(i, i + 1)];
      const n = (m: V2, t: number): V3 | undefined => (smooth ? [Math.sin(t) * m[0], m[1], Math.cos(t) * m[0]] : undefined);
      if (q[0] > 1e-4) tri(p(q, a), p(q, b), p(w, b), n(n0, a), n(n0, b), n(n1, b));
      if (w[0] > 1e-4) tri(p(q, a), p(w, b), p(w, a), n(n0, a), n(n1, b), n(n1, a));
    }
    if (loop) continue;
    const [q, w] = [run[0]!, run.at(-1)!];
    if (q[0] > 1e-4) tri([0, q[1], 0], p(q, b), p(q, a));
    if (w[0] > 1e-4) tri([0, w[1], 0], p(w, a), p(w, b));
  }
}

/** Straight bar between two points. `w` lies level, `h` stands. */
function bar(tri: Tri, a: V3, b: V3, w: number, h: number, sides: number): void {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const len = Math.hypot(...d);
  if (len < 1e-4) return;
  const f = d.map((v) => v / len) as unknown as V3;
  const flat = Math.hypot(f[0], f[2]);
  const s: V3 = flat < 1e-3 ? [1, 0, 0] : [f[2] / flat, 0, -f[0] / flat];
  const u: V3 = [f[1] * s[2] - f[2] * s[1], f[2] * s[0] - f[0] * s[2], f[0] * s[1] - f[1] * s[0]];
  const ring = Array.from({ length: sides }, (_, i): V2 => {
    const t = ((i + 0.5) / sides) * Math.PI * 2;
    const k = sides === 4 ? Math.SQRT1_2 : 0.5;
    return [Math.cos(t) * k * w, Math.sin(t) * k * h];
  });
  const at = (p: V3, [x, y]: V2): V3 => [p[0] + s[0] * x + u[0] * y, p[1] + s[1] * x + u[1] * y, p[2] + s[2] * x + u[2] * y];
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    quad(tri, at(a, ring[i]!), at(a, ring[j]!), at(b, ring[j]!), at(b, ring[i]!));
    if (i && j) {
      tri(at(a, ring[0]!), at(a, ring[j]!), at(a, ring[i]!));
      tri(at(b, ring[0]!), at(b, ring[i]!), at(b, ring[j]!));
    }
  }
}

const square = ([, x, z, w, d]: readonly [number, number, number, number, number]): V2[] => [[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2]];

/** Four-sided truss through square rings: posts, level bars and crosses. */
function truss(tri: Tri, p: Part): void {
  const w = p.bar ?? 0.4;
  const rings = p.lattice!;
  const bays = p.bays ?? 1;
  const mix = (a: V2, b: V2, t: number): V2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  for (let i = 0; i + 1 < rings.length; i++) {
    const [r, s] = [rings[i]!, rings[i + 1]!];
    const [a, b] = [square(r), square(s)];
    for (let k = 0; k < bays; k++) {
      const [t0, t1] = [k / bays, (k + 1) / bays];
      const [y0, y1] = [r[0] + (s[0] - r[0]) * t0, r[0] + (s[0] - r[0]) * t1];
      for (let c = 0; c < 4; c++) {
        const e = (c + 1) % 4;
        const [p0, q0, p1, q1] = [mix(a[c]!, b[c]!, t0), mix(a[e]!, b[e]!, t0), mix(a[c]!, b[c]!, t1), mix(a[e]!, b[e]!, t1)];
        const v = ([x, z]: V2, y: number): V3 => [x, y, z];
        bar(tri, v(p0, y0), v(p1, y1), w, w, 4);
        bar(tri, v(p1, y1), v(q1, y1), w * 0.7, w * 0.7, 4);
        bar(tri, v(p0, y0), v(q1, y1), w * 0.5, w * 0.5, 4);
        bar(tri, v(q0, y0), v(p1, y1), w * 0.5, w * 0.5, 4);
      }
    }
  }
}

function shape(p: Part, tri: Tri): void {
  if (p.box) {
    const [w, h, d] = [p.box[0] / 2, p.box[1], p.box[2] / 2];
    loft(tri, [[-w, -d], [w, -d], [w, d], [-w, d]], [[-w, -d], [w, -d], [w, d], [-w, d]], 0, h);
  } else if (p.round || p.dome) {
    const line = p.round ?? Array.from({ length: 9 }, (_, i): V2 => [Math.cos((i / 8) * (Math.PI / 2)) * p.dome![0], Math.sin((i / 8) * (Math.PI / 2)) * p.dome![1]]);
    turned(tri, line.map(([r, y]): V2 => [Math.abs(r) < 1e-4 ? 0 : r, y]), p.sides ?? 24, p.hollow ?? false);
  } else if (p.prism) {
    const low = corners(p.prism);
    const top = p.top ?? 1;
    const mid = low.reduce((s, q): V2 => [s[0] + q[0] / low.length, s[1] + q[1] / low.length], [0, 0] as V2);
    const high = typeof top === 'number' ? low.map(([x, z]): V2 => [mid[0] + (x - mid[0]) * top, mid[1] + (z - mid[1]) * top]) : ShapeUtils.area(p.prism.map((q) => new Vector2(...(q as V2)))) < 0 ? [...top].reverse() : top;
    loft(tri, low, high, 0, p.h!);
  } else if (p.wall) slab(tri, corners(p.wall), holes(p.openings ?? []), p.thick!);
  else if (p.beam) {
    const [w, h] = typeof p.size === 'number' ? [p.size, p.size] : p.size ?? [0.4, 0.4];
    for (let i = 0; i + 1 < p.beam.length; i++) bar(tri, p.beam[i]!, p.beam[i + 1]!, w, h, p.sides ?? 4);
  } else if (p.lattice) truss(tri, p);
}

/** Places of all copies of a part. */
function places(p: Part): M[] {
  const scale = p.scale === undefined ? ONE : typeof p.scale === 'number' ? size(p.scale, p.scale, p.scale) : size(...p.scale);
  const own = mul(move(...(p.at ?? [0, 0, 0])), mul(spin(p.turn ?? 0), mul(p.tilt ? lean(p.tilt) : ONE, mul(scale, p.squash ? size(p.squash[0], 1, p.squash[1]) : ONE))));
  let all: M[] = [own];
  for (const r of p.row ? ('n' in p.row ? [p.row] : p.row) : []) all = Array.from({ length: r.n }, (_, i) => all.map((m) => mul(move(r.step[0] * i, r.step[1] * i, r.step[2] * i), m))).flat();
  if (p.ring) all = circle(p.ring).flatMap((r) => all.map((m) => mul(r, m)));
  if (p.mirror?.includes('x')) all = [...all, ...all.map((m) => mul(size(-1, 1, 1), m))];
  if (p.mirror?.includes('z')) all = [...all, ...all.map((m) => mul(size(1, 1, -1), m))];
  return all;
}

/** Evenly spaced places on a circle or an oval, each looking outwards along its own z. */
function circle({ n, rx, rz, from = 0, to = 360 }: NonNullable<Part['ring']>): M[] {
  const open = Math.abs(to - from) < 359.9;
  const share = (i: number): number => i / (open ? Math.max(1, n - 1) : n);
  if (rx === undefined) return Array.from({ length: n }, (_, i) => spin(from + (to - from) * share(i)));
  const rb = rz ?? rx;
  const at = (t: number): V2 => [Math.sin(t) * rx, Math.cos(t) * rb];
  const steps = 720;
  const sums = [0];
  for (let i = 1; i <= steps; i++) {
    const [a, b] = [i - 1, i].map((k) => at(rad(from + ((to - from) * k) / steps))) as [V2, V2];
    sums.push(sums[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  let k = 0;
  return Array.from({ length: n }, (_, i) => {
    const want = share(i) * sums[steps]!;
    while (k < steps && sums[k + 1]! < want) k++;
    const f = k < steps ? (want - sums[k]!) / (sums[k + 1]! - sums[k]! || 1) : 0;
    const t = rad(from + ((to - from) * (k + f)) / steps);
    const [x, z] = at(t);
    return mul(move(x, 0, z), spin((Math.atan2(Math.sin(t) * rb, Math.cos(t) * rx) * 180) / Math.PI));
  });
}

export interface Built {
  /** What is seen, by paint. */
  seen: Map<string, Mesh>;
  /** Closed solids that stop things, nine numbers for each triangle. */
  firm: number[];
  triangles: number;
}

/** Turns a checked model into triangles. */
export function build(model: Model): Built {
  const seen = new Map<string, Mesh>();
  const firm: number[] = [];
  let triangles = 0;
  const draw = (name: string, base: M, solid: boolean): void => {
    for (const p of model.groups[name]!) for (const m of places(p)) {
      const all = mul(base, m);
      const hard = solid && p.solid !== false;
      if (p.use) {
        draw(p.use, all, hard);
        continue;
      }
      const paint = p.paint!;
      let mesh = seen.get(paint);
      if (!mesh) seen.set(paint, (mesh = { at: [], normals: [] }));
      const { at, normals } = mesh;
      const back = all[0] * (all[5] * all[10] - all[6] * all[9]) - all[1] * (all[4] * all[10] - all[6] * all[8]) + all[2] * (all[4] * all[9] - all[5] * all[8]) < 0;
      // Normals of a shape that was squeezed lean the other way, so they are divided by the scale.
      const k = [0, 1, 2].map((c) => all[c]! ** 2 + all[4 + c]! ** 2 + all[8 + c]! ** 2 || 1);
      const turnBy = (n: V3): V3 => {
        const v = [0, 4, 8].map((r) => (all[r]! * n[0]) / k[0]! + (all[r + 1]! * n[1]) / k[1]! + (all[r + 2]! * n[2]) / k[2]!);
        const len = Math.hypot(...v) || 1;
        return [v[0]! / len, v[1]! / len, v[2]! / len];
      };
      const add = (list: boolean, wall: boolean): Tri => (a, b, c, na, nb, nc) => {
        const [p0, q0, r0] = [put(all, ...a), put(all, ...b), put(all, ...c)];
        const [q, r] = back ? [r0, q0] : [q0, r0];
        const n = [(q[1] - p0[1]) * (r[2] - p0[2]) - (q[2] - p0[2]) * (r[1] - p0[1]), (q[2] - p0[2]) * (r[0] - p0[0]) - (q[0] - p0[0]) * (r[2] - p0[2]), (q[0] - p0[0]) * (r[1] - p0[1]) - (q[1] - p0[1]) * (r[0] - p0[0])];
        const len = Math.hypot(...n);
        if (len < 1e-7) return;
        if (list) {
          if (++triangles > MOST_TRIANGLES) throw new RangeError(`more than ${MOST_TRIANGLES} triangles`);
          at.push(...p0, ...q, ...r);
          if (na && nb && nc) {
            const [u, v, w] = [turnBy(na), turnBy(nb), turnBy(nc)];
            normals.push(...u, ...(back ? w : v), ...(back ? v : w));
          } else for (let i = 0; i < 3; i++) normals.push(n[0]! / len, n[1]! / len, n[2]! / len);
        }
        if (wall) firm.push(...p0, ...q, ...r);
      };
      if (p.lattice) {
        shape(p, add(true, false));
        // A truss stops tanks and shells as if it were filled.
        if (hard) for (let i = 0; i + 1 < p.lattice.length; i++) loft(add(false, true), square(p.lattice[i]!), square(p.lattice[i + 1]!), p.lattice[i]![0], p.lattice[i + 1]![0]);
      } else shape(p, add(true, hard));
    }
  };
  draw('main', ONE, true);
  return { seen, firm, triangles };
}

/** Looks for mistakes, and says where they are. An empty list means that `build` can draw it. */
export function mistakes(input: unknown, pictures: ReadonlySet<string>): string[] {
  const bad: string[] = [];
  const say = (where: string, what: string): void => void (bad.length < 25 && bad.push(`${where}: ${what}`));
  const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!record(input) || !record(input.paints) || !record(input.groups)) return ['The model needs "paints" and "groups"'];
  const { paints, groups } = input;
  for (const [k, p] of Object.entries(paints)) {
    if (typeof p === 'string') {
      if (!pictures.has(p)) say(`paints.${k}`, `there is no picture "${p}"`);
    } else if (!record(p) || !/^#[0-9a-f]{6}$/i.test(String(p.color))) say(`paints.${k}`, 'needs "color" as "#rrggbb", or the name of a picture');
    else for (const f of ['rough', 'metal']) if (p[f] !== undefined && !(Number(p[f]) >= 0 && Number(p[f]) <= 1)) say(`paints.${k}.${f}`, 'must be from 0 to 1');
  }
  if (Object.keys(paints).length > 24) say('paints', 'at most 24');
  if (!Array.isArray(groups.main) || !groups.main.length) say('groups.main', 'must be a list with at least one part');
  const num = (v: unknown, most = REACH): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= most;
  const list = (v: unknown, n: number, most?: number): v is number[] => Array.isArray(v) && v.length === n && v.every((x) => num(x, most));
  const count = (v: unknown, most: number): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= most;
  const corner = (c: unknown): boolean => list(c, 2, TALLEST) || (record(c) && list(c.arc, 6, TALLEST));
  const known = new Set<string>([...KINDS, 'h', 'top', 'thick', 'openings', 'sides', 'hollow', 'squash', 'size', 'bar', 'bays', 'at', 'turn', 'tilt', 'scale', 'row', 'ring', 'mirror', 'paint', 'solid', 'note']);
  for (const [name, parts] of Object.entries(groups)) {
    if (!Array.isArray(parts)) {
      say(`groups.${name}`, 'must be a list');
      continue;
    }
    parts.forEach((p: unknown, i) => {
      const w = `groups.${name}[${i}]`;
      if (!record(p)) return say(w, 'must be an object');
      for (const k of Object.keys(p)) if (!known.has(k)) say(w, `unknown field "${k}"`);
      const kind = KINDS.filter((k) => p[k] !== undefined);
      if (kind.length !== 1) return say(w, `needs exactly one of ${KINDS.join(', ')}`);
      const need = (ok: boolean, what: string): void => void (ok || say(`${w}.${kind[0]}`, what));
      switch (kind[0]!) {
        case 'box': need(list(p.box, 3, TALLEST) && (p.box as number[]).every((v) => v > 0), 'needs [width, height, depth], all above 0'); break;
        case 'round': need(Array.isArray(p.round) && p.round.length >= 2 && p.round.length <= 40 && p.round.every((q) => list(q, 2, TALLEST) && q[0]! >= 0), 'needs 2 to 40 pairs [radius, y]');
          if (p.hollow) need((p.round as unknown[]).length >= 3, 'a hollow one needs a closed outline of at least 3 pairs');
          break;
        case 'dome': need(list(p.dome, 2) && (p.dome as number[]).every((v) => v > 0), 'needs [radius, height]'); break;
        case 'prism': need(Array.isArray(p.prism) && p.prism.length >= 3 && p.prism.length <= 80 && p.prism.every(corner), 'needs 3 to 80 corners [x, z]');
          need(num(p.h, TALLEST) && p.h > 0, 'needs "h" above 0');
          if (Array.isArray(p.top)) need(Array.isArray(p.prism) && p.prism.every((q) => list(q, 2)) && p.top.length === p.prism.length && p.top.every((q) => list(q, 2)), '"top" needs as many corners as the prism, and no arcs');
          else if (p.top !== undefined) need(num(p.top, 20) && p.top >= 0, '"top" is a scale from 0, or a list of corners');
          break;
        case 'wall': need(Array.isArray(p.wall) && ((p.wall.length >= 3 && p.wall.length <= 80) || p.wall.some(record)) && p.wall.every(corner), 'needs 3 to 80 corners [x, y]');
          need(num(p.thick) && p.thick > 0, 'needs "thick" above 0');
          for (const o of Array.isArray(p.openings) ? p.openings : []) need(record(o) && list(o.at, 2, TALLEST) && list(o.size, 2, TALLEST) && (o.size as number[]).every((v) => v > 0) && ['flat', 'round', 'pointed', undefined].includes(o.top as string | undefined) && (o.row === undefined || (record(o.row) && count(o.row.n, 80) && list(o.row.step, 2))), 'an opening needs at [x, y], size [w, h], top flat, round or pointed');
          break;
        case 'beam': need(Array.isArray(p.beam) && p.beam.length >= 2 && p.beam.length <= 60 && p.beam.every((q) => list(q, 3, TALLEST)), 'needs 2 to 60 points [x, y, z]');
          need(p.size === undefined || (num(p.size) && p.size > 0) || (list(p.size, 2) && p.size.every((v) => v > 0)), '"size" is a thickness or [width, height]');
          break;
        case 'lattice': need(Array.isArray(p.lattice) && p.lattice.length >= 2 && p.lattice.length <= 40 && p.lattice.every((q) => list(q, 5, TALLEST) && q[3]! >= 0 && q[4]! >= 0), 'needs 2 to 40 rings [y, x, z, width, depth]');
          if (p.bays !== undefined) need(count(p.bays, 30), '"bays" is a whole number from 1 to 30');
          break;
        case 'use': need(typeof p.use === 'string' && Array.isArray(groups[p.use]), `there is no group "${String(p.use)}"`);
      }
      if (!p.use && !(typeof p.paint === 'string' && Object.hasOwn(paints, p.paint))) say(w, 'needs "paint", one of the names in "paints"');
      if (p.sides !== undefined && !(count(p.sides, 64) && p.sides >= 3)) say(w, '"sides" is from 3 to 64');
      if (p.bar !== undefined && !(num(p.bar, 20) && p.bar > 0)) say(w, '"bar" must be above 0');
      if (p.at !== undefined && !list(p.at, 3, TALLEST)) say(w, '"at" needs [x, y, z]');
      if (p.turn !== undefined && !num(p.turn, 720)) say(w, '"turn" is in degrees');
      if (p.tilt !== undefined && !list(p.tilt, 2, 360)) say(w, '"tilt" needs [about x, about z] in degrees');
      if (p.squash !== undefined && !(list(p.squash, 2, 50) && p.squash.every((v) => v > 0))) say(w, '"squash" needs [x, z] above 0');
      if (p.scale !== undefined && !((num(p.scale, 50) && p.scale > 0) || (list(p.scale, 3, 50) && p.scale.every((v) => v > 0)))) say(w, '"scale" needs a number or [x, y, z] above 0');
      if (p.mirror !== undefined && !['x', 'z', 'xz'].includes(String(p.mirror))) say(w, '"mirror" is x, z or xz');
      for (const r of p.row === undefined ? [] : Array.isArray(p.row) ? p.row : [p.row]) if (!record(r) || !count(r.n, 200) || !list(r.step, 3)) say(w, '"row" needs {"n", "step": [x, y, z]}');
      if (p.ring !== undefined) {
        const r = p.ring;
        if (!record(r) || !count(r.n, 200) || !(['rx', 'rz', 'from', 'to'] as const).every((k) => r[k] === undefined || num(r[k], 720)) || (r.rz !== undefined && r.rx === undefined)) say(w, '"ring" needs {"n"} and may have rx, rz, from, to');
      }
    });
  }
  if (bad.length) return bad;
  // Groups that use each other would never end.
  const open = new Set<string>();
  const loop = (name: string): boolean => {
    if (open.has(name)) return true;
    open.add(name);
    const found = open.size > 8 || (groups[name] as Part[]).some((p) => p.use !== undefined && loop(p.use));
    open.delete(name);
    return found;
  };
  if (loop('main')) return ['groups: they use each other in a circle, or more than 8 deep'];
  try {
    const { seen, triangles } = build(input as unknown as Model);
    if (!triangles) return ['The model is empty'];
    for (const { at } of seen.values()) for (let i = 0; i < at.length; i += 3) {
      if (Math.hypot(at[i]!, at[i + 2]!) > REACH || at[i + 1]! > TALLEST || at[i + 1]! < -30) return ['Something lies more than 400 m from the middle, higher than 900 m or lower than -30 m'];
      if (!Number.isFinite(at[i]! + at[i + 1]! + at[i + 2]!)) return ['Some corners could not be worked out'];
    }
  } catch (e) {
    return [e instanceof RangeError ? `The model has ${e.message}. Use fewer sides, copies or bays` : `The model could not be drawn: ${(e as Error).message}`];
  }
  return [];
}
