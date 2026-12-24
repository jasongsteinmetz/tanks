// Draws a generated map as a PNG for checking the layout: node tools/map.mjs [seed] [file] [city|village]
import { writeFileSync, mkdirSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { mapOf } from '../src/shared/maps.ts';
import { World, Kind, within } from '../src/shared/world.ts';

const seed = Number(process.argv[2] ?? 1);
const file = process.argv[3] ?? 'shots/map.png';
const w = new World(seed, mapOf(process.argv[4]));
const HALF = w.half;
const covers = { runway: [120, 118, 112], pad: [110, 104, 94], oil: [14, 12, 10], salt: [190, 184, 170], square: [92, 88, 82], yard: [70, 60, 46], plough: [58, 42, 30], stubble: [84, 76, 44], orchard: [44, 66, 36], wood: [22, 44, 28], grave: [60, 70, 60] };
const ways = { asphalt: [60, 60, 64], cobble: [104, 100, 96], dirt: [84, 66, 48], rail: [60, 60, 70] };
// Distance to the edge of the nearest winding street, for the whole picture at once.
const way = new Map();
const S = 2;
const N = (HALF + 12) * 2 * S;
const px = new Uint8Array(N * N * 3);
const put = (i, j, c) => { if (i >= 0 && j >= 0 && i < N && j < N) px.set(c, (j * N + i) * 3); };
const at = (v) => Math.round((v + HALF + 12) * S);
for (const p of w.paths) {
  for (const [x, z] of p.points) {
    const r = Math.ceil(p.half * S);
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r) way.set((at(z) + j) * N + at(x) + i, ways[p.surface]);
  }
}

for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = i / S - HALF - 12, z = j / S - HALF - 12;
  const h = w.terrain(x, z);
  const road = w.roads.some((r) => { const [a, t] = r.vertical ? [x, z] : [z, x]; return Math.abs(a - r.at) < r.half && t > r.from && t < r.to; });
  const cover = w.patches.find((p) => within(p, x, z));
  const base = w.plan.wet(x, h, z) ? [20, 50, 90] : road ? [70, 70, 74] : (way.get(j * N + i) ?? (cover ? covers[cover.cover] : w.map === 2 ? [150, 122, 84] : [38, 44, 36]));
  put(i, j, base.map((c) => Math.max(0, Math.min(255, c + h * 7))));
}
const colours = { [Kind.Mass]: [150, 150, 165], [Kind.Collapse]: [200, 140, 80], [Kind.Brick]: [230, 90, 70], [Kind.Glass]: [90, 220, 240], [Kind.Metal]: [160, 190, 110], [Kind.Tree]: [40, 160, 60], [Kind.Lamp]: [255, 220, 90], [Kind.Freight]: [150, 90, 60], [Kind.Container]: [80, 120, 200], [Kind.Parapet]: [230, 230, 230], [Kind.Pillar]: [255, 255, 255], [Kind.Edge]: [60, 50, 50], [Kind.Tanker]: [255, 60, 200], [Kind.Pump]: [255, 60, 200], [Kind.Plank]: [190, 130, 70], [Kind.Hay]: [220, 190, 80], [Kind.Hedgehog]: [255, 255, 255], [Kind.Sandbag]: [200, 180, 130], [Kind.Cart]: [170, 120, 80], [Kind.Column]: [200, 200, 220] };
for (const s of w.solids) {
  if (s.y1 < -20) continue;
  const c = colours[s.kind] ?? [190, 190, 120];
  const e = Math.hypot(s.hx, s.hz);
  for (let j = at(s.z - e); j <= at(s.z + e); j++) for (let i = at(s.x - e); i <= at(s.x + e); i++) {
    const dx = i / S - HALF - 12 - s.x, dz = j / S - HALF - 12 - s.z;
    if (Math.abs(dx * s.cos - dz * s.sin) <= s.hx + 0.25 && Math.abs(dx * s.sin + dz * s.cos) <= s.hz + 0.25) put(i, j, c);
  }
}
const dot = (x, z, c, r = 6) => { for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j <= r * r) put(at(x) + i, at(z) + j, c); };
w.commandSites.forEach((p) => dot(p.x, p.z, [255, 0, 0], 9));
w.supplies.forEach((p) => dot(p.x, p.z, p.type ? [0, 255, 120] : [255, 200, 0]));
w.spawns.forEach((team, i) => team.forEach((p) => dot(p.x, p.z, i ? [255, 120, 0] : [0, 160, 255])));

const raw = Buffer.alloc((N * 3 + 1) * N);
for (let j = 0; j < N; j++) Buffer.from(px.buffer, j * N * 3, N * 3).copy(raw, j * (N * 3 + 1) + 1);
const crcT = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = ~0; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]); const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
const head = Buffer.alloc(13); head.writeUInt32BE(N, 0); head.writeUInt32BE(N, 4); head[8] = 8; head[9] = 2;
mkdirSync('shots', { recursive: true });
writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
const count = {};
for (const s of w.solids) count[s.kind] = (count[s.kind] ?? 0) + 1;
console.log(`${w.plan.name}, seed ${seed}: ${w.solids.length} solids, ${w.buildings.length} buildings, ${w.mounds.length} mounds, ${w.fires.length} fires`);
console.log(Object.entries(Kind).map(([k, v]) => `${k} ${count[v] ?? 0}`).join(', '));
