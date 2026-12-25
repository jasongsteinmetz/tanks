// Turns the SVG pictures into textures. Each picture is drawn twice: once as it is, and once
// with flat colours that say what every part is made of. The class names in the SVG decide:
//   glass, metal            what it is made of
//   deep, in, out, high     how far it lies behind or in front of the wall
//   paint                   takes the colour of the building
//   wall                    filled with the wall material of the building
//   ink                     shadow, dirt or a curtain: only a picture, no shape
// Classes belong on gradients and patterns too, because their insides keep their own classes.

import * as THREE from 'three/webgpu';
import sheets from './sheets.json' with { type: 'json' };
import type { Sheet } from './sheet.ts';
import { lite } from '../gfx/lite.ts';
import type { Plan } from './shell.ts';

const files = import.meta.glob('./svg/*.svg', { query: '?raw', import: 'default' });

const read = (name: string): Promise<string> => {
  const file = files[`./svg/${name}.svg`];
  if (!file) throw new Error(`There is no template picture ${name}`);
  return file();
};

/** Measurements of a picture, which are known before it is drawn. */
export function sheetOf(name: string): Sheet {
  const s = (sheets as Record<string, Sheet>)[name];
  if (!s) throw new Error(`There are no measurements of ${name}. Run node tools/sheets.mjs`);
  return s;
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

/** Where the glass is in one bay of one storey, as shares of it from the left and from the floor. */
export interface Glass {
  u: number;
  v: number;
  hu: number;
  hv: number;
}

/** Finds the glass in each bay of each storey of a facade: rows from the top, and the ground floor last. */
function glassIn(parts: Uint8ClampedArray, size: number, sheet: Sheet): (Glass | null)[][] {
  const { bays, floors, floor, ground, cap, height } = sheet;
  return Array.from({ length: floors + 1 }, (_, row) => {
    const j0 = Math.round(((cap + row * floor) / height) * size);
    const j1 = Math.min(size, Math.round(((cap + row * floor + (row < floors ? floor : ground)) / height) * size));
    return Array.from({ length: bays }, (_, bay) => {
      const [i0, i1] = [Math.round((bay / bays) * size), Math.round(((bay + 1) / bays) * size)];
      let [a, b, c, d, n] = [i1, i0, j1, j0, 0];
      for (let j = j0; j < j1; j += 2) for (let i = i0; i < i1; i += 2) {
        if (parts[(j * size + i) * 4]! < 200) continue;
        n++;
        a = Math.min(a, i);
        b = Math.max(b, i);
        c = Math.min(c, j);
        d = Math.max(d, j);
      }
      if (n * 4 < (i1 - i0) * (j1 - j0) * 0.015) return null;
      const [w, h] = [i1 - i0, j1 - j0];
      return { u: ((a + b) / 2 - i0) / w, v: 1 - ((c + d) / 2 - j0) / h, hu: (b - a) / 2 / w, hv: (d - c) / 2 / h };
    });
  });
}

export interface Pages {
  colour: THREE.DataArrayTexture;
  surface: THREE.DataArrayTexture;
  /** Windows across each picture. */
  bays: number[];
  /** 1 for pictures with stained glass, which shines in its own colours at night. */
  stained: number[];
  /** Size of each picture in metres. */
  sizes: [number, number][];
  /** Glass of each facade, once it is drawn. */
  glass: (Glass | null)[][][];
}

export interface TemplateArt {
  facades: Pages;
  /** Roofs and gables. */
  roofs: Pages;
  /** Wall materials, or null if no building needs one. */
  walls: Pages | null;
  sheet: (name: string) => Sheet;
  layer: (name: string) => number;
  /** Resolves when all pictures are drawn. Until then the walls are plain. */
  ready: Promise<void>;
  dispose: () => void;
}

/** Pictures of buildings that are laid by hand. */
export interface Pictures {
  /** With stained glass. */
  facades: readonly string[];
  walls: readonly string[];
  roofs: readonly string[];
}

/** Loads only the pictures these buildings need. On the graphics card a facade takes about 11 MB, and any other picture 3 MB. */
export function startArt(plans: Iterable<Plan>, more: Pictures = { facades: [], walls: [], roofs: [] }): TemplateArt {
  const used = [...plans];
  // Tablets have little memory: a quarter of the size.
  const [wall, roof] = lite.on ? [WALL / 2, ROOF / 2] : [WALL, ROOF];
  const layers = new Map<string, number>();
  const jobs: Promise<void>[] = [];
  const made: THREE.DataArrayTexture[] = [];
  let gone = false;
  const load = (names: string[], size: number, facade = false): Pages => {
    const bytes = size * size * 4;
    const [a, b] = [new Uint8Array(bytes * names.length).fill(120), new Uint8Array(bytes * names.length)];
    for (let o = 0; o < b.length; o += 4) b[o] = b[o + 1] = 128;
    for (let o = 3; o < a.length; o += 4) a[o] = 0;
    names.forEach((n, i) => layers.set(n, i));
    const glass: Pages['glass'] = names.map(() => []);
    const drawn = Promise.all(names.map(async (name, i) => {
      const svg = await read(name);
      if (gone) return;
      const sheet = sheetOf(name);
      const cut = / class="(wall|[^"]* wall)\b/.test(svg);
      const [picture, parts, walls] = await Promise.all([draw(svg, size, ''), draw(svg, size, PARTS), cut ? draw(svg, size, WALLS) : null]);
      if (walls) cutWalls(picture, walls);
      else for (let o = 3; o < bytes; o += 4) picture[o] = 0;
      if (facade) glass[i] = glassIn(parts, size, sheet);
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
      made.push(t);
      return t;
    };
    const [colour, slopes] = [page(a, true), page(b, false)];
    jobs.push(drawn.then(() => {
      if (gone) return;
      colour.needsUpdate = slopes.needsUpdate = true;
    }));
    return { colour, surface: slopes, bays: names.map((n) => sheetOf(n).bays), stained: names.map((n) => (more.facades.includes(n) ? 1 : 0)), sizes: names.map((n) => [sheetOf(n).width, sheetOf(n).height]), glass };
  };
  const some = (pick: (p: Plan) => (string | null)[], extra: readonly string[]): string[] => [...new Set([...used.flatMap(pick), ...extra])].filter((n) => n !== null);
  const materials = some((p) => [p.wall], more.walls);
  const facades = load(some((p) => [p.style.facade], more.facades), wall, true);
  const roofs = load(some((p) => (p.shape === 'gable' ? [p.roof, p.gable] : [p.roof]), more.roofs), roof);
  const walls = materials.length ? load(materials, roof) : null;
  const layer = (name: string): number => {
    const v = layers.get(name);
    if (v === undefined) throw new Error(`Template ${name} was not loaded`);
    return v;
  };
  const dispose = (): void => {
    gone = true;
    for (const t of made) t.dispose();
  };
  return { facades, roofs, walls, sheet: sheetOf, layer, ready: Promise.all(jobs).then(() => {}), dispose };
}
