// Turns an OpenStreetMap extract into the plan of a real town for the game.
// Usage: node tools/osm.mjs extract.osm [--svg=file.html]    writes src/shared/rothenburgdata.ts
// The extract itself stays out of the repository. Names of contributors are never copied.
import { readFileSync, writeFileSync } from 'node:fs';

const [file] = process.argv.slice(2);
const svgFile = process.argv.find((a) => a.startsWith('--svg='))?.slice(6);
const text = readFileSync(file, 'utf8');
/** Middle and half side of the square: it holds the walled town without the Spital quarter. */
const HALF = 403;
const LAT = 49.3762 + 111 / 111320;
const LON = 10.1792 + 35 / (111320 * Math.cos((49.3762 * Math.PI) / 180));
const KX = 111320 * Math.cos((LAT * Math.PI) / 180);
const EDGE = HALF + 4;

const tagsOf = (s) => Object.fromEntries([...s.matchAll(/<tag k="([^"]*)" v="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const nodes = new Map();
for (const m of text.matchAll(/<node id="(\d+)"[^>]*?lat="([-\d.]+)" lon="([-\d.]+)"(?:\/>|>([\s\S]*?)<\/node>)/g)) nodes.set(m[1], { p: [(+m[3] - LON) * KX, -(+m[2] - LAT) * 111320], tags: tagsOf(m[4] ?? '') });
const ways = new Map();
for (const m of text.matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) ways.set(m[1], { refs: [...m[2].matchAll(/<nd ref="(\d+)"/g)].map((r) => r[1]), tags: tagsOf(m[2]) });
// Houses around a yard are kept as relations: their outer ring carries the tags.
for (const m of text.matchAll(/<relation id="(\d+)"[^>]*>([\s\S]*?)<\/relation>/g)) {
  const tags = tagsOf(m[2]);
  if (!tags.building) continue;
  const outer = [...m[2].matchAll(/<member type="way" ref="(\d+)" role="outer"/g)].map((r) => ways.get(r[1]));
  for (const w of outer) if (w && !w.tags.building) w.tags = { ...tags, ...w.tags };
}
const line = (w) => w.refs.map((r) => nodes.get(r)?.p).filter(Boolean);
const near = (p, pad = 0) => Math.abs(p[0]) < EDGE + pad && Math.abs(p[1]) < EDGE + pad;

const areaOf = (q) => Math.abs(q.reduce((a, p, i) => { const n = q[(i + 1) % q.length]; return a + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2;
/** Smallest turned rectangle around points: middle, half sides and the angle of its z axis. */
function around(q) {
  let best = null;
  for (let i = 0; i < q.length; i++) {
    const n = q[(i + 1) % q.length];
    const len = Math.hypot(n[0] - q[i][0], n[1] - q[i][1]);
    if (len < 0.8) continue;
    const [ux, uz] = [(n[0] - q[i][0]) / len, (n[1] - q[i][1]) / len];
    const a = q.map((p) => p[0] * ux + p[1] * uz);
    const b = q.map((p) => -p[0] * uz + p[1] * ux);
    const [a0, a1, b0, b1] = [Math.min(...a), Math.max(...a), Math.min(...b), Math.max(...b)];
    const area = (a1 - a0) * (b1 - b0);
    if (!best || area < best.area - 0.01) best = { area, ux, uz, a0, a1, b0, b1 };
  }
  return best;
}
/** Keeps the part of a polygon on one side of a line. */
function cut(q, nx, nz, d) {
  const out = [];
  q.forEach((p, i) => {
    const n = q[(i + 1) % q.length];
    const [s, t] = [p[0] * nx + p[1] * nz - d, n[0] * nx + n[1] * nz - d];
    if (s >= 0) out.push(p);
    if (s * t < 0) out.push([p[0] + ((n[0] - p[0]) * s) / (s - t), p[1] + ((n[1] - p[1]) * s) / (s - t)]);
  });
  return out;
}
/** Splits a house with wings into rectangles. */
function boxes(q, depth = 0) {
  const r = around(q);
  if (!r) return [];
  const area = areaOf(q);
  if (area / r.area > 0.8 || depth > 2) {
    // The box has the area of the house.
    const k = Math.sqrt(area / r.area);
    const [a, b] = [(r.a0 + r.a1) / 2, (r.b0 + r.b1) / 2];
    return [{ x: a * r.ux - b * r.uz, z: a * r.uz + b * r.ux, u: ((r.a1 - r.a0) / 2) * k, v: ((r.b1 - r.b0) / 2) * k, ux: r.ux, uz: r.uz }];
  }
  let best = null;
  for (const [nx, nz, lo, hi] of [[r.ux, r.uz, r.a0, r.a1], [-r.uz, r.ux, r.b0, r.b1]]) {
    for (let t = 0.15; t < 0.86; t += 0.05) {
      const d = lo + (hi - lo) * t;
      const [p, o] = [cut(q, nx, nz, d), cut(q, -nx, -nz, -d)];
      const waste = (around(p)?.area ?? 1e9) + (around(o)?.area ?? 1e9);
      if (!best || waste < best.waste) best = { waste, p, o };
    }
  }
  return [...boxes(best.p, depth + 1), ...boxes(best.o, depth + 1)];
}

// ---- streets ----
const WIDTH = { residential: 3.7, living_street: 3.7, unclassified: 3.7, tertiary: 4, secondary: 4.2, pedestrian: 3.8, service: 3.6 };
const BROAD = { Herrngasse: 6.5, Marktplatz: 7, 'Obere Schmiedgasse': 4.3, 'Untere Schmiedgasse': 4.3, Rödergasse: 4.3, Hafengasse: 4.3, Galgengasse: 4.2, Georgengasse: 4, Plönlein: 4 };
let streets = [];
for (const w of ways.values()) {
  const h = w.tags.highway;
  if (!(h in WIDTH) || w.tags.area === 'yes') continue;
  if (h === 'service' && !w.tags.name) continue;
  const name = w.tags.name ?? '';
  streets.push({ name, half: BROAD[name] ?? WIDTH[h], pts: line(w) });
}
// Pieces of the same street are joined end to end.
for (let again = true; again;) {
  again = false;
  for (let i = 0; i < streets.length && !again; i++) for (let j = 0; j < streets.length && !again; j++) {
    const [a, b] = [streets[i], streets[j]];
    if (i === j || a.name !== b.name || a.half !== b.half) continue;
    const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05;
    let pts = null;
    if (same(a.pts.at(-1), b.pts[0])) pts = [...a.pts, ...b.pts.slice(1)];
    else if (same(a.pts.at(-1), b.pts.at(-1))) pts = [...a.pts, ...[...b.pts].reverse().slice(1)];
    else if (same(a.pts[0], b.pts[0])) pts = [...[...a.pts].reverse(), ...b.pts.slice(1)];
    if (!pts) continue;
    a.pts = pts;
    streets.splice(j, 1);
    again = true;
  }
}
/** Cuts a line at the limit of the map. */
function clip(pts, limit) {
  const runs = [];
  let run = [];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    let [t0, t1] = [0, 1];
    for (const k of [0, 1]) for (const s of [1, -1]) {
      const [p, q] = [limit - s * a[k], limit - s * b[k]];
      if (p < 0 && q < 0) t0 = 2;
      else if (p < 0) t0 = Math.max(t0, p / (p - q));
      else if (q < 0) t1 = Math.min(t1, p / (p - q));
    }
    if (t0 >= t1) { if (run.length > 1) runs.push(run); run = []; continue; }
    const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (!run.length) run.push(at(t0));
    run.push(at(t1));
    if (t1 < 1) { runs.push(run); run = []; }
  }
  if (run.length > 1) runs.push(run);
  return runs;
}
const lengthOf = (pts) => pts.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
streets = streets.flatMap((s) => clip(s.pts, HALF + 6).map((pts) => ({ ...s, pts }))).filter((s) => lengthOf(s.pts) > 18);

const toLine = (pts, x, z) => {
  let best = [Infinity, 0, 0];
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1];
    const [dx, dz] = [pts[i][0] - ax, pts[i][1] - az];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    const [px, pz] = [ax + dx * t, az + dz * t];
    const d = Math.hypot(x - px, z - pz);
    if (d < best[0]) best = [d, px, pz];
  }
  return best;
};

// ---- the town wall and its towers ----
const walls = [];
for (const w of ways.values()) if (w.tags.barrier === 'city_wall' || w.tags.historic === 'citywalls') walls.push(...clip(line(w), HALF + 8).filter((p) => lengthOf(p) > 3));

// ---- buildings ----
const LANDMARK = { 'St. Jakob': 'church', Rathaus: 'hall', Franziskanerkirche: 'church' };
let houses = [];
for (const w of ways.values()) {
  const b = w.tags.building;
  if (!b || /roof|wall|garage|shed|hut|cabin|ruins|greenhouse|carport|bridge|gate/.test(b)) continue;
  const q = line(w).slice(0, -1);
  if (q.length < 3 || !q.some((p) => near(p, 4))) continue;
  const area = areaOf(q);
  const name = w.tags.name ?? '';
  const tower = /turm|^burgtor$/i.test(name) && area < 260 && !/hotel|gast|restaurant/i.test(`${b}${w.tags.tourism}`);
  if (area < 34 && !tower) continue;
  const levels = Number(w.tags['building:levels']) || (area > 150 ? 3 : 2);
  const kind = tower ? 'tower' : /church|chapel|cathedral/.test(`${b} ${w.tags.amenity === 'place_of_worship' ? 'church' : ''}`) ? 'church' : /rathaus/i.test(name) ? 'hall' : /barn|warehouse|farm/.test(b) ? 'barn' : 'house';
  for (const o of tower || kind === 'church' ? [boxes(q, 3)[0]] : boxes(q)) {
    if (!o) continue;
    // The ridge runs along the longer side, except where rows of narrow houses turn their gable to the street.
    houses.push({ ...o, levels, kind, name, area, height: Number(w.tags.height) || 0, roof: w.tags['roof:shape'] ?? '' });
  }
}
for (const [id, n] of nodes) if (/turm/i.test(n.tags.name ?? '') && n.tags.height && near(n.p)) houses.push({ x: n.p[0], z: n.p[1], u: 4, v: 4, ux: 1, uz: 0, levels: 6, kind: 'tower', name: n.tags.name, area: 64, height: +n.tags.height, roof: '' });

const corners = (h, pad = 0) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [h.x + a * (h.u + pad) * h.ux - b * (h.v + pad) * h.uz, h.z + a * (h.u + pad) * h.uz + b * (h.v + pad) * h.ux]);
/** Overlap of two boxes along the axis where it is smallest, or 0. */
function overlap(p, q) {
  let least = [Infinity, 0, 0];
  const [cp, cq] = [corners(p), corners(q)];
  for (const [nx, nz] of [[p.ux, p.uz], [-p.uz, p.ux], [q.ux, q.uz], [-q.uz, q.ux]]) {
    const [a, b] = [cp.map((c) => c[0] * nx + c[1] * nz), cq.map((c) => c[0] * nx + c[1] * nz)];
    const o = Math.min(Math.max(...a), Math.max(...b)) - Math.max(Math.min(...a), Math.min(...b));
    if (o <= 0) return [0, 0, 0];
    if (o < least[0]) least = [o, nx, nz];
  }
  return least;
}
/** Takes metres off the side of a box that looks along a direction. */
function shave(h, nx, nz, by) {
  const [a, b] = [nx * h.ux + nz * h.uz, -nx * h.uz + nz * h.ux];
  if (Math.abs(a) > Math.abs(b)) {
    h.u -= by / 2; h.x -= Math.sign(a) * (by / 2) * h.ux; h.z -= Math.sign(a) * (by / 2) * h.uz;
  } else {
    h.v -= by / 2; h.x += Math.sign(b) * (by / 2) * h.uz; h.z -= Math.sign(b) * (by / 2) * h.ux;
  }
}
const firm = (h) => h.kind === 'tower' || h.kind === 'church' || h.kind === 'hall';
const before = houses.length;
for (let round = 0; round < 6; round++) {
  // Streets stay open for a tank.
  for (const h of houses) {
    for (const s of streets) {
      const edge = corners(h);
      let worst = [0, 0, 0];
      for (let i = 0; i < 4; i++) for (let k = 0; k <= 8; k++) {
        const n = edge[(i + 1) % 4];
        const p = [edge[i][0] + ((n[0] - edge[i][0]) * k) / 8, edge[i][1] + ((n[1] - edge[i][1]) * k) / 8];
        const [d, px, pz] = toLine(s.pts, p[0], p[1]);
        const less = s.half + (h.kind === 'tower' ? -s.half : 0.35) - d;
        if (less > worst[0]) worst = [less, px - h.x, pz - h.z];
      }
      if (worst[0] > 0.02 && h.kind !== 'tower') shave(h, worst[1], worst[2], Math.min(worst[0], 3));
    }
  }
  for (let i = 0; i < houses.length; i++) for (let j = i + 1; j < houses.length; j++) {
    const [p, q] = [houses[i], houses[j]];
    if (Math.hypot(p.x - q.x, p.z - q.z) > Math.hypot(p.u, p.v) + Math.hypot(q.u, q.v)) continue;
    let [o, nx, nz] = overlap(p, q);
    if (o < 0.01) continue;
    if ((q.x - p.x) * nx + (q.z - p.z) * nz < 0) [nx, nz] = [-nx, -nz];
    o += 0.06;
    if (firm(p) && !firm(q)) shave(q, -nx, -nz, o);
    else if (firm(q) && !firm(p)) shave(p, nx, nz, o);
    else { shave(p, nx, nz, o / 2); shave(q, -nx, -nz, o / 2); }
  }
  houses = houses.filter((h) => h.u > 2.1 && h.v > 2.1 && (firm(h) || h.u * h.v * 4 > 30));
}
houses = houses.filter((h) => near([h.x, h.z], -Math.min(h.u, h.v) - 3) || (h.kind === 'tower' && near([h.x, h.z], -4)));
const r2 = (v) => Math.round(v * 64) / 64;
const nameOf = (h) => (h.kind === 'house' || h.kind === 'barn' ? '' : h.name);
/** Direction from a house to its street, so that the front looks at it. */
const rows = houses.map((h) => {
  let best = [Infinity, 0, 0];
  for (const s of streets) { const t = toLine(s.pts, h.x, h.z); if (t[0] < best[0]) best = t; }
  // The ridge follows the longer side, which is what most roofs of the town do.
  let [zx, zz, hx, hz] = h.u > h.v ? [h.ux, h.uz, h.v, h.u] : [-h.uz, h.ux, h.u, h.v];
  let [tx, tz] = [best[1] - h.x, best[2] - h.z];
  let a = tx * zz - tz * zx; // along the x axis of the house
  let b = tx * zx + tz * zz;
  const gable = Math.abs(b) / hz > Math.abs(a) / hx;
  if (gable ? b < 0 : a < 0) [zx, zz, a, b] = [-zx, -zz, -a, -b];
  return [r2(h.x), r2(h.z), r2(hx), r2(hz), Math.round(Math.atan2(zx, zz) * 1024), h.levels, { house: 0, barn: 1, church: 2, hall: 3, tower: 4 }[h.kind], gable ? 0 : 1, h.height, best[0] < 24 ? 1 : 0, nameOf(h)];
}).sort((p, q) => p[1] - q[1] || p[0] - q[0]);

const thin = (pts, step) => pts.filter((p, i) => i === 0 || i === pts.length - 1 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) > step);
const flat = (pts) => thin(pts, 0.6).flat().map((v) => Math.round(v * 10) / 10);
const trees = [...nodes.values()].filter((n) => n.tags.natural === 'tree' && near(n.p, -10)).map((n) => n.p);
const water = [...ways.values()].filter((w) => w.tags.natural === 'water' && line(w).some((p) => near(p))).map((w) => { const o = boxes(line(w).slice(0, -1), 3)[0]; return [o.x, o.z, o.u, o.v].map(r2); });
const fountains = [...nodes.values()].filter((n) => (n.tags.amenity === 'fountain' || n.tags.historic === 'fountain') && near(n.p, -8)).map((n) => [...n.p.map(r2), n.tags.name ?? '']);
const list = (v) => v.map((o) => `  ${JSON.stringify(o)},`).join('\n');
writeFileSync('src/shared/rothenburgdata.ts', `// The old town of Rothenburg ob der Tauber, written by tools/osm.mjs. Do not edit by hand.
// Map data © OpenStreetMap contributors, available under the Open Database License (ODbL):
// https://www.openstreetmap.org/copyright. This file is a derived database under the same license.
// Metres from the middle of the map: x to the east, z to the south.

/** x, z, half width, half length along the ridge, angle * 1024, storeys, kind (0 house, 1 barn,
 * 2 church, 3 town hall, 4 tower), front (0 gable, 1 long side), height or 0, 1 beside a street, name. */
export const HOUSES: readonly (readonly [number, number, number, number, number, number, number, number, number, number, string])[] = [
${list(rows)}
];

/** Name, half width, then x and z of every point. */
export const STREETS: readonly (readonly [string, number, readonly number[]])[] = [
${list(streets.map((s) => [s.name, s.half, flat(s.pts)]))}
];

/** The town wall: x and z of every point. */
export const WALLS: readonly (readonly number[])[] = [
${list(walls.map(flat))}
];

export const TREES: readonly number[] = ${JSON.stringify(trees.flat().map((v) => Math.round(v * 10) / 10))};

export const FOUNTAINS: readonly (readonly [number, number, string])[] = [
${list(fountains)}
];
`);
console.log(`${before} boxes, kept ${rows.length}: ${rows.filter((r) => r[9]).length} at a street, ${rows.filter((r) => r[6] === 4).map((r) => `${r[10]} ${r[0]},${r[1]} ${r[8]}`).join('; ')}`);
console.log(`${streets.length} streets, ${Math.round(streets.reduce((a, s) => a + lengthOf(s.pts), 0))} m; ${walls.length} walls, ${Math.round(walls.reduce((a, w) => a + lengthOf(w), 0))} m; ${trees.length} trees; water ${JSON.stringify(water)}`);
for (const r of rows) if (r[6] === 2 || r[6] === 3) console.log('landmark', JSON.stringify(r));
if (svgFile) {
  const S = 1.25;
  const o = (v) => (v * S + 510).toFixed(1);
  let s = '<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" width="1020" height="1020" style="background:#eee;font:9px sans-serif">';
  for (const t of streets) s += `<polyline points="${t.pts.map((p) => `${o(p[0])},${o(p[1])}`).join(' ')}" fill="none" stroke="#9bf" stroke-width="${t.half * 2 * S}"/>`;
  for (const h of houses) s += `<polygon points="${corners(h).map((p) => `${o(p[0])},${o(p[1])}`).join(' ')}" fill="${{ house: '#c98', barn: '#b96', church: '#36c', hall: '#080', tower: '#e00' }[h.kind]}" stroke="#333" stroke-width=".5"/>`;
  for (const w of walls) s += `<polyline points="${w.map((p) => `${o(p[0])},${o(p[1])}`).join(' ')}" fill="none" stroke="#e00" stroke-width="3"/>`;
  s += `<rect x="${o(-HALF)}" y="${o(-HALF)}" width="${HALF * 2 * S}" height="${HALF * 2 * S}" fill="none" stroke="#000"/></svg>`;
  writeFileSync(svgFile, s);
}
