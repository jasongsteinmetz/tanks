// Shrinks photographed surfaces into the two small pictures per surface that the game loads.
// Usage: node tools/photos.mjs <folder>
// The folder holds one folder per surface, with Diffuse.jpg, nor_gl.jpg, arm.jpg and Displacement.jpg
// as polyhaven.com offers them (1K, JPG). The names of the surfaces are in the list below.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

/** Name in the game, and name of the photo. The order gives each its layer. */
const LIST = {
  cobble: 'cobblestone_floor_04', turf: 'leafy_grass', meadow: 'forrest_ground_01', mud: 'brown_mud_03',
  stony: 'dry_ground_rocks', sand: 'sand_01', gravel: 'gravelly_sand', asphalt: 'asphalt_02',
  concrete: 'concrete_floor_worn_001', brick: 'red_brick_03', plaster: 'painted_plaster_wall', tiles: 'clay_roof_tiles_02',
  planks: 'weathered_planks', bark: 'bark_brown_02', rock: 'rustic_stone_wall_02', steel: 'green_metal_rust',
};
const SIZE = 512;
const from = process.argv[2];
if (!from) throw new Error('Which folder holds the photos?');
const to = join(import.meta.dirname, '../src/client/gfx/photos');
mkdirSync(to, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
const sheet = {};
let total = 0;
for (const [name, set] of Object.entries(LIST)) {
  const pictures = ['Diffuse', 'nor_gl', 'arm', 'Displacement'].map((m) => `data:image/jpeg;base64,${readFileSync(join(from, set, `${m}.jpg`)).toString('base64')}`);
  const made = await page.evaluate(async ([urls, n]) => {
    const read = async (url) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const c = new OffscreenCanvas(n, n).getContext('2d', { willReadFrequently: true });
      c.imageSmoothingQuality = 'high';
      c.drawImage(img, 0, 0, n, n);
      return c.getImageData(0, 0, n, n).data;
    };
    const [colour, slope, arm, height] = await Promise.all(urls.map(read));
    const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const mean = [0, 1, 2].map((k) => {
      let sum = 0;
      for (let o = k; o < colour.length; o += 4) sum += linear(colour[o] / 255);
      return Math.round((sum / (n * n)) * 1e4) / 1e4;
    });
    // Heights fill the whole range, so that surfaces blend alike.
    const sorted = Uint8Array.from({ length: n * n }, (_, i) => height[i * 4]).sort();
    const [low, high] = [sorted[Math.floor(n * n * 0.01)], sorted[Math.floor(n * n * 0.99)]];
    // Four grey pictures side by side keep every channel sharp, which colour compression would not:
    // the slope across, the slope down, the height and the roughness.
    const grey = new ImageData(n * 2, n * 2);
    const put = (i, j, v) => {
      const o = (j * n * 2 + i) * 4;
      grey.data[o] = grey.data[o + 1] = grey.data[o + 2] = v;
      grey.data[o + 3] = 255;
    };
    let rough = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const o = (j * n + i) * 4;
      put(i, j, slope[o]);
      put(i + n, j, 255 - slope[o + 1]);
      put(i, j + n, ((height[o] - low) / Math.max(1, high - low)) * 255);
      put(i + n, j + n, arm[o + 1]);
      rough += arm[o + 1] / 255;
    }
    const pack = async (data, quality) => {
      const c = new OffscreenCanvas(data.width, data.height);
      c.getContext('2d').putImageData(data, 0, 0);
      const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality })).arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(s);
    };
    return { mean, rough: Math.round((rough / (n * n)) * 1e3) / 1e3, colour: await pack(new ImageData(colour, n, n), 0.78), shape: await pack(grey, 0.72) };
  }, [pictures, SIZE]);
  sheet[name] = { mean: made.mean, rough: made.rough };
  for (const kind of ['colour', 'shape']) {
    const bytes = Buffer.from(made[kind], 'base64');
    total += bytes.length;
    writeFileSync(join(to, `${name}-${kind}.webp`), bytes);
  }
}
writeFileSync(join(to, 'photos.json'), `${JSON.stringify(sheet, null, 1)}\n`);
await browser.close();
console.log(`${Object.keys(LIST).length} surfaces, ${(total / 1024).toFixed(0)} KB`);
