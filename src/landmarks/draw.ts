// Draws a model without a graphics card, so that a program can look at what it made. Four views on
// one sheet, with a tank beside the model for its size.

import { deflateSync } from 'node:zlib';
import { build, type Model } from '../shared/shapes.ts';
import { PICTURES } from './paints.ts';

const TANK = [[0, 0.5, 0, 3.4, 1.2, 6.8, 0x8a2f22], [0, 1.7, 0.3, 2.2, 0.8, 3, 0xa84030]] as const;
type V = [number, number, number];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const SUN = unit([-0.45, 0.75, 0.55]);

interface View {
  eye: V;
  to: V;
  /** Half the angle of view as a slope, across the picture. */
  wide: number;
}

/** Picture as RGB bytes. */
function render(tris: Float32Array, normals: Float32Array, colours: Float32Array, v: View, w: number, h: number): Uint8Array {
  const f = unit([v.to[0] - v.eye[0], v.to[1] - v.eye[1], v.to[2] - v.eye[2]]);
  const r = unit(cross(f, [0, 1, 0]));
  const u = cross(r, f);
  const depth = new Float32Array(w * h);
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // Sky above the horizon, ground below it.
    const d = f[1] + u[1] * (((h / 2 - y) / (w / 2)) * v.wide) ;
    out.set(d > 0 ? [186, 203, 220] : [142, 146, 132], (y * w + x) * 3);
  }
  const k = w / 2 / v.wide;
  for (let i = 0; i < tris.length; i += 9) {
    const p: number[] = [];
    for (let c = 0; c < 9; c += 3) {
      const d: V = [tris[i + c]! - v.eye[0], tris[i + c + 1]! - v.eye[1], tris[i + c + 2]! - v.eye[2]];
      const far = dot(d, f);
      if (far < 0.5) break;
      p.push(w / 2 + (dot(d, r) / far) * k, h / 2 - (dot(d, u) / far) * k, 1 / far);
    }
    if (p.length < 9) continue;
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p as [number, number, number, number, number, number, number, number, number];
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    // Only fronts, as in the game.
    if (area >= 0) continue;
    const n: V = unit([normals[i]! + normals[i + 3]! + normals[i + 6]!, normals[i + 1]! + normals[i + 4]! + normals[i + 7]!, normals[i + 2]! + normals[i + 5]! + normals[i + 8]!]);
    const light = 0.42 + 0.16 * n[1] + 0.62 * Math.max(0, dot(n, SUN));
    const rgb = [0, 1, 2].map((c) => Math.min(255, colours[i / 3 + c]! * light));
    for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)); y < h && y + 0.5 <= Math.max(ay, by, cy); y++) {
      for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)); x < w && x + 0.5 <= Math.max(ax, bx, cx); x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const s = ((px - ax) * (cy - ay) - (cx - ax) * (py - ay)) / area;
        const t = ((bx - ax) * (py - ay) - (px - ax) * (by - ay)) / area;
        if (s < 0 || t < 0 || s + t > 1) continue;
        const z = az + s * (bz - az) + t * (cz - az);
        if (z <= depth[y * w + x]!) continue;
        depth[y * w + x] = z;
        out.set(rgb, (y * w + x) * 3);
      }
    }
  }
  return out;
}

function png(rgb: Uint8Array, w: number, h: number): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const chunk = (name: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(name, 'latin1'), data]);
    let c = 0xffffffff;
    for (const b of body) c = table[(c ^ b) & 255]! ^ (c >>> 8);
    const [len, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    len.writeUInt32BE(data.length);
    sum.writeUInt32BE((c ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rows.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/** From the front (looking along -z), from the right (looking along -x), from a height, and as a driver sees it. */
export function sheet(model: Model, w = 720, h = 640): Buffer {
  const { seen } = build(model);
  const [tris, normals, colours]: [number[], number[], number[]] = [[], [], []];
  let [x0, x1, y1, z0, z1] = [Infinity, -Infinity, 0, Infinity, -Infinity];
  for (const [name, mesh] of seen) {
    const p = model.paints[name]!;
    const c = typeof p === 'string' ? PICTURES[p]! : Number.parseInt(p.color.slice(1), 16);
    for (let i = 0; i < mesh.at.length; i += 3) {
      x0 = Math.min(x0, mesh.at[i]!);
      x1 = Math.max(x1, mesh.at[i]!);
      y1 = Math.max(y1, mesh.at[i + 1]!);
      z0 = Math.min(z0, mesh.at[i + 2]!);
      z1 = Math.max(z1, mesh.at[i + 2]!);
      tris.push(mesh.at[i]!, mesh.at[i + 1]!, mesh.at[i + 2]!);
      normals.push(mesh.normals[i]!, mesh.normals[i + 1]!, mesh.normals[i + 2]!);
      if (i % 9 === 0) colours.push(c >> 16, (c >> 8) & 255, c & 255);
    }
  }
  const tank = build({ paints: Object.fromEntries(TANK.map((t, i) => [`${i}`, { color: `#${t[6].toString(16).padStart(6, '0')}` }])), groups: { main: TANK.map((t, i) => ({ box: [t[3], t[4], t[5]], at: [x1 + 7 + t[0], t[1], z1 - 2 + t[2]], paint: `${i}` })) } });
  [...tank.seen.values()].forEach((m, i) => {
    tris.push(...m.at);
    normals.push(...m.normals);
    for (let k = 0; k < m.at.length; k += 9) colours.push(TANK[i]![6] >> 16, (TANK[i]![6] >> 8) & 255, TANK[i]![6] & 255);
  });
  const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2];
  const wide = Math.max(x1 - x0, z1 - z0);
  const fit = (across: number, tall: number, slope: number): number => Math.max((across / 2) * 1.12, ((tall / 2) * 1.12 * w) / h) / slope;
  const span = Math.max(wide, y1 * 0.9);
  const near = Math.min(90, Math.max(16, span * 0.55));
  const views: View[] = [
    { eye: [cx, y1 * 0.5, z1 + fit(x1 - x0 + 12, y1, 0.3)], to: [cx, y1 * 0.499, z1], wide: 0.3 },
    { eye: [x1 + fit(z1 - z0 + 12, y1, 0.3), y1 * 0.5, cz], to: [x1, y1 * 0.499, cz], wide: 0.3 },
    { eye: [cx - span * 1.35, y1 * 0.6 + span * 0.75, z1 + span * 1.25], to: [cx, y1 * 0.42, cz], wide: 0.42 },
    { eye: [x1 + near * 0.55, 2.6, z1 + near], to: [cx + (x1 - cx) * 0.3, Math.min(y1 * 0.4, near * 0.55), cz + (z1 - cz) * 0.6], wide: 0.85 },
  ];
  const [a, b, c] = [new Float32Array(tris), new Float32Array(normals), new Float32Array(colours)];
  const all = new Uint8Array(w * h * 12).fill(255);
  views.forEach((v, i) => {
    const part = render(a, b, c, v, w - 2, h - 2);
    for (let y = 0; y < h - 2; y++) all.set(part.subarray(y * (w - 2) * 3, (y + 1) * (w - 2) * 3), (((i >> 1) * h + y) * w * 2 + (i % 2) * w) * 3);
  });
  return png(all, w * 2, h * 2);
}
