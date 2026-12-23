// Surface textures, generated in code so the game needs no downloads.

import * as THREE from 'three/webgpu';
import { clamp, hashInt, lerp, smoothstep } from '../../shared/math.ts';

const fade = (t: number): number => t * t * (3 - 2 * t);
const wrap = (v: number, n: number): number => ((v % n) + n) % n;

const GRAD = Array.from({ length: 64 }, (_, i) => [Math.cos((i / 64) * Math.PI * 2), Math.sin((i / 64) * Math.PI * 2)] as const);

/** Gradient noise from 0 to 1 that repeats every `period` cells. */
export function tileNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fade(fx);
  const v = fade(fy);
  const x0 = wrap(xi, period);
  const x1 = wrap(xi + 1, period);
  const y0 = wrap(yi, period);
  const y1 = wrap(yi + 1, period);
  const at = (i: number, j: number, dx: number, dy: number): number => {
    const g = GRAD[hashInt(i, j, seed) & 63]!;
    return g[0] * dx + g[1] * dy;
  };
  const n = lerp(lerp(at(x0, y0, fx, fy), at(x1, y0, fx - 1, fy), u), lerp(at(x0, y1, fx, fy - 1), at(x1, y1, fx - 1, fy - 1), u), v);
  return clamp(0.5 + n * 0.85, 0, 1);
}

/** Layered noise over the unit square, starting at `freq` cells across. */
export function tileFbm(u: number, v: number, freq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * tileNoise(u * freq, v * freq, freq, seed + o * 17);
    total += amp;
    freq *= 2;
    amp *= 0.5;
  }
  return sum / total;
}

/** Distance to the nearest edge between random cells, which looks like cracks. */
function cracks(u: number, v: number, freq: number, seed: number): number {
  const x = u * freq;
  const y = v * freq;
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const h = hashInt(wrap(xi + i, freq), wrap(yi + j, freq), seed);
      const dx = xi + i + (h & 1023) / 1023 - x;
      const dy = yi + j + ((h >>> 10) & 1023) / 1023 - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) f2 = d;
    }
  }
  return f2 - f1;
}

type Pixel = (u: number, v: number) => readonly [number, number, number, number];

function finish(tex: THREE.DataTexture, srgb: boolean): THREE.DataTexture {
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function paint(size: number, srgb: boolean, fn: Pixel): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const c = fn(i / size, j / size);
      const o = (j * size + i) * 4;
      for (let k = 0; k < 4; k++) data[o + k] = clamp(c[k]! * 255, 0, 255);
    }
  }
  return finish(new THREE.DataTexture(data, size, size, THREE.RGBAFormat), srgb);
}

/** Turns heights into a normal map. The height itself goes in alpha. */
function relief(size: number, strength: number, height: (u: number, v: number) => number): THREE.DataTexture {
  const h = new Float32Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) h[j * size + i] = height(i / size, j / size);
  const at = (i: number, j: number): number => h[wrap(j, size) * size + wrap(i, size)]!;
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const dx = (at(i - 1, j) - at(i + 1, j)) * strength;
      const dy = (at(i, j - 1) - at(i, j + 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const o = (j * size + i) * 4;
      data[o] = (dx / len) * 127.5 + 127.5;
      data[o + 1] = (dy / len) * 127.5 + 127.5;
      data[o + 2] = (1 / len) * 127.5 + 127.5;
      data[o + 3] = clamp(at(i, j), 0, 1) * 255;
    }
  }
  return finish(new THREE.DataTexture(data, size, size, THREE.RGBAFormat), false);
}

export interface Surfaces {
  /** Broad blotches, medium noise, cracks and fine grain in the four channels. */
  noise: THREE.DataTexture;
  asphalt: THREE.DataTexture;
  concrete: THREE.DataTexture;
  brick: THREE.DataTexture;
  metal: THREE.DataTexture;
  /** Cast armour. */
  armour: THREE.DataTexture;
  /** Soft smoke puffs, four by four, with density and a matching lighting term. */
  puffs: THREE.DataTexture;
}

export function makeSurfaces(): Surfaces {
  const noise = paint(512, false, (u, v) => {
    const bend = 0.05 * (tileFbm(u, v, 6, 3, 90) - 0.5);
    return [
      smoothstep(0.26, 0.74, tileFbm(u, v, 4, 6, 1)),
      smoothstep(0.26, 0.74, tileFbm(u, v, 16, 5, 2)),
      1 - smoothstep(0, 0.055, cracks(u + bend, v - bend, 7, 3) + 0.05 * tileFbm(u, v, 8, 2, 4)),
      tileFbm(u, v, 96, 2, 5),
    ];
  });
  const asphalt = relief(512, 5, (u, v) => {
    const stones = 1 - smoothstep(0, 0.65, cracks(u, v, 80, 8));
    const crack = 1 - smoothstep(0, 0.05, cracks(u + 0.03 * tileNoise(u * 9, v * 9, 9, 6), v, 5, 9));
    return clamp(0.62 - stones * 0.3 + 0.2 * tileFbm(u, v, 40, 2, 7) - crack * 0.22, 0, 1);
  });
  const concrete = relief(512, 3.2, (u, v) => {
    const pits = smoothstep(0.72, 0.86, tileNoise(u * 70, v * 70, 70, 13));
    return clamp(0.6 + 0.25 * (tileFbm(u, v, 10, 6, 12) - 0.5) - pits * 0.22, 0, 1);
  });
  const brick = relief(512, 4, (u, v) => {
    // Twelve courses of six bricks.
    const row = Math.floor(v * 12);
    const x = u * 6 + (row % 2) * 0.5;
    const fx = x - Math.floor(x);
    const fy = v * 12 - row;
    const edge = Math.min(fx * 2.9, (1 - fx) * 2.9, fy, 1 - fy);
    const id = hashInt(wrap(Math.floor(x), 6), row, 15) / 4294967296;
    return clamp(smoothstep(0.02, 0.12, edge) * (0.66 + 0.16 * id) + 0.18 * (tileFbm(u, v, 30, 4, 14) - 0.5), 0, 1);
  });
  const metal = relief(256, 3, (u, v) => clamp(0.5 + 0.38 * Math.sin(u * Math.PI * 2 * 12) + 0.07 * (tileFbm(u, v, 12, 4, 16) - 0.5), 0, 1));
  const armour = relief(256, 1.6, (u, v) => clamp(0.55 + 0.55 * (tileFbm(u, v, 26, 4, 18) - 0.5) - 0.3 * smoothstep(0.78, 0.85, tileNoise(u * 22, v * 22, 22, 19)), 0, 1));

  const puffs = paint(512, false, (u, v) => {
    const cell = Math.floor(u * 4) + Math.floor(v * 4) * 4;
    const x = (u * 4) % 1 * 2 - 1;
    const y = (v * 4) % 1 * 2 - 1;
    const shape = (px: number, py: number): number => {
      const r = Math.hypot(px, py);
      const n = tileFbm(wrap(px * 0.23 + cell * 0.137, 1), wrap(py * 0.23 + cell * 0.311, 1), 7, 5, 40);
      return clamp((1 - smoothstep(0.25, 0.98, r + (0.5 - n) * 0.85)) * (0.45 + n), 0, 1) * (1 - smoothstep(0.86, 1, r));
    };
    const d = shape(x, y);
    // Bright where the puff faces up and to the left.
    const light = clamp(0.5 + (d - shape(x - 0.09, y - 0.11)) * 2.6 + (1 - d) * 0.18, 0, 1);
    return [d, light, tileFbm(u, v, 32, 3, 41), 1];
  });
  puffs.wrapS = puffs.wrapT = THREE.ClampToEdgeWrapping;
  return { noise, asphalt, concrete, brick, metal, armour, puffs };
}
