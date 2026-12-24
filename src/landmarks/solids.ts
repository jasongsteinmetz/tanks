// Works out where a model stops tanks and shells. The model is looked at from above through a fine
// grid, and what stands on the ground in there is packed into boxes.

import type { Model } from '../shared/shapes.ts';
import { build } from '../shared/shapes.ts';

/** Middle, half sizes and height of the top. */
export type Box = [number, number, number, number, number];

export interface Firm {
  /** What stops tanks and shells. */
  boxes: Box[];
  /** Steps and platforms that shells pass over. */
  decks: Box[];
  /** Everything the model covers, also what hangs in the air. The heights do not matter. */
  foot: Box[];
  height: number;
  /** Farthest corner from the middle. */
  reach: number;
}

/** A tank passes below what hangs higher than this. */
const CLEAR = 3.2;
/** Lower things only look like steps. */
const STEP = 0.45;
const LOW = 1.7;
const MOST = 70;

export function solids(model: Model): Firm {
  const { firm, seen } = build(model);
  let [x0, x1, z0, z1, height, reach] = [Infinity, -Infinity, Infinity, -Infinity, 0, 0];
  for (let i = 0; i < firm.length; i += 3) {
    x0 = Math.min(x0, firm[i]!);
    x1 = Math.max(x1, firm[i]!);
    z0 = Math.min(z0, firm[i + 2]!);
    z1 = Math.max(z1, firm[i + 2]!);
  }
  for (const { at } of seen.values()) for (let i = 0; i < at.length; i += 3) {
    height = Math.max(height, at[i + 1]!);
    reach = Math.max(reach, Math.hypot(at[i]!, at[i + 2]!));
  }
  if (!firm.length) return { boxes: [], decks: [], foot: [], height, reach };
  const cell = Math.max(0.5, Math.max(x1 - x0, z1 - z0) / 260);
  const [nx, nz] = [Math.ceil((x1 - x0) / cell) + 1, Math.ceil((z1 - z0) / cell) + 1];
  const hits: number[][] = Array.from({ length: nx * nz }, () => []);
  // The grid lies a little askew of round numbers, so that lines rarely run along edges.
  const [ox, oz] = [x0 + cell * 0.487, z0 + cell * 0.513];
  for (let i = 0; i < firm.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = firm.slice(i, i + 9) as [number, number, number, number, number, number, number, number, number];
    const d = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(d) < 1e-9) continue;
    for (let j = Math.max(0, Math.ceil((Math.min(az, bz, cz) - oz) / cell)); j < nz && oz + j * cell <= Math.max(az, bz, cz); j++) {
      for (let k = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - ox) / cell)); k < nx && ox + k * cell <= Math.max(ax, bx, cx); k++) {
        const [px, pz] = [ox + k * cell - ax, oz + j * cell - az];
        const u = (px * (cz - az) - (cx - ax) * pz) / d;
        const v = ((bx - ax) * pz - px * (bz - az)) / d;
        // Faces that look up end a solid, those that look down begin one. The sign goes into the last digit.
        if (u >= 0 && v >= 0 && u + v <= 1) hits[j * nx + k]!.push(Math.round((ay + u * (by - ay) + v * (cy - ay)) * 1000) * 2 + (d < 0 ? 1 : 0));
      }
    }
  }
  const tall = new Float32Array(nx * nz);
  const any = new Float32Array(nx * nz);
  hits.forEach((l, i) => {
    if (l.length < 2) return;
    l.sort((a, b) => a - b);
    let deep = 0;
    let from = 0;
    let top = -Infinity;
    for (const h of l) {
      const y = (h >> 1) / 1000;
      if (!(h & 1)) {
        if (!deep++) from = y;
        continue;
      }
      if (--deep) continue;
      any[i] = 1;
      // Gaps that nobody would notice are closed.
      if (top > -Infinity ? from < top + 1 : from < CLEAR && y > STEP) top = y;
    }
    if (top > STEP) tall[i] = top;
  });
  const pack = (mask: (i: number) => boolean, high: (i: number) => number, most: number, rest: number): Box[] => {
    const left = new Uint8Array(nx * nz);
    let all = 0;
    for (let i = 0; i < left.length; i++) if (mask(i)) all += left[i] = 1;
    const out: Box[] = [];
    let open = all;
    while (open > all * rest && open > 1 && out.length < most) {
      const [a, b, w, d] = largest(left, nx, nz);
      if (w * d < 2) break;
      let sum = 0;
      for (let j = b; j < b + d; j++) for (let i = a; i < a + w; i++) {
        left[j * nx + i] = 0;
        sum += high(j * nx + i);
      }
      open -= w * d;
      out.push([ox + (a + (w - 1) / 2) * cell, oz + (b + (d - 1) / 2) * cell, (w * cell) / 2, (d * cell) / 2, sum / (w * d)].map((v) => Math.round(v * 10) / 10) as Box);
    }
    return out;
  };
  // Towers rise from halls, so tall things are packed first and each layer takes what is left.
  const levels = [2.8, 6, 11, 18, 28, 45, 80, Infinity];
  const areas = levels.slice(1).map((hi, k) => tall.reduce((s, h) => s + (h > (k ? levels[k]! : LOW) && h <= hi ? 1 : 0), 0));
  const whole = areas.reduce((s, a) => s + a, 0) || 1;
  const boxes = areas.flatMap((a, k) => (a ? pack((i) => tall[i]! > (k ? levels[k]! : LOW) && tall[i]! <= levels[k + 1]!, (i) => tall[i]!, Math.max(4, Math.round((MOST * a) / whole)), 0.03) : []));
  return {
    boxes, decks: pack((i) => tall[i]! > STEP && tall[i]! <= LOW, (i) => tall[i]!, 14, 0.06), foot: pack((i) => any[i]! > 0, () => 0, 24, 0.04),
    height: Math.round(height * 10) / 10, reach: Math.round(reach * 10) / 10,
  };
}

/** The largest rectangle of ones: first column and row, width and depth. */
function largest(grid: Uint8Array, nx: number, nz: number): [number, number, number, number] {
  let best: [number, number, number, number] = [0, 0, 0, 0];
  const up = new Int32Array(nx + 1);
  for (let j = 0; j < nz; j++) {
    const stack: number[] = [];
    for (let i = 0; i <= nx; i++) {
      up[i] = i < nx && grid[j * nx + i] ? up[i]! + 1 : 0;
      while (stack.length && up[stack.at(-1)!]! >= up[i]!) {
        const h = up[stack.pop()!]!;
        const a = stack.length ? stack.at(-1)! + 1 : 0;
        if (h * (i - a) > best[2] * best[3]) best = [a, j - h + 1, i - a, h];
      }
      stack.push(i);
    }
  }
  return best;
}
