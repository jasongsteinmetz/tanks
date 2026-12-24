// Turns the SVG pictures into textures. Each picture is drawn twice: once as it is, and once
// with flat colours that say what every part is made of. The class names in the SVG decide:
//   glass, metal            what it is made of
//   deep, in, out, high     how far it lies behind or in front of the wall
//   paint                   takes the colour of the building
//   wall                    filled with the wall material of the building
//   ink                     shadow, dirt or a curtain: only a picture, no shape
// Classes belong on gradients and patterns too, because their insides keep their own classes.

import * as THREE from 'three/webgpu';
import { readSheet, type Sheet } from './sheet.ts';
import type { Plan } from './shell.ts';
import { MATERIALS, STYLES } from './styles.ts';

const files = import.meta.glob('./svg/*.svg', { query: '?raw', import: 'default' });

const read = (name: string): Promise<string> => {
  const file = files[`./svg/${name}.svg`];
  if (!file) throw new Error(`There is no template picture ${name}`);
  return file();
};

/** Measurements of every facade and wall material, which `plan` needs before the pictures are chosen. */
export async function measure(): Promise<(name: string) => Sheet> {
  const names = [...new Set(Object.values(STYLES).map((s): string => s.facade)), ...MATERIALS];
  const sheets = new Map(await Promise.all(names.map(async (n) => [n, readSheet(await read(n))] as const)));
  return (name) => sheets.get(name)!;
}

// The rules name no parent, because `svg rect` would miss everything drawn through <use>.
const PARTS = `
svg{--g:0;--h:128;--p:0}
.glass{--g:255;--h:50}.metal{--g:110}.deep{--h:50}.in{--h:95}.out{--h:165}.high{--h:210}.paint{--p:255}
.ink{display:none}
*{opacity:1!important}
:not([fill^="url"]):not([fill="none"]){fill:rgb(var(--g),var(--h),var(--p))!important}
[stroke]{stroke:rgb(var(--g),var(--h),var(--p))!important}
stop{stop-color:rgb(var(--g),var(--h),var(--p))!important}`;

/** Red where nothing darkens the picture, and yellow where the wall material goes. */
const WALLS = `
svg{--w:0}.wall{--w:255}
*:not([fill="none"]){fill:rgb(255,var(--w),0)!important}
[stroke]{stroke:rgb(255,var(--w),0)!important}
.ink:not([fill="none"]):not(svg){fill:#000!important}.ink[stroke]{stroke:#000!important}`;

const WALL = 1024;
const ROOF = 512;

async function draw(svg: string, size: number, css: string): Promise<Uint8ClampedArray> {
  const sized = svg.replace('<svg ', `<svg width="${size}" height="${size}" preserveAspectRatio="none" `).replace(/(<svg[^>]*>)/, `$1<style>${css}</style>`);
  const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
  try {
    const img = new Image(size, size);
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, size, size);
    return ctx.getImageData(0, 0, size, size).data;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Slopes in the first two channels, then glass or metal, then paint. */
function surface(parts: Uint8ClampedArray, size: number, sheet: Sheet, out: Uint8Array): void {
  // A full step in height is 24 cm.
  const sx = (size / sheet.width) * (0.24 / 255) * 0.5;
  const sy = (size / sheet.height) * (0.24 / 255) * 0.5;
  for (let j = 0; j < size; j++) {
    const up = Math.max(0, j - 1) * size;
    const down = Math.min(size - 1, j + 1) * size;
    for (let i = 0; i < size; i++) {
      const o = (j * size + i) * 4;
      const h = (row: number, col: number): number => parts[(row + (col & (size - 1))) * 4 + 1]!;
      const dx = (h(j * size, i - 1) - h(j * size, i + 1)) * sx;
      const dy = (h(down, i) - h(up, i)) * sy;
      const len = Math.hypot(dx, dy, 1);
      out[o] = (dx / len) * 127 + 128;
      out[o + 1] = (dy / len) * 127 + 128;
      out[o + 2] = parts[o]!;
      out[o + 3] = parts[o + 2]!;
    }
  }
}

/** Leaves only the shadows where the wall material goes, and marks the place in alpha. */
function cutWalls(picture: Uint8ClampedArray, walls: Uint8ClampedArray): void {
  for (let o = 0; o < picture.length; o += 4) {
    const shade = walls[o]!;
    const share = shade > 8 ? Math.min(1, walls[o + 1]! / shade) : 0;
    for (let k = 0; k < 3; k++) picture[o + k] = picture[o + k]! * (1 - share) + shade * share;
    picture[o + 3] = share * 255;
  }
}

export interface Pages {
  colour: THREE.DataArrayTexture;
  surface: THREE.DataArrayTexture;
  /** Windows across each picture. */
  bays: number[];
  /** Size of each picture in metres. */
  sizes: [number, number][];
}

export interface TemplateArt {
  facades: Pages;
  /** Roofs and gables. */
  roofs: Pages;
  /** Wall materials, or null if no building needs one. */
  walls: Pages | null;
  sheet: (name: string) => Sheet;
  layer: (name: string) => number;
}

/** Loads only the pictures these buildings need. On the graphics card a facade takes about 11 MB, and any other picture 3 MB. */
export async function loadArt(plans: Iterable<Plan>): Promise<TemplateArt> {
  const used = [...plans];
  const sheets = new Map<string, Sheet>();
  const layers = new Map<string, number>();
  const load = async (names: string[], size: number): Promise<Pages> => {
    const bytes = size * size * 4;
    const [a, b] = [new Uint8Array(bytes * names.length), new Uint8Array(bytes * names.length)];
    await Promise.all(names.map(async (name, i) => {
      const svg = await read(name);
      const sheet = readSheet(svg);
      sheets.set(name, sheet);
      layers.set(name, i);
      const cut = / class="(wall|[^"]* wall)\b/.test(svg);
      const [picture, parts, walls] = await Promise.all([draw(svg, size, ''), draw(svg, size, PARTS), cut ? draw(svg, size, WALLS) : null]);
      if (walls) cutWalls(picture, walls);
      else for (let o = 3; o < bytes; o += 4) picture[o] = 0;
      a.set(picture, i * bytes);
      surface(parts, size, sheet, b.subarray(i * bytes, (i + 1) * bytes));
    }));
    const page = (data: Uint8Array<ArrayBuffer>, srgb: boolean): THREE.DataArrayTexture => {
      const t = new THREE.DataArrayTexture(data, size, size, names.length);
      t.format = THREE.RGBAFormat;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.magFilter = THREE.LinearFilter;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.generateMipmaps = true;
      t.anisotropy = 8;
      t.needsUpdate = true;
      return t;
    };
    return { colour: page(a, true), surface: page(b, false), bays: names.map((n) => sheets.get(n)!.bays), sizes: names.map((n) => [sheets.get(n)!.width, sheets.get(n)!.height]) };
  };
  const some = (pick: (p: Plan) => (string | null)[]): string[] => [...new Set(used.flatMap(pick))].filter((n) => n !== null);
  const materials = some((p) => [p.wall]);
  const [facades, roofs, walls] = await Promise.all([
    load(some((p) => [p.style.facade]), WALL),
    load(some((p) => (p.shape === 'gable' ? [p.roof, p.gable] : [p.roof])), ROOF),
    materials.length ? load(materials, ROOF) : null,
  ]);
  const get = <T>(map: Map<string, T>, name: string): T => {
    const v = map.get(name);
    if (v === undefined) throw new Error(`Template ${name} was not loaded`);
    return v;
  };
  return { facades, roofs, walls, sheet: (name) => get(sheets, name), layer: (name) => get(layers, name) };
}
