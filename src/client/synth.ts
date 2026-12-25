// Makes the sounds that no recording covers out of noise and tones, once, when the page starts.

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

function clank(base: number, fall: number, thud: number): Wave {
  const w = make(fall * 5 + 0.1);
  mix(w, ring(w.length / RATE, base, PLATE, fall), 0.5);
  mix(w, decay(filter(noise(0.12), 'low', 500), 0.0005, 0.03), thud);
  return w;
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

/** A cast church bell: the hum, the strike note, the minor third above it and the rest. */
function bell(): Wave {
  const w = ring(5, 233, [1, 0.5, 1.2, 1.5, 2, 2.52, 3.01, 4.1, 5.4], 1.5, 0.12);
  return level(echo(w, [[0.13, 0.25, 1400], [0.31, 0.16, 800]]), 0.8);
}

/** Many heavy bombers high above the clouds: engines that are never quite in step. */
function bombers(): Wave {
  const w = make(9);
  for (let n = 0; n < 9; n++) {
    const f = pick(46, 61);
    const beat = pick(0.3, 1.1);
    const ph = pick(0, 6.28);
    const t = tone(9, f, f, 'saw');
    for (let i = 0; i < t.length; i++) t[i]! *= 0.65 + 0.35 * Math.sin((i / RATE) * beat * 6.283 + ph);
    mix(w, t, 0.2);
  }
  mix(w, filter(noise(9), 'low', 160), 0.5);
  return level(loop(filter(w, 'low', 260), 1), 0.6);
}

/** Seven barrels at 65 shells a second: a tearing growl, and its echo rolling away. */
function gatling(): Wave {
  const w = make(4.2);
  const shot = decay(mix(filter(noise(0.06), 'band', 620, 0.5), tone(0.06, 150, 70, 'saw'), 0.7), 0.0008, 0.011);
  for (let i = 0; i < 117; i++) mix(w, shot, pick(0.75, 1), i / 65 + pick(-0.0007, 0.0007));
  mix(w, decay(filter(noise(2.4), 'low', 210), 0.05, 0.9), 0.9);
  drive(w, 1.7);
  const body = filter(w.slice(), 'low', 1500, 0.7, 700);
  return level(echo(mix(body, w, 0.35), [[0.21, 0.4, 900], [0.47, 0.28, 600], [0.86, 0.2, 420], [1.35, 0.13, 300]]));
}

/** Eight heavy machine guns in the wings of a P-47, none of them in step with another. */
function fifties(): Wave {
  const w = make(4);
  const shot = decay(mix(filter(noise(0.09), 'band', 900, 0.6), tone(0.09, 190, 80, 'saw'), 0.55), 0.0006, 0.02);
  for (let g = 0; g < 8; g++) {
    const rate = pick(12.4, 14);
    for (let t = pick(0, 0.075); t < 1.8; t += 1 / rate + pick(-0.003, 0.003)) mix(w, shot, pick(0.6, 1), t);
  }
  mix(w, decay(filter(noise(2.2), 'low', 260), 0.05, 0.8), 0.5);
  drive(w, 1.5);
  const body = filter(w.slice(), 'low', 2100, 0.7, 900);
  return level(echo(mix(body, w, 0.35), [[0.21, 0.36, 900], [0.47, 0.24, 600], [0.86, 0.16, 420], [1.3, 0.1, 300]]));
}

/** One big radial engine: the beat of four blades under the bark of eighteen cylinders. */
function radial(): Wave {
  const w = make(5);
  mix(w, filter(tone(5, 90, 90, 'saw'), 'low', 520), 1);
  mix(w, filter(tone(5, 90.6, 90.6, 'saw'), 'low', 900), 0.45);
  mix(w, filter(tone(5, 202.4, 202.4, 'saw'), 'band', 610, 1.2), 0.6);
  mix(w, tone(5, 45, 45), 0.35);
  mix(w, filter(noise(5), 'band', 700, 0.7), 0.5);
  return loop(level(drive(w, 1.5), 0.3));
}

/** Two turbofans: a broad rush with a thin whine on top. */
function turbofan(): Wave {
  const w = filter(noise(5), 'low', 1700, 0.6);
  mix(w, filter(noise(5), 'low', 240), 1.6);
  mix(w, filter(noise(5), 'band', 2450, 9), 1.5);
  mix(w, tone(5, 1230, 1230), 0.03);
  return loop(level(w, 0.7));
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

function heartbeat(): Wave {
  const w = make(0.62);
  mix(w, decay(tone(0.2, 62, 36), 0.006, 0.05), 1);
  mix(w, decay(tone(0.2, 54, 32), 0.006, 0.045), 0.7, 0.2);
  return level(w, 0.9);
}

function beep(f: number, len: number, n = 1, gap = 0.09): Wave {
  const w = make(n * (len + gap) + 0.04);
  for (let i = 0; i < n; i++) mix(w, decay(mix(tone(len, f, f), tone(len, f * 2, f * 2), 0.25), 0.003, len * 0.5), 0.8, i * (len + gap));
  return level(w, 0.6);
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

/** The sounds that are not recorded, by name. The value makes it. */
export const RECIPES: Record<string, () => Wave> = {
  splash: () => level(decay(filter(noise(1.1), 'band', 900, 0.5, 2200), 0.03, 0.24)),
  rocket: () => level(decay(filter(noise(4.5), 'band', 500, 0.5, 1500), 0.9, 1.4), 0.8),
  chatter1: chatter, chatter2: chatter, chatter3: chatter,
  wind: () => wind(),
  siren: () => siren(),
  alarm: () => alarm(),
  bell, bombers, gatling, turbofan, fifties, radial,
  heartbeat,
  warn: () => beep(880, 0.13, 3),
  tick: () => beep(660, 0.07),
  click: () => beep(1500, 0.025),
  hover: () => beep(1900, 0.014),
  hit: () => level(mix(beep(1250, 0.05), ring(0.2, 1900, [1, 2.7], 0.05, 0.2), 0.3), 0.6),
  weak: () => beep(300, 0.08),
  kill: () => level(mix(beep(990, 0.07, 2, 0.02), clank(300, 0.1, 1), 0.4), 0.7),
  ping: () => beep(1180, 0.12, 2, 0.03),
  radio: () => level(filter(noise(0.16), 'band', 1700, 1.4), 0.4),
  zoom: () => level(clank(1500, 0.016, 0.2), 0.3),
  won: () => level(mix(mix(tone(2.4, 146.8, 146.8, 'saw'), tone(2.4, 220, 220, 'saw')), tone(2.4, 293.7, 293.7, 'saw')).map((v, i) => v * Math.exp(-i / RATE / 0.8) * Math.min(1, i / 2000)) as Wave, 0.55),
  lost: () => level(mix(tone(2.6, 110, 82, 'saw'), tone(2.6, 155.6, 116, 'saw')).map((v, i) => v * Math.exp(-i / RATE / 0.9) * Math.min(1, i / 2000)) as Wave, 0.55),
  drone: () => music('drone'),
  pulse: () => music('pulse'),
  drums: () => music('drums'),
  strings: () => music('strings'),
  wake: () => {
    const w = make(3);
    mix(w, decay(filter(tone(2.8, 24, 92, 'saw', 0.5), 'low', 420, 1.4), 0.5, 1.2), 1.5);
    mix(w, clank(120, 0.4, 1), 0.7);
    mix(w, ring(1.4, 340, [1, 1.02, 2.1], 0.5, 0), 0.4, 0.5);
    return level(drive(w, 1.6));
  },
};
