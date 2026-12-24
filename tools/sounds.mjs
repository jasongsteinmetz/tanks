// Builds the sound clips in src/client/sounds from the recordings listed in CREDITS.md.
// Usage: node tools/sounds.mjs <folder with the unpacked recordings> [names…]
// Every clip is layered, shaped, brought to one loudness and written as a small MP3. Needs ffmpeg.
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const RATE = 44100;
const OUT = 'src/client/sounds';
const [root, ...only] = process.argv.slice(2);
if (!root) throw new Error('Name the folder with the recordings');
mkdirSync(OUT, { recursive: true });

const files = readdirSync(root, { recursive: true }).map(String).map((f) => f.replaceAll('\\', '/')).filter((f) => /\.(wav|ogg|mp3|flac)$/i.test(f) && !f.includes('__MACOSX'));
const find = (part) => {
  const hit = files.find((f) => f.endsWith(part)) ?? files.find((f) => f.includes(part));
  if (!hit) throw new Error(`No recording called ${part}`);
  return join(root, hit);
};
const cache = new Map();
function read(part) {
  if (!cache.has(part)) cache.set(part, new Promise((done, fail) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-i', find(part), '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-']);
    const got = [];
    p.stdout.on('data', (d) => got.push(d));
    p.on('error', fail);
    p.on('close', () => {
      const b = Buffer.concat(got);
      done(new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3))));
    });
  }));
  return cache.get(part);
}

let seed = 7;
const rand = (a = 0, b = 1) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return a + ((seed >>> 0) / 4294967296) * (b - a);
};
const make = (s) => new Float32Array(Math.round(s * RATE));

/** Two-pole low or high cut. */
function cut(w, f, high = false) {
  const o = (2 * Math.PI * Math.min(f, RATE * 0.45)) / RATE;
  const s = Math.sin(o) / 1.414;
  const c = Math.cos(o);
  const n = 1 / (1 + s);
  const b0 = (high ? (1 + c) / 2 : (1 - c) / 2) * n;
  const b1 = (high ? -(1 + c) : 1 - c) * n;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return w.map((x) => {
    const y = b0 * x + b1 * x1 + b0 * x2 + 2 * c * n * y1 - (1 - s) * n * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  });
}
const speed = (w, r) => {
  const o = new Float32Array(Math.floor(w.length / r));
  for (let i = 0; i < o.length; i++) {
    const p = i * r;
    const k = Math.floor(p);
    o[i] = w[k] + ((w[k + 1] ?? 0) - w[k]) * (p - k);
  }
  return o;
};
const peak = (w) => w.reduce((m, x) => Math.max(m, Math.abs(x)), 1e-6);
const scale = (w, g) => w.map((x) => x * g);
const drive = (w, k) => (k ? w.map((x) => Math.tanh(x * k) / Math.tanh(k)) : w);
/** Starts at the hit, so that a sound comes at once when it should. */
const attack = (w) => {
  const p = peak(w) * 0.06;
  const i = Math.max(0, w.findIndex((x) => Math.abs(x) > p) - 60);
  return w.subarray(i);
};
const fade = (w, len, tail) => {
  const n = Math.min(w.length, Math.round(len * RATE));
  const t = Math.min(n, Math.round(tail * RATE));
  return w.slice(0, n).map((x, i) => x * Math.min(1, i / 40) * (i > n - t ? ((n - i) / t) ** 1.6 : 1));
};
const add = (to, w, at, g) => {
  const o = Math.round(at * RATE);
  for (let i = Math.max(0, -o); i < w.length && i + o < to.length; i++) to[i + o] += w[i] * g;
};
/** Turns the end of a recording into its start, so that it repeats without a seam. */
const seam = (w, s) => {
  const n = Math.round(s * RATE);
  const o = w.slice(0, w.length - n);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    o[i] = w[i] * Math.sqrt(k) + w[w.length - n + i] * Math.sqrt(1 - k);
  }
  return o;
};

/** One layer: `from` recording, `at` seconds, `gain`, `rate`, `low` and `high` cuts, `len` and `tail` seconds, `skip` seconds at the start. */
async function layer({ from, rate = 1, low = 0, high = 0, len = 9, tail = 0.3, skip = 0, keep = false }) {
  let w = await read(from);
  if (skip) w = w.slice(Math.round(skip * RATE));
  if (!keep) w = attack(w);
  if (rate !== 1) w = speed(w, rate);
  if (low) w = cut(w, low);
  if (high) w = cut(w, high, true);
  w = fade(w, len, tail);
  return scale(w, 1 / peak(w));
}
async function stack(seconds, layers, { hard = 1.2, tail = 0.35 } = {}) {
  const w = make(seconds);
  for (const l of layers) add(w, await layer(l), l.at ?? 0, l.gain ?? 1);
  const o = fade(drive(scale(w, 1 / peak(w)), hard), seconds, tail);
  return scale(o, 0.89 / peak(o));
}

const L = (from, gain = 1, more = {}) => ({ from, gain, ...more });
// Real rifles: Springfield 1917, Mosin-Nagant and Arisaka. At under half speed they sound like a cannon, echo included.
const shot = (from, at, gain, rate, more = {}) => ({ from, skip: at - 0.03, gain, rate, len: 3.4 / rate, tail: 2, ...more });
const boom = 'cannon_fire_1.ogg';
const chunky = 'Chunky_Explosion.mp3';
const far = 'Muffled_Distant_Explosion.wav';
const hit = 'cannon_hit_1.ogg';
const wall = 'cannon_hit_wall_no_splash.ogg';
const ship = 'ship_destroyed_short.ogg';
const iron = (n) => `iron clangs - Marker #${n}.wav`;

/** An engine out of recorded thumps: one for each firing cylinder, each cylinder a little different. */
async function engine({ rpm, cylinders, seconds, bark, low, bed, bedRate }) {
  const cycle = 120 / rpm;
  const turns = Math.round(seconds / cycle);
  const w = make(turns * cycle);
  const whole = w.length;
  const wrap = (g, at, gain) => {
    const o = Math.round(at * RATE);
    for (let i = 0; i < g.length; i++) w[(((i + o) % whole) + whole) % whole] += g[i] * gain;
  };
  const grains = [];
  for (const [from, rate, cutAt] of [['explosion_dull.flac', 0.85, 900], ['bfh1_hit_02.ogg', 1.1, 700], ['bfh1_hit_07.ogg', 0.9, 800], [boom, 1.6, 600]]) grains.push(await layer({ from, rate, low: cutAt * bark, high: 28, len: 0.13, tail: 0.11 }));
  const own = Array.from({ length: cylinders }, (_, i) => ({ g: grains[i % 4], gain: rand(0.7, 1.15) * (i % 4 === 3 ? 0.6 : 1), off: rand(-0.04, 0.04) }));
  for (let t = 0; t < turns; t++) for (let i = 0; i < cylinders; i++) {
    const c = own[i];
    wrap(c.g, (t + (i + c.off + rand(-0.02, 0.02)) / cylinders) * cycle, c.gain * rand(0.86, 1.12));
  }
  let o = cut(scale(w, 1 / peak(w)), low);
  const b = seam(await layer({ from: bed, rate: bedRate, low: 1500, len: whole / RATE + 0.6, tail: 0.01, skip: 5, keep: true }), 0.5);
  o = o.map((x, i) => x + (b[i % b.length] ?? 0) * 0.42);
  return level(o, 0.17);
}
/** Brings a loop to an average loudness. */
function level(w, rms) {
  const e = Math.sqrt(w.reduce((s, x) => s + x * x, 0) / w.length);
  const o = w.map((x) => Math.tanh((x * rms) / e / 0.9) * 0.9);
  return o;
}
async function loop(from, seconds, rms, more = {}) {
  const w = await layer({ from, keep: true, len: seconds + 0.6, tail: 0.01, ...more });
  return level(seam(w, Math.min(0.5, w.length / RATE / 4)), rms);
}
/** Track links falling on the road one after the other over a low rumble. */
async function tracks() {
  const seconds = 4;
  const whole = seconds * RATE;
  const w = make(seconds);
  const links = [];
  for (const [from, rate] of [['metal_hit_01.ogg', 0.6], ['bfh1_metal_hit_02.ogg', 0.7], ['bfh1_metal_hit_04.ogg', 0.65], ['bfh1_metal_hit_05.ogg', 0.7], ['metal_sheet_05.ogg', 0.6], ['bfh1_hit_08.ogg', 0.75], ['bfh1_hit_06.ogg', 0.8]]) links.push(await layer({ from, rate, low: 3400, high: 90, len: 0.22, tail: 0.18 }));
  const steps = 76;
  for (let i = 0; i < steps; i++) for (const side of [0, 0.43]) {
    const g = links[Math.floor(rand(0, links.length))];
    const o = Math.round(((i + side + rand(-0.12, 0.12)) / steps) * whole + whole) % whole;
    const v = rand(0.25, 1) * (i % 9 === 4 ? 1.35 : 1);
    for (let k = 0; k < g.length; k++) w[(o + k) % whole] += g[k] * v;
  }
  const rumble = seam(await layer({ from: ship, skip: 4, keep: true, low: 260, len: seconds + 0.6, tail: 0.01 }), 0.5);
  const o = scale(w, 1 / peak(w)).map((x, i) => x + (rumble[i % rumble.length] ?? 0) * 0.35);
  return level(o, 0.13);
}

const RECIPES = {
  mg4: () => stack(0.9, [shot('C_31P.wav', 4.41, 1, 0.86, { len: 0.9, tail: 0.7 }), L('explosion_dull.flac', 0.35)], { hard: 1.6, tail: 0.6 }),
  mg3: () => stack(0.9, [shot('C_31P.wav', 0.35, 1, 0.86, { len: 0.9, tail: 0.7 }), L('explosion_dull.flac', 0.35)], { hard: 1.6, tail: 0.6 }),
  gunbig2: () => stack(4.6, [shot('M_21P.wav', 14.13, 1, 0.33, { len: 6 }), shot('B_24P.wav', 6.73, 0.7, 0.45), L(boom, 0.9, { rate: 0.8, low: 900 }), L(far, 0.8, { rate: 0.75, at: 0.02 })], { hard: 2.6, tail: 2.6 }),
  gun3: () => stack(3.6, [shot('E_18P.wav', 0.38, 1, 0.46), shot('B_16P.wav', 5.97, 0.5, 0.8, { len: 0.5, tail: 0.4 }), L(boom, 0.8, { low: 900, rate: 0.9 }), L(far, 0.4, { at: 0.03 })], { hard: 2.2, tail: 1.8 }),
  gun1: () => stack(3.6, [shot('B_16P.wav', 0.6, 1, 0.43), shot('M_26P.wav', 1.13, 0.5, 0.8, { len: 0.5, tail: 0.4 }), L(boom, 0.8, { low: 900 }), L(far, 0.4, { at: 0.03 })], { hard: 2.2, tail: 1.8 }),
  gun2: () => stack(3.6, [shot('M_21P.wav', 5.01, 1, 0.44), shot('M_21P.wav', 9.15, 0.5, 0.85, { len: 0.5, tail: 0.4 }), L(boom, 0.8, { low: 900, rate: 0.95 }), L(far, 0.4, { at: 0.03 })], { hard: 2.2, tail: 1.8 }),
  gunsmall1: () => stack(2.2, [shot('E_18P.wav', 4.48, 1, 0.68), L(boom, 0.5, { rate: 1.3, low: 900 }), shot('C_28P.wav', 3.25, 0.4, 0.9, { len: 0.4, tail: 0.3 })], { hard: 1.8, tail: 1.2 }),
  gunsmall2: () => stack(2.2, [shot('M_26P.wav', 6.1, 1, 0.66), L(boom, 0.5, { rate: 1.4, low: 900 }), shot('C_28P.wav', 6.02, 0.4, 0.9, { len: 0.4, tail: 0.3 })], { hard: 1.8, tail: 1.2 }),
  gunbig1: () => stack(4.6, [shot('B_16P.wav', 5.97, 1, 0.32), shot('B_24P.wav', 1.3, 0.7, 0.45), L(boom, 0.9, { rate: 0.76, low: 900 }), L(far, 0.8, { rate: 0.8, at: 0.02 })], { hard: 2.6, tail: 2.6 }),
  gunfar1: () => stack(4, [shot('M_21P.wav', 1.03, 1, 0.42, { low: 900 }), L(far, 0.8)], { hard: 1.2, tail: 2.4 }),
  gunfar2: () => stack(4, [shot('B_16P.wav', 0.6, 1, 0.4, { low: 800 }), L(far, 0.8, { rate: 0.88 })], { hard: 1.2, tail: 2.4 }),
  blast1: () => stack(3.2, [L(chunky, 1, { skip: 0.3 }), L(boom, 0.7), L('bfh1_rock_falling_01.ogg', 0.22, { at: 0.5 }), L('bfh1_falling_04.ogg', 0.16, { at: 0.85 })], { hard: 2, tail: 1.5 }),
  blast2: () => stack(3.4, [L(hit, 1), L('bang_03.ogg', 0.6, { rate: 0.6 }), L('bfh1_rock_falling_03.ogg', 0.2, { at: 0.6 })], { hard: 2, tail: 1.6 }),
  blastbig1: () => stack(5.5, [L(chunky, 1, { skip: 0.3, rate: 0.76 }), L(ship, 0.8, { skip: 2.45, len: 5, tail: 3 }), L(far, 0.9, { rate: 0.7 }), L('bfh1_metal_falling_01.ogg', 0.22, { at: 0.9, rate: 0.7 }), L('metal_falling_01.ogg', 0.12, { at: 1.7, rate: 0.7 })], { hard: 2.6, tail: 2.6 }),
  blastsmall1: () => stack(1.5, [L('bang_01.ogg', 1, { rate: 0.75 }), L('explosion_dull.flac', 0.8, { rate: 0.6 }), L('bfh1_rock_falling_02.ogg', 0.25, { at: 0.15 })], { hard: 1.6, tail: 0.7 }),
  blastsmall2: () => stack(1.5, [L('bang_07.ogg', 1, { rate: 0.7 }), L('explosion_dull.flac', 0.8, { rate: 0.6 }), L('bfh1_rock_falling_08.ogg', 0.25, { at: 0.2 })], { hard: 1.6, tail: 0.7 }),
  blastfar1: () => stack(4.5, [L(far, 1, { rate: 0.72 }), L(chunky, 0.3, { low: 350, rate: 0.7, skip: 0.3 })], { tail: 2.6 }),
  blastfar2: () => stack(4.5, [L(far, 1, { rate: 0.62 }), L(hit, 0.4, { low: 320, rate: 0.7 })], { tail: 2.6 }),
  crack: () => stack(0.3, [shot('T_17P.wav', 4.25, 1, 1.3, { high: 900, len: 0.3, tail: 0.25 })], { tail: 0.2 }),
  breech: () => stack(0.6, [L('metal_slam_01.ogg', 1, { rate: 0.7 }), L('bfh1_metal_hit_05.ogg', 0.6, { rate: 0.6 })], { tail: 0.25 }),
  // The game times this one so that the breech closes at 2.7 seconds, when the gun is ready.
  reload: () => stack(2.9, [L('metal_open_01.ogg', 0.5, { rate: 0.7 }), L('bfh1_metal_falling_01.ogg', 0.4, { at: 0.3, rate: 0.9, len: 0.8 }), L('bfh1_wood_hit_02.ogg', 0.4, { at: 1.15, rate: 0.7 }), L('winch - Marker #5.wav', 0.3, { at: 1.35, len: 0.7 }), L('bfh1_metal_hit_05.ogg', 0.5, { at: 2.05, rate: 0.55 }), L('metal_slam_01.ogg', 1, { at: 2.55, rate: 0.68 }), L('metal_hit_03.ogg', 0.35, { at: 2.66, rate: 0.8 })], { tail: 0.1 }),
  ricochet1: () => stack(1.6, [L(iron(3), 1, { rate: 0.9, high: 250 }), L('shot_01.ogg', 0.8), L('bfh1_metal_hit_03.ogg', 0.5, { rate: 0.8 })], { tail: 1 }),
  ricochet2: () => stack(1.6, [L(iron(12), 1, { rate: 0.8, high: 250 }), L('shot_02.ogg', 0.8), L('bfh1_metal_hit_02.ogg', 0.5, { rate: 0.8 })], { tail: 1 }),
  nopen1: () => stack(1.3, [L(iron(7), 0.7, { rate: 0.42, low: 2600 }), L('explosion_dull.flac', 1, { rate: 0.7 }), L('metal_slam_01.ogg', 0.8, { rate: 0.6 })], { hard: 1.8, tail: 0.8 }),
  nopen2: () => stack(1.3, [L(iron(20), 0.7, { rate: 0.4, low: 2600 }), L('explosion_dull.flac', 1, { rate: 0.62 }), L('bfh1_metal_hit_05.ogg', 0.8, { rate: 0.5 })], { hard: 1.8, tail: 0.8 }),
  pen1: () => stack(1.9, [L(wall, 1), shot('M_21P.wav', 5.01, 0.8, 0.6, { len: 1.6, tail: 1 }), L(iron(5), 0.4, { rate: 0.36, low: 2200 }), L('bfh1_metal_falling_02.ogg', 0.25, { at: 0.35, rate: 0.8 })], { hard: 2.2, tail: 0.9 }),
  pen2: () => stack(1.9, [L(hit, 1, { rate: 1.2 }), shot('E_18P.wav', 4.48, 0.8, 0.6, { len: 1.6, tail: 1 }), L('metal_sheet_03.ogg', 0.4, { rate: 0.55, at: 0.03 }), L('metal_falling_01.ogg', 0.15, { at: 0.2, rate: 0.8 })], { hard: 2.2, tail: 0.9 }),
  clang1: () => stack(1, [L(iron(9), 0.8, { rate: 0.55, low: 4000 }), L('bfh1_metal_hit_04.ogg', 1, { rate: 0.7 })], { tail: 0.6 }),
  clang2: () => stack(1, [L(iron(15), 0.8, { rate: 0.5, low: 4000 }), L('bfh1_metal_hit_02.ogg', 1, { rate: 0.7 })], { tail: 0.6 }),
  trackbreak: () => stack(1.9, [L('metal_slam_01.ogg', 1, { rate: 0.7 }), L('bfh1_metal_falling_01.ogg', 0.8, { at: 0.05, rate: 0.75 }), L('winch - Marker #7.wav', 0.6, { at: 0.15, len: 1.4, rate: 0.8 }), L('metal_falling_01.ogg', 0.35, { at: 0.2, rate: 0.7 })], { tail: 0.7 }),
  impact1: () => stack(1.2, [L('explosion_dull.flac', 0.9, { rate: 0.8 }), L('bfh1_rock_breaking_01.ogg', 0.7, { rate: 0.8 }), L('bfh1_rock_falling_02.ogg', 0.4, { at: 0.15 })], { tail: 0.5 }),
  impact2: () => stack(1.2, [L('bfh1_hit_06.ogg', 1, { rate: 0.8 }), L('bfh1_rock_breaking_03.ogg', 0.5, { rate: 0.75 }), L('bfh1_rock_falling_09.ogg', 0.35, { at: 0.12, rate: 0.9 })], { tail: 0.5 }),
  brick1: () => stack(1.9, [L(wall, 1, { low: 3500 }), L('bfh1_rock_falling_01.ogg', 0.6, { at: 0.12, rate: 0.7 }), L('bfh1_rock_falling_03.ogg', 0.4, { at: 0.5, rate: 0.75 }), L('bfh1_rock_breaking_01.ogg', 0.5, { rate: 0.7 })], { tail: 0.8 }),
  brick2: () => stack(1.9, [L(wall, 1, { low: 3000, rate: 0.85 }), L('bfh1_falling_04.ogg', 0.5, { at: 0.08, rate: 0.75 }), L('bfh1_rock_falling_09.ogg', 0.4, { at: 0.45, rate: 0.7 }), L('bfh1_rock_breaking_02.ogg', 0.4, { rate: 0.7 })], { tail: 0.8 }),
  crumble: () => stack(2.4, [L(wall, 0.8, { low: 1800, rate: 0.75 }), L('bfh1_rock_falling_01.ogg', 0.6, { at: 0.2, rate: 0.65 }), L('bfh1_falling_04.ogg', 0.5, { at: 0.5, rate: 0.7 }), L('bfh1_rock_falling_03.ogg', 0.4, { at: 1, rate: 0.7 })], { tail: 1 }),
  collapse: () => stack(6, [L(ship, 1, { skip: 2.4, rate: 0.85, len: 6, tail: 3 }), L(wall, 0.7, { rate: 0.6 }), L(wall, 0.6, { rate: 0.7, at: 0.7 }), L('bfh1_falling_04.ogg', 0.35, { at: 0.5, rate: 0.6 }), L('bfh1_rock_falling_01.ogg', 0.4, { at: 1.3, rate: 0.6 }), L('wood_breaking_01.ogg', 0.25, { at: 0.35, rate: 0.6 }), L('bfh1_rock_falling_03.ogg', 0.3, { at: 2.1, rate: 0.65 }), L('bfh1_falling_01.ogg', 0.2, { at: 2.9, rate: 0.7 })], { hard: 1.8, tail: 2.4 }),
  glass1: () => stack(1.3, [L('bfh1_glass_breaking_06.ogg', 1), L('bfh1_glass_breaking_01.ogg', 0.6, { rate: 0.85 }), L('bfh1_glass_falling_02.ogg', 0.5, { at: 0.25 })], { tail: 0.4 }),
  glass2: () => stack(1.3, [L('bfh1_glass_breaking_04.ogg', 1, { rate: 0.95 }), L('bfh1_glass_breaking_03.ogg', 0.6, { rate: 0.85 }), L('bfh1_glass_falling_03.ogg', 0.5, { at: 0.3 })], { tail: 0.4 }),
  metal1: () => stack(1.2, [L('metal_sheet_03.ogg', 0.7, { rate: 0.7 }), L('bfh1_metal_hit_03.ogg', 1, { rate: 0.75 }), L('bfh1_metal_falling_02.ogg', 0.5, { at: 0.2 })], { tail: 0.5 }),
  metal2: () => stack(1.2, [L('metal_sheet_01.ogg', 0.7, { rate: 0.65 }), L('metal_slam_01.ogg', 1, { rate: 0.8 }), L('bfh1_metal_falling_03.ogg', 0.4, { at: 0.25 })], { tail: 0.5 }),
  wood1: () => stack(1.3, [L('wood_breaking_01.ogg', 1, { rate: 0.7 }), L('bfh1_wood_hit_02.ogg', 0.9, { rate: 0.8 }), L('wood_falling_05.ogg', 0.5, { at: 0.35, rate: 0.8 })], { tail: 0.5 }),
  wood2: () => stack(1.3, [L('wood_cracking_02.ogg', 1, { rate: 0.7 }), L('bfh1_wood_hit_01.ogg', 0.9, { rate: 0.7 }), L('wood_falling_03.ogg', 0.6, { at: 0.3, rate: 0.75 })], { tail: 0.5 }),
  car1: () => stack(1.7, [L('metal_slam_01.ogg', 1, { rate: 0.6 }), L('metal_sheet_03.ogg', 0.7, { rate: 0.55 }), L('bfh1_glass_breaking_04.ogg', 0.45, { at: 0.06 }), L('bfh1_metal_falling_01.ogg', 0.4, { at: 0.3, rate: 0.85 })], { hard: 1.6, tail: 0.6 }),
  car2: () => stack(1.7, [L('bfh1_metal_hit_05.ogg', 1, { rate: 0.5 }), L('metal_sheet_06.ogg', 0.7, { rate: 0.5 }), L('bfh1_glass_breaking_01.ogg', 0.45, { at: 0.08 }), L('metal_falling_01.ogg', 0.2, { at: 0.15, rate: 0.9 })], { hard: 1.6, tail: 0.6 }),
  mg1: () => stack(0.9, [shot('C_28P.wav', 0.61, 1, 0.86, { len: 0.9, tail: 0.7 }), L('explosion_dull.flac', 0.35)], { hard: 1.6, tail: 0.6 }),
  mg2: () => stack(0.9, [shot('C_28P.wav', 9.15, 1, 0.86, { len: 0.9, tail: 0.7 }), L('explosion_dull.flac', 0.35)], { hard: 1.6, tail: 0.6 }),
  smoke: () => stack(1.6, [L('explosion_dull.flac', 1, { rate: 0.9 }), L('fw_02.ogg', 0.3, { at: 0.05, rate: 0.6, low: 4000 })], { tail: 0.8 }),
  ignite: () => stack(1.8, [L(far, 1, { rate: 1.3, len: 0.8, tail: 0.6 }), L('fire-1.wav', 0.8, { at: 0.1, tail: 0.8 })], { tail: 0.8 }),
  launch: () => stack(0.8, [L('explosion_dull.flac', 1, { rate: 0.8 }), L('bang_08.ogg', 0.5, { rate: 0.8 })], { tail: 0.4 }),
  repair: () => stack(1.1, [L('hammer_01.ogg', 1, { rate: 0.8 }), L('tools_03.ogg', 0.7, { at: 0.35 }), L('metal_close_01.ogg', 0.6, { at: 0.6, rate: 0.8 })], { tail: 0.3 }),
  supply: () => stack(0.9, [L('metal_slam_01.ogg', 1, { rate: 0.9 }), L('metal_close_01.ogg', 0.7, { at: 0.2, rate: 0.75 })], { tail: 0.4 }),
  switch: () => stack(0.4, [L('metal_hit_03.ogg', 1, { rate: 0.8 })], { tail: 0.2 }),
  creak: () => stack(1.2, [L('winch - Marker #3.wav', 1, { rate: 0.6, low: 1800, len: 1.2 })], { tail: 0.7 }),
  thunder1: () => stack(9, [L('rain-thunder.ogg', 1, { skip: 21.8, low: 2600, len: 9, tail: 4 }), L(far, 0.5, { rate: 0.55 })], { tail: 4 }),
  thunder2: () => stack(9, [L('rain-thunder.ogg', 1, { skip: 21.8, rate: 0.85, len: 9, tail: 4 }), L(chunky, 0.4, { rate: 0.6, skip: 0.3 })], { tail: 4 }),
  thunderfar: () => stack(9, [L('rain-thunder.ogg', 1, { skip: 23, low: 500, rate: 0.8, len: 9, tail: 4 })], { tail: 5 }),
  engine: () => engine({ rpm: 620, cylinders: 12, seconds: 4, bark: 1, low: 1100, bed: 'engine_sound.mp3', bedRate: 0.55 }),
  enginehigh: () => engine({ rpm: 1500, cylinders: 12, seconds: 4, bark: 1.7, low: 2100, bed: 'engine_sound.mp3', bedRate: 0.85 }),
  clatter: tracks,
  traverse: () => loop('machine_06.ogg', 2.4, 0.12, { rate: 1.1, low: 2600 }),
  rain: () => loop('amb_rain_loop_1.ogg', 16, 0.1, { skip: 20 }),
  fire: () => loop('fire-1.wav', 2.2, 0.12),
};

async function write(name, w) {
  const p = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '1', '-i', '-', '-map_metadata', '-1', '-c:a', 'libmp3lame', '-b:a', name === 'rain' || w.length > 5 * RATE ? '64k' : '80k', join(OUT, `${name}.mp3`)]);
  p.stderr.on('data', (d) => console.log(name, String(d).trim()));
  p.stdin.end(Buffer.from(w.buffer, w.byteOffset, w.byteLength));
  await new Promise((done) => p.on('close', done));
}
let failed = 0;
for (const [name, recipe] of Object.entries(RECIPES)) {
  if (only.length && !only.includes(name)) continue;
  try {
    const w = await recipe();
    const n = Math.min(w.length, Math.round(0.25 * RATE));
    const loud = Math.sqrt(w.subarray(0, n).reduce((s, x) => s + x * x, 0) / n);
    if (w.some((x) => !Number.isFinite(x))) throw new Error('broken numbers');
    await write(name, w);
    console.log(`${name.padEnd(12)} ${(w.length / RATE).toFixed(2)} s  loudness at the start ${loud.toFixed(2)}`);
  } catch (e) {
    failed++;
    console.log(`${name.padEnd(12)} FAILED ${e.message}`);
  }
}
process.exit(failed ? 1 : 0);
