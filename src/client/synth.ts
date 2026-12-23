// Makes every sound in the game out of noise and tones, once, when the page starts.

export const RATE = 44100;

export type Wave = Float32Array;

let seed = 12345;
/** Small fast random numbers from -1 to 1. */
const white = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return seed / 2147483648;
};
const pick = (a: number, b: number): number => a + ((white() + 1) / 2) * (b - a);

export const make = (seconds: number): Wave => new Float32Array(Math.round(seconds * RATE));

export function noise(seconds: number): Wave {
  const w = make(seconds);
  for (let i = 0; i < w.length; i++) w[i] = white();
  return w;
}

type Shape = 'low' | 'high' | 'band';

/** Filter with a fixed or gliding frequency. */
export function filter(w: Wave, shape: Shape, from: number, q = 0.7, to = from): Wave {
  let z1 = 0;
  let z2 = 0;
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let a1 = 0;
  let a2 = 0;
  for (let i = 0; i < w.length; i++) {
    if (i === 0 || (from !== to && i % 32 === 0)) {
      const f = Math.min(RATE * 0.45, from * (to / from) ** (i / w.length));
      const o = (2 * Math.PI * f) / RATE;
      const s = Math.sin(o) / (2 * q);
      const c = Math.cos(o);
      const n = 1 / (1 + s);
      if (shape === 'low') {
        b0 = ((1 - c) / 2) * n;
        b1 = (1 - c) * n;
        b2 = b0;
      } else if (shape === 'high') {
        b0 = ((1 + c) / 2) * n;
        b1 = -(1 + c) * n;
        b2 = b0;
      } else {
        b0 = s * n;
        b1 = 0;
        b2 = -b0;
      }
      a1 = -2 * c * n;
      a2 = (1 - s) * n;
    }
    const x = w[i]!;
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    w[i] = y;
  }
  return w;
}

/** Quick rise and exponential fall. */
export function decay(w: Wave, attack: number, fall: number): Wave {
  for (let i = 0; i < w.length; i++) {
    const t = i / RATE;
    w[i]! *= Math.min(1, t / Math.max(attack, 1e-4)) * Math.exp(-t / fall);
  }
  return w;
}

export function mix(into: Wave, w: Wave, gain = 1, at = 0): Wave {
  const o = Math.round(at * RATE);
  const n = Math.min(w.length, into.length - o);
  for (let i = 0; i < n; i++) into[i + o]! += w[i]! * gain;
  return into;
}

export function drive(w: Wave, k: number): Wave {
  for (let i = 0; i < w.length; i++) w[i] = Math.tanh(w[i]! * k);
  return w;
}

export function level(w: Wave, peak = 0.95): Wave {
  let m = 0;
  for (const v of w) m = Math.max(m, Math.abs(v));
  if (m > 0) for (let i = 0; i < w.length; i++) w[i]! *= peak / m;
  // Avoid a click at the end.
  const n = Math.min(400, w.length >> 2);
  for (let i = 0; i < n; i++) w[w.length - 1 - i]! *= i / n;
  return w;
}

/** Tone whose pitch glides from one frequency to another. */
export function tone(seconds: number, from: number, to: number, shape: 'sine' | 'saw' | 'square' = 'sine', curve = 1): Wave {
  const w = make(seconds);
  let p = 0;
  for (let i = 0; i < w.length; i++) {
    const k = (i / w.length) ** curve;
    p += (from * (to / from) ** k) / RATE;
    const f = p % 1;
    w[i] = shape === 'sine' ? Math.sin(p * 2 * Math.PI) : shape === 'saw' ? 2 * f - 1 : f < 0.5 ? 1 : -1;
  }
  return w;
}

/** Struck metal: many partials that ring out at their own speed. */
export function ring(seconds: number, base: number, partials: readonly number[], fall: number, rough = 0.3): Wave {
  const w = make(seconds);
  for (const [n, r] of partials.entries()) {
    const f = base * r * (1 + white() * 0.012);
    const a = 1 / (1 + n * 0.45);
    const d = fall / (1 + n * 0.4);
    const ph = pick(0, 6.28);
    for (let i = 0; i < w.length; i++) {
      const t = i / RATE;
      w[i]! += Math.sin(t * f * 6.283 + ph) * a * Math.exp(-t / d);
    }
  }
  if (rough) mix(w, decay(filter(noise(seconds), 'band', base * 5, 0.8), 0.0005, fall * 0.14), rough * partials.length * 0.5);
  return w;
}

const PLATE = [1, 1.61, 2.27, 2.95, 3.9, 4.61, 5.83, 7.2];

/** Repeats a sound off the walls of the street, duller each time. */
export function echo(w: Wave, taps: readonly (readonly [number, number, number])[]): Wave {
  const dry = w.slice();
  for (const [at, gain, cut] of taps) mix(w, filter(dry.slice(0, Math.max(1, w.length - Math.round(at * RATE))), 'low', cut), gain, at);
  return w;
}

/** Makes the end of a loop flow into its start. */
export function loop(w: Wave, blend = 0.25): Wave {
  const n = Math.round(blend * RATE);
  const out = w.slice(0, w.length - n);
  for (let i = 0; i < n; i++) {
    const k = i / n;
    out[i] = out[i]! * Math.sqrt(k) + w[out.length + i]! * Math.sqrt(1 - k);
  }
  return out;
}

const STREET = [[0.19, 0.34, 1500], [0.33, 0.26, 1000], [0.52, 0.2, 700], [0.83, 0.14, 480], [1.25, 0.08, 320]] as const;

function gun(size: number): Wave {
  const w = make(2.9);
  mix(w, decay(filter(noise(0.05), 'high', 1500), 0.0002, 0.006), 1.5);
  mix(w, decay(filter(noise(0.4), 'low', 2600 / size, 0.6, 300), 0.0006, 0.05), 1.5);
  mix(w, decay(tone(0.9, 120 / size, 27, 'sine', 0.4), 0.002, 0.2 * size), 1.9);
  mix(w, decay(filter(noise(1.6), 'low', 420 / size, 0.7, 70), 0.004, 0.36 * size), 1.6);
  drive(w, 2.4);
  echo(w, STREET);
  return level(w);
}

function blast(size: number): Wave {
  const w = make(2.4 + size * 1.3);
  mix(w, decay(filter(noise(0.08), 'high', 900), 0.0003, 0.012), 1);
  mix(w, decay(tone(1.4, 95, 20, 'sine', 0.35), 0.003, 0.3 + size * 0.14), 2);
  mix(w, decay(filter(noise(w.length / RATE), 'low', 1500, 0.6, 60), 0.004, 0.4 + size * 0.28), 2.4);
  // Bits that rain down afterwards.
  for (let i = 0; i < 26 * size; i++) mix(w, decay(filter(noise(0.09), 'band', pick(500, 3600), 1.8), 0.0005, pick(0.006, 0.024)), pick(0.05, 0.24), pick(0.35, 1.7 + size * 0.7));
  drive(w, 1.9);
  echo(w, STREET);
  return level(w);
}

function thunder(near: boolean): Wave {
  const w = make(near ? 6 : 7.5);
  if (near) for (let i = 0; i < 9; i++) mix(w, decay(filter(noise(0.25), 'high', 700), 0.0004, pick(0.01, 0.05)), pick(0.4, 1), pick(0, 0.32) ** 1.2);
  for (let i = 0; i < (near ? 9 : 7); i++) {
    const at = pick(0, near ? 2.4 : 3.6);
    mix(w, decay(filter(noise(2.6), 'low', pick(110, near ? 480 : 200), 0.7, 45), pick(0.02, 0.3), pick(0.35, 0.95)), pick(0.4, 1), at);
  }
  drive(w, 1.4);
  return level(filter(w, 'high', 22));
}

function clank(base: number, fall: number, thud: number): Wave {
  const w = make(fall * 5 + 0.1);
  mix(w, ring(w.length / RATE, base, PLATE, fall), 0.5);
  mix(w, decay(filter(noise(0.12), 'low', 500), 0.0005, 0.03), thud);
  return w;
}

function reload(): Wave {
  // Open the breech, throw out the case, ram the shell, close the breech.
  const w = make(2.6);
  mix(w, clank(310, 0.07, 1), 0.7, 0.02);
  mix(w, ring(0.8, 880, [1, 2.7, 5.2, 7.9], 0.2, 0.1), 0.24, 0.3);
  mix(w, ring(0.6, 1010, [1, 2.7, 5.2], 0.12, 0.1), 0.14, 0.52);
  mix(w, decay(filter(noise(0.3), 'band', 1600, 1.2, 700), 0.05, 0.11), 0.5, 1.02);
  mix(w, clank(210, 0.05, 1.5), 0.8, 1.3);
  mix(w, decay(filter(noise(0.24), 'band', 2300, 1.4, 1100), 0.04, 0.07), 0.4, 1.72);
  mix(w, clank(175, 0.09, 1.9), 1, 1.95);
  mix(w, clank(520, 0.04, 0.4), 0.4, 2.07);
  return level(w, 0.9);
}

function ricochet(): Wave {
  const w = make(1.3);
  mix(w, clank(740, 0.12, 0.6), 0.7);
  const s = make(1.1);
  let p = 0;
  for (let i = 0; i < s.length; i++) {
    const t = i / RATE;
    const f = (2900 * Math.exp(-t * 1.5) + 420) * (1 + 0.035 * Math.sin(t * 190));
    p += f / RATE;
    s[i] = (Math.sin(p * 6.283) + 0.4 * Math.sin(p * 12.57)) * Math.exp(-t * 3.4) * Math.min(1, t * 60);
  }
  mix(w, s, 0.55, 0.015);
  return level(echo(w, [[0.16, 0.25, 2600], [0.31, 0.14, 1800]]));
}

function engine(): Wave {
  // Twelve cylinders firing unevenly. The page changes the speed of this loop.
  const n = 96;
  const w = make(2);
  const step = w.length / n;
  for (let i = 0; i < n + 3; i++) {
    const k = 0.75 + 0.25 * Math.sin(i * 2.4) + pick(-0.1, 0.1);
    const b = make(0.075);
    for (let j = 0; j < b.length; j++) {
      const t = j / RATE;
      b[j] = (Math.sin(t * 2 * Math.PI * 62) * Math.exp(-t * 52) + white() * 0.34 * Math.exp(-t * 120)) * k;
    }
    const at = Math.round((i % n) * step + pick(-30, 30));
    for (let j = 0; j < b.length; j++) w[(at + j + w.length) % w.length]! += b[j]!;
  }
  return level(filter(drive(w, 1.6), 'low', 1900), 0.8);
}

function clatter(): Wave {
  const w = make(1.6);
  const n = 16;
  for (let i = 0; i < n; i++) {
    const at = (i / n) * 1.6 + pick(0, 0.02);
    const c = ring(0.09, pick(620, 900), [1, 2.3, 3.7, 5.1], pick(0.012, 0.03), 0.7);
    mix(w, c, pick(0.4, 1), Math.min(at, 1.5));
    mix(w, decay(filter(noise(0.06), 'low', 420), 0.001, 0.02), 0.8, Math.min(at + 0.03, 1.5));
  }
  return level(w, 0.7);
}

function rain(): Wave {
  const w = filter(noise(5), 'high', 900, 0.5);
  filter(w, 'low', 7000, 0.6);
  for (let i = 0; i < w.length; i++) w[i]! *= 0.2;
  for (let i = 0; i < 1500; i++) mix(w, decay(tone(0.02, pick(1400, 4200), pick(900, 2200)), 0.0006, 0.004), pick(0.02, 0.15), pick(0, 4.96));
  return level(loop(w), 0.5);
}

function patter(): Wave {
  const w = make(3);
  for (let i = 0; i < 560; i++) mix(w, ring(0.04, pick(1100, 3400), [1, 1.7, 2.9], 0.006, 0.5), pick(0.05, 0.4), pick(0, 2.94));
  return level(loop(w), 0.5);
}

function wind(): Wave {
  const w = noise(9);
  let a = 0;
  let b = 0;
  let c = 0;
  for (let i = 0; i < w.length; i++) {
    const t = i / RATE;
    const f = 280 + 190 * Math.sin((t * 2 * Math.PI) / 8.75) + 100 * Math.sin((t * 6 * Math.PI) / 8.75 + 1);
    const k = 1 - Math.exp((-2 * Math.PI * f) / RATE);
    a += (w[i]! - a) * k;
    b += (a - b) * k;
    c += (b - c) * 0.004;
    w[i] = (b - c) * (0.7 + 0.3 * Math.sin((t * 4 * Math.PI) / 8.75));
  }
  return level(loop(w), 0.6);
}

function fire(): Wave {
  const w = filter(noise(4), 'low', 380);
  for (let i = 0; i < w.length; i++) w[i]! *= 0.5 + 0.2 * Math.sin(i * 0.0007);
  for (let i = 0; i < 130; i++) mix(w, decay(filter(noise(0.03), 'band', pick(900, 5200), 1.5), 0.0003, pick(0.001, 0.007)), pick(0.2, 1.3), pick(0, 3.9));
  return level(loop(w), 0.6);
}

function siren(): Wave {
  const w = make(8);
  let p = 0;
  for (let i = 0; i < w.length; i++) {
    const t = i / RATE;
    const f = 430 + 230 * (0.5 - 0.5 * Math.cos((t * 2 * Math.PI) / 4));
    p += f / RATE;
    w[i] = Math.tanh(Math.sin(p * 6.283) * 1.6) * 0.5;
  }
  echo(w, [[0.4, 0.5, 700], [0.9, 0.35, 500]]);
  return level(filter(w, 'low', 900), 0.5);
}

function alarm(): Wave {
  const w = make(1.2);
  for (let i = 0; i < w.length; i++) {
    const t = i / RATE;
    const f = t % 0.6 < 0.3 ? 1250 : 940;
    w[i] = Math.tanh(Math.sin(t * f * 6.283) * 3) * 0.4;
  }
  return level(filter(w, 'band', 1400, 0.7), 0.5);
}

/** A voice that breaks up on a bad radio. The words cannot be understood. */
function chatter(): Wave {
  const w = make(1.9);
  let t0 = 0.05;
  while (t0 < 1.6) {
    const len = pick(0.07, 0.19);
    const f0 = pick(82, 118);
    const s = tone(len, f0, f0 * pick(0.8, 1.1), 'saw');
    const v = make(len);
    const f1 = pick(320, 760);
    mix(v, filter(s.slice(), 'band', f1, 5), 1);
    mix(v, filter(s.slice(), 'band', pick(900, 2100), 7), 0.7);
    if (white() > 0.2) mix(v, decay(filter(noise(0.05), 'high', 2600), 0.004, 0.015), 0.4);
    for (let i = 0; i < v.length; i++) v[i]! *= Math.sin((i / v.length) * Math.PI);
    mix(w, v, 1, t0);
    t0 += len + (white() > 0.5 ? pick(0.08, 0.2) : 0.012);
  }
  // Drop-outs and crushed steps.
  let hold = 0;
  let gate = 1;
  for (let i = 0; i < w.length; i++) {
    if (i % 1400 === 0) gate = white() > -0.72 ? 1 : 0.08;
    if (i % 7 === 0) hold = Math.round(w[i]! * 24) / 24;
    w[i] = hold * gate + white() * 0.022;
  }
  mix(w, decay(filter(noise(0.08), 'band', 1800, 1), 0.001, 0.03), 0.9);
  mix(w, decay(filter(noise(0.1), 'band', 1500, 1), 0.001, 0.04), 0.9, 1.78);
  return level(filter(filter(w, 'high', 420), 'low', 2700), 0.6);
}

function collapse(): Wave {
  const w = make(6.5);
  mix(w, filter(noise(6), 'low', 260, 0.7, 70), 1.4);
  for (let i = 0; i < w.length; i++) {
    const t = i / RATE;
    w[i]! *= Math.min(1, t * 1.6) * Math.exp(-Math.max(0, t - 2.4) / 1.1);
  }
  for (let i = 0; i < 110; i++) {
    const at = pick(0.1, 4.2);
    mix(w, decay(filter(noise(0.3), 'low', pick(180, 1500)), 0.001, pick(0.03, 0.12)), pick(0.2, 1), at);
  }
  for (let i = 0; i < 12; i++) mix(w, ring(0.7, pick(140, 420), PLATE, 0.2, 0.4), 0.07, pick(0.2, 3.6));
  return level(drive(w, 1.4));
}

function crumble(kind: 'brick' | 'glass' | 'metal' | 'wood' | 'car'): Wave {
  const w = make(1.4);
  if (kind === 'glass') {
    mix(w, decay(filter(noise(0.1), 'high', 3000), 0.0004, 0.02), 1);
    for (let i = 0; i < 46; i++) mix(w, ring(0.2, pick(2200, 6400), [1, 1.5, 2.4], pick(0.01, 0.05), 0.05), pick(0.04, 0.22), pick(0, 0.75) ** 1.4);
  } else if (kind === 'wood') {
    for (let i = 0; i < 16; i++) mix(w, decay(filter(noise(0.08), 'band', pick(500, 2300), 2.4), 0.0003, pick(0.004, 0.02)), pick(0.4, 1.5), pick(0, 0.42));
    mix(w, decay(filter(noise(0.6), 'low', 380), 0.004, 0.14), 0.9);
  } else if (kind === 'car' || kind === 'metal') {
    mix(w, decay(filter(noise(0.7), 'band', 1200, 0.6, 340), 0.004, 0.18), 1.6);
    for (let i = 0; i < 9; i++) mix(w, ring(0.6, pick(160, 640), PLATE, pick(0.05, 0.16), 0.6), 0.13, pick(0, 0.36));
    mix(w, decay(tone(0.3, 90, 38), 0.002, 0.08), 0.9);
    if (kind === 'car') for (let i = 0; i < 20; i++) mix(w, ring(0.12, pick(2600, 5600), [1, 1.6], 0.02, 0), pick(0.03, 0.1), pick(0.04, 0.6));
  } else {
    mix(w, decay(filter(noise(0.9), 'low', 700, 0.6, 180), 0.002, 0.2), 2);
    mix(w, decay(tone(0.4, 82, 32), 0.002, 0.1), 1.1);
    for (let i = 0; i < 30; i++) mix(w, decay(filter(noise(0.09), 'band', pick(300, 1800), 1.4), 0.0005, pick(0.006, 0.03)), pick(0.2, 0.8), pick(0.05, 1.1));
  }
  return level(drive(w, 1.3));
}

function nuke(): Wave {
  const w = make(13);
  mix(w, decay(tone(7, 44, 15, 'sine', 0.5), 0.05, 3), 2);
  mix(w, decay(filter(noise(13), 'low', 180, 0.7, 34), 0.12, 3.4), 3.4);
  mix(w, decay(filter(noise(5), 'low', 900, 0.6, 90), 0.02, 0.9), 1.3);
  return level(drive(w, 1.6));
}

function heartbeat(): Wave {
  const w = make(0.62);
  mix(w, decay(tone(0.2, 62, 36), 0.006, 0.05), 1);
  mix(w, decay(tone(0.2, 54, 32), 0.006, 0.045), 0.7, 0.2);
  return level(w, 0.9);
}

function breathing(): Wave {
  const w = make(4);
  const part = (at: number, len: number, f: number, g: number): void => {
    const b = filter(noise(len), 'band', f, 0.9);
    for (let i = 0; i < b.length; i++) b[i]! *= Math.sin((i / b.length) * Math.PI) ** 1.5;
    mix(w, b, g, at);
  };
  part(0.1, 1.35, 1150, 1);
  part(1.9, 1.6, 720, 0.8);
  return level(w, 0.5);
}

function beep(f: number, len: number, n = 1, gap = 0.09): Wave {
  const w = make(n * (len + gap) + 0.04);
  for (let i = 0; i < n; i++) mix(w, decay(mix(tone(len, f, f), tone(len, f * 2, f * 2), 0.25), 0.003, len * 0.5), 0.8, i * (len + gap));
  return level(w, 0.6);
}

function whine(f: number): Wave {
  const w = make(1.5);
  for (let i = 0; i < w.length; i++) {
    const t = i / RATE;
    // Whole numbers of waves keep the loop free of clicks.
    const a = Math.sin(t * f * 6.2831853);
    w[i] = a * 0.5 + 0.22 * Math.sin(t * f * 2 * 6.2831853) + 0.16 * Math.sin(t * f * 5 * 6.2831853) + 0.1 * Math.sin(t * f * 9 * 6.2831853) * (0.6 + 0.4 * Math.sin(t * 24 * 6.2831853));
  }
  return level(w, 0.5);
}

/** Slow chords, a pulse and drums. The page fades them in as the fight grows. */
function music(part: 'drone' | 'pulse' | 'drums' | 'strings'): Wave {
  const len = 19.2;
  const w = make(len);
  const beat = 0.6;
  const roots = [36.71, 36.71, 29.14, 32.7];
  const add = (at: number, s: Wave, g: number): void => {
    // Tails run round to the start of the loop.
    const o = Math.round(at * RATE);
    for (let i = 0; i < s.length; i++) w[(o + i) % w.length]! += s[i]! * g;
  };
  if (part === 'drone') {
    roots.forEach((r, k) => {
      const s = make(6);
      for (const [m, g] of [[1, 1], [2.003, 0.6], [1.498, 0.35], [2.997, 0.22], [4.01, 0.12]] as const) mix(s, tone(6, r * m, r * m * 0.999, 'saw'), g * 0.4);
      filter(s, 'low', 260, 0.9, 190);
      for (let i = 0; i < s.length; i++) s[i]! *= Math.sin((i / s.length) * Math.PI) ** 0.7;
      add(k * 4.8, s, 1);
    });
  } else if (part === 'pulse') {
    for (let i = 0; i < 64; i++) {
      const r = roots[Math.floor(i / 16)]! * 2 * (i % 16 === 14 ? 1.189 : i % 8 === 6 ? 1.5 : 1);
      add(i * beat * 0.5, decay(filter(tone(0.28, r, r, 'saw'), 'low', 700, 2.4, 180), 0.004, 0.09), i % 4 === 0 ? 1 : 0.6);
    }
  } else if (part === 'drums') {
    for (let b = 0; b < 32; b++) {
      if (b % 4 === 0 || b % 8 === 3) add(b * beat, decay(mix(tone(0.8, 92, 34, 'sine', 0.4), filter(noise(0.8), 'low', 300), 0.5), 0.002, 0.2), 1.3);
      if (b % 4 === 2) add(b * beat, decay(filter(noise(0.6), 'band', 420, 0.8), 0.001, 0.11), 1.3);
      if (b % 2) add(b * beat + beat / 2, ring(0.5, 210, PLATE, 0.09, 0.5), 0.12);
      if (b % 16 === 15) for (let k = 0; k < 4; k++) add(b * beat + k * 0.15, decay(tone(0.3, 110 - k * 14, 52), 0.002, 0.08), 0.7);
    }
  } else {
    const notes = [[293.66, 349.23], [277.18, 349.23], [233.08, 293.66], [261.63, 311.13]] as const;
    notes.forEach((pair, k) => {
      for (const f of pair) {
        const s = make(5.4);
        for (const d of [-0.006, -0.002, 0.003, 0.007]) mix(s, tone(5.4, f * (1 + d), f * (1 + d) * 1.004, 'saw'), 0.2);
        filter(s, 'band', 1100, 0.7);
        for (let i = 0; i < s.length; i++) s[i]! *= Math.sin((i / s.length) * Math.PI) * (0.8 + 0.2 * Math.sin(i * 0.0008));
        add(k * 4.8, s, 1);
      }
    });
  }
  return level(drive(w, 1.1), 0.7);
}

/** Every sound by name. The value makes it. */
export const RECIPES: Record<string, () => Wave> = {
  gun: () => gun(1), gunsmall: () => gun(0.55), gunbig: () => gun(1.35),
  gunfar: () => level(filter(gun(1.2), 'low', 420)),
  blast: () => blast(1), blastbig: () => blast(2.4), blastsmall: () => blast(0.4),
  blastfar: () => level(filter(blast(2.2), 'low', 210)),
  crack: () => level(mix(decay(filter(noise(0.3), 'high', 1700), 0.0002, 0.012), decay(filter(noise(0.3), 'band', 900, 0.8), 0.001, 0.05), 0.6)),
  reload, breech: () => level(clank(190, 0.08, 1.9), 0.8),
  ricochet,
  pen: () => {
    const w = make(1.5);
    mix(w, decay(filter(noise(0.5), 'low', 2400, 0.6, 300), 0.0006, 0.07), 2);
    mix(w, ring(1.4, 132, PLATE, 0.3, 0.5), 0.5);
    mix(w, decay(tone(0.5, 88, 30), 0.002, 0.12), 1.5);
    return level(drive(w, 1.8));
  },
  nopen: () => level(drive(mix(clank(168, 0.22, 2.2), decay(tone(0.3, 80, 40), 0.002, 0.07), 1), 1.4)),
  trackbreak: () => {
    const w = make(1.5);
    mix(w, clank(260, 0.1, 1.4), 1);
    for (let i = 0; i < 18; i++) mix(w, ring(0.2, pick(420, 980), [1, 2.3, 3.7, 5.1], pick(0.02, 0.05), 0.5), pick(0.2, 0.6), 0.06 + i * 0.045 + pick(0, 0.03));
    return level(w);
  },
  impact: () => crumble('brick'), clang: () => level(clank(230, 0.16, 1.6)), brick: () => crumble('brick'), glass: () => crumble('glass'),
  metal: () => crumble('metal'), wood: () => crumble('wood'), car: () => crumble('car'), collapse, crumble: () => level(filter(crumble('brick'), 'low', 1300)),
  splash: () => level(decay(filter(noise(1.1), 'band', 900, 0.5, 2200), 0.03, 0.24)),
  mg: () => {
    const w = make(0.34);
    mix(w, decay(filter(noise(0.2), 'high', 900), 0.0002, 0.009), 1.2);
    mix(w, decay(filter(noise(0.3), 'low', 1300, 0.7, 260), 0.0005, 0.03), 1.5);
    mix(w, decay(tone(0.1, 170, 70), 0.001, 0.02), 0.8);
    return level(echo(drive(w, 1.7), [[0.12, 0.2, 1500]]), 0.9);
  },
  smoke: () => level(mix(decay(filter(noise(0.3), 'low', 900), 0.001, 0.05), decay(filter(noise(1.4), 'band', 2400, 0.6, 1100), 0.1, 0.4), 0.5, 0)),
  ignite: () => level(decay(filter(noise(1.3), 'low', 300, 0.8, 1100), 0.18, 0.3)),
  wake: () => {
    const w = make(3);
    mix(w, decay(filter(tone(2.8, 24, 92, 'saw', 0.5), 'low', 420, 1.4), 0.5, 1.2), 1.5);
    mix(w, clank(120, 0.4, 1), 0.7);
    mix(w, ring(1.4, 340, [1, 1.02, 2.1], 0.5, 0), 0.4, 0.5);
    return level(drive(w, 1.6));
  },
  rocket: () => level(decay(filter(noise(4.5), 'band', 500, 0.5, 1500), 0.9, 1.4), 0.8),
  repair: () => level(mix(clank(700, 0.06, 0.4), clank(880, 0.05, 0.4), 0.8, 0)),
  thunder1: () => thunder(true), thunder2: () => thunder(true), thunder3: () => thunder(false), thunder4: () => thunder(false),
  nuke, chatter1: chatter, chatter2: chatter, chatter3: chatter,
  engine: () => engine(), whine: () => whine(220), squeal: () => level(filter(noise(1.5), 'band', 2300, 9), 0.4),
  clatter: () => clatter(), traverse: () => whine(148), rain: () => rain(), patter: () => patter(), wind: () => wind(), fire: () => fire(), siren: () => siren(), alarm: () => alarm(),
  hum: () => whine(120), breathing: () => breathing(), creak: () => level(filter(tone(0.9, 210, 130, 'saw'), 'band', 620, 6), 0.4),
  heartbeat, warn: () => beep(880, 0.13, 3), tick: () => beep(660, 0.07), click: () => beep(1500, 0.025), hover: () => beep(1900, 0.014),
  hit: () => level(mix(beep(1250, 0.05), ring(0.2, 1900, [1, 2.7], 0.05, 0.2), 0.3), 0.6), weak: () => beep(300, 0.08), kill: () => level(mix(beep(990, 0.07, 2, 0.02), clank(300, 0.1, 1), 0.4), 0.7),
  ping: () => beep(1180, 0.12, 2, 0.03), radio: () => level(filter(noise(0.16), 'band', 1700, 1.4), 0.4), supply: () => level(mix(clank(420, 0.07, 1), beep(780, 0.08, 2, 0.04), 0.5, 0), 0.7),
  switch: () => level(clank(560, 0.05, 0.7), 0.6), zoom: () => level(clank(1500, 0.016, 0.2), 0.3), launch: () => level(decay(filter(noise(0.4), 'low', 700), 0.001, 0.07), 0.8),
  won: () => level(mix(mix(tone(2.4, 146.8, 146.8, 'saw'), tone(2.4, 220, 220, 'saw')), tone(2.4, 293.7, 293.7, 'saw')).map((v, i) => v * Math.exp(-i / RATE / 0.8) * Math.min(1, i / 2000)) as Wave, 0.55),
  lost: () => level(mix(tone(2.6, 110, 82, 'saw'), tone(2.6, 155.6, 116, 'saw')).map((v, i) => v * Math.exp(-i / RATE / 0.9) * Math.min(1, i / 2000)) as Wave, 0.55),
  drone: () => music('drone'), pulse: () => music('pulse'), drums: () => music('drums'), strings: () => music('strings'),
};
