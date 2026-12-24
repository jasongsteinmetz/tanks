// Turns the SVG pictures into textures. Each picture is drawn twice: once as it is, and once
// with flat colours that say what every part is made of. The class names in the SVG decide:
//   glass, metal            what it is made of
//   deep, in, out, high     how far it lies behind or in front of the wall
//   paint                   takes the colour of the building
//   ink                     shadow, dirt or a curtain: only a picture, no shape
// Classes belong on gradients and patterns too, because their insides keep their own classes.

import * as THREE from 'three/webgpu';
import { readSheet, type Sheet } from './sheet.ts';
import { STYLES, type StyleName } from './styles.ts';

const files = import.meta.glob('./svg/*.svg', { query: '?raw', import: 'default' });

const read = (name: string): Promise<string> => {
  const file = files[`./svg/${name}.svg`];
  if (!file) throw new Error(`There is no template picture ${name}`);
  return file();
};

/** Measurements of every facade, which `plan` needs before the pictures are chosen. */
export async function measure(): Promise<(name: string) => Sheet> {
  const names = [...new Set(Object.values(STYLES).map((s) => s.facade))];
  const sheets = new Map(await Promise.all(names.map(async (n) => [n, readSheet(await read(n))] as const)));
  return (name) => sheets.get(name)!;
}

const PARTS = `
svg{--g:0;--h:128;--p:0}
.glass{--g:255;--h:50}.metal{--g:110}.deep{--h:50}.in{--h:95}.out{--h:165}.high{--h:210}.paint{--p:255}
.ink{display:none}
svg *{opacity:1!important}
svg :not([fill^="url"]):not([fill="none"]){fill:rgb(var(--g),var(--h),var(--p))!important}
[stroke]{stroke:rgb(var(--g),var(--h),var(--p))!important}
stop{stop-color:rgb(var(--g),var(--h),var(--p))!important}`;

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

export interface Pages {
  colour: THREE.DataArrayTexture;
  surface: THREE.DataArrayTexture;
  /** Windows across each picture. */
  bays: number[];
}

export interface TemplateArt {
  walls: Pages;
  roofs: Pages;
  sheet: (name: string) => Sheet;
  layer: (name: string) => number;
}

/** Loads the pictures of these styles only, because each wall picture takes about 11 MB on the graphics card. */
export async function loadArt(styles: Iterable<StyleName>): Promise<TemplateArt> {
  const used = [...new Set(styles)].map((s) => STYLES[s]);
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
      const [picture, parts] = await Promise.all([draw(svg, size, ''), draw(svg, size, PARTS)]);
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
    return { colour: page(a, true), surface: page(b, false), bays: names.map((n) => sheets.get(n)!.bays) };
  };
  const [walls, roofs] = await Promise.all([
    load([...new Set(used.map((s) => s.facade))], WALL),
    load([...new Set(used.flatMap((s) => [s.roof, s.gable]))], ROOF),
  ]);
  const get = <T>(map: Map<string, T>, name: string): T => {
    const v = map.get(name);
    if (v === undefined) throw new Error(`Template ${name} was not loaded`);
    return v;
  };
  return { walls, roofs, sheet: (name) => get(sheets, name), layer: (name) => get(layers, name) };
}
