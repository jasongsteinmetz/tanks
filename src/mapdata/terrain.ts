// Heights of the ground. In the United States they come from the 3D Elevation Program of the US
// Geological Survey, with a sample about every 10 m. Everywhere else they come from the Copernicus
// elevation model, with one about every 30 m. Files cover one degree each, and are read in parts.

import { fromUrl } from 'geotiff';
import { bounds, placeAt, type Terrain } from './area.ts';
import { retry } from './overture.ts';

const USGS = 'https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/';
const COPERNICUS = 'https://copernicus-dem-30m.s3.amazonaws.com/';
const STEP = 10;

/** Name of the source for places abroad, and the notice that its licence asks for. */
export const WORLD = 'Copernicus DEM GLO-30';
export const NOTICE = 'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved';

const pad = (v: number, n: number): string => String(v).padStart(n, '0');

/** The American file that holds a place, named after its north-west corner. */
export function sheetName(lat: number, lon: number): string {
  return `n${pad(Math.floor(lat) + 1, 2)}w${pad(-Math.floor(lon), 3)}`;
}

/** The file of the world that holds a place, named after its south-west corner. */
export function tileName(lat: number, lon: number): string {
  const [s, w] = [Math.floor(lat), Math.floor(lon)];
  return `Copernicus_DSM_COG_10_${s < 0 ? 'S' : 'N'}${pad(Math.abs(s), 2)}_00_${w < 0 ? 'W' : 'E'}${pad(Math.abs(w), 3)}_00_DEM`;
}

interface Piece {
  data: ArrayLike<number>;
  width: number;
  height: number;
  /** Column and row of a place in the piece. */
  at(lat: number, lon: number): [number, number];
}

/** The part of a file inside a box. Null where there is no file, because a whole degree is sea or lies abroad. */
async function read(url: string, box: readonly number[], signal: AbortSignal): Promise<Piece | null> {
  const head = await fetch(url, { method: 'HEAD', signal });
  if (head.status === 404) return null;
  if (!head.ok) throw new Error(String(head.status));
  const image = await (await fromUrl(url, {}, signal)).getImage();
  const [west, north] = image.getOrigin() as [number, number];
  const [dx, dy] = image.getResolution() as [number, number];
  const col = (lon: number): number => (lon - west) / dx - 0.5;
  const row = (lat: number): number => (lat - north) / dy - 0.5;
  const clamp = (v: number, top: number): number => Math.min(top, Math.max(0, v));
  const x0 = clamp(Math.floor(col(box[0]!)) - 1, image.getWidth() - 2);
  const y0 = clamp(Math.floor(row(box[3]!)) - 1, image.getHeight() - 2);
  const x1 = clamp(Math.ceil(col(box[2]!)) + 2, image.getWidth());
  const y1 = clamp(Math.ceil(row(box[1]!)) + 2, image.getHeight());
  const [data] = await image.readRasters({ window: [x0, y0, x1, y1], signal }) as unknown as ArrayLike<number>[];
  return { data: data!, width: x1 - x0, height: y1 - y0, at: (lat, lon) => [col(lon) - x0, row(lat) - y0] };
}

/** Heights on a grid, and the share of it that is in the files. */
async function survey(lat: number, lon: number, half: number, name: (lat: number, lon: number) => string, url: (name: string) => string): Promise<{ ground: Terrain; known: number }> {
  const box = bounds(lat, lon, half);
  const names = new Set([[1, 0], [3, 0], [1, 2], [3, 2]].map(([a, b]) => name(box[a!]!, box[b!]!)));
  const sheets = new Map(await Promise.all([...names].map(async (n) => [n, await retry(`Heights ${n}`, (signal) => read(url(n), box, signal))] as const)));
  const n = 2 * Math.ceil(half / STEP) + 1;
  const from = -((n - 1) * STEP) / 2;
  const heights = new Float32Array(n * n);
  let known = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const p = placeAt(lat, lon, from + i * STEP, from + j * STEP);
      const s = sheets.get(name(p.lat, p.lon));
      if (!s) continue;
      const [u, v] = s.at(p.lat, p.lon);
      const x = Math.min(s.width - 2, Math.max(0, Math.floor(u)));
      const y = Math.min(s.height - 2, Math.max(0, Math.floor(v)));
      const [a, b] = [Math.min(1, Math.max(0, u - x)), Math.min(1, Math.max(0, v - y))];
      const h = [0, 1, s.width, s.width + 1].map((k) => s.data[y * s.width + x + k]!);
      // Places without a survey hold a huge negative number. They are open water, so sea level will do.
      if (h.some((q) => !(q > -500))) continue;
      heights[j * n + i] = (h[0]! * (1 - a) + h[1]! * a) * (1 - b) + (h[2]! * (1 - a) + h[3]! * a) * b;
      known++;
    }
  }
  return { ground: { step: STEP, n, heights }, known: known / (n * n) };
}

/** Runs a job over every row and then every column. */
function both(t: Terrain, job: (line: Float32Array) => Float32Array): void {
  const { n, heights } = t;
  for (const [step, next] of [[1, n], [n, 1]] as const) {
    for (let k = 0; k < n; k++) {
      const line = job(Float32Array.from({ length: n }, (_, i) => heights[k * next + i * step]!));
      for (let i = 0; i < n; i++) heights[k * next + i * step] = line[i]!;
    }
  }
}

/** Metres to each side in which there is some open ground in a town. */
const OPEN = 90;

/**
 * The world was measured from above, with roofs and trees. Taking the lowest ground close by, and then
 * the highest of that, removes everything narrower than twice that distance. Hills are wider.
 */
export function bare(t: Terrain): Terrain {
  const out = { ...t, heights: t.heights.slice() };
  const r = Math.round(OPEN / t.step);
  const window = (of: (a: number, b: number) => number) => (line: Float32Array): Float32Array => line.map((h, i) => {
    let v = h;
    for (let k = Math.max(0, i - r); k <= Math.min(line.length - 1, i + r); k++) v = of(v, line[k]!);
    return v;
  });
  both(out, window(Math.min));
  both(out, window(Math.max));
  const soft = Math.round(r / 2);
  for (let turn = 0; turn < 2; turn++) both(out, (line) => line.map((_, i) => {
    let [sum, count] = [0, 0];
    for (let k = Math.max(0, i - soft); k <= Math.min(line.length - 1, i + soft); k++) [sum, count] = [sum + line[k]!, count + 1];
    return sum / count;
  }));
  return out;
}

/** Null where no part of the square has been surveyed. */
export async function readTerrain(lat: number, lon: number, half: number): Promise<{ ground: Terrain; from: string } | null> {
  // The American files reach a little over the borders, and there they are mostly empty.
  const home = lat > 15 && lat < 72 && lon < -60 ? await survey(lat, lon, half, sheetName, (n) => `${USGS}${n}/USGS_13_${n}.tif`) : null;
  if (home && home.known > 0.6) return { ground: home.ground, from: '' };
  const world = await survey(lat, lon, half, tileName, (n) => `${COPERNICUS}${n}/${n}.tif`);
  if (world.known) return { ground: bare(world.ground), from: WORLD };
  return home?.known ? { ground: home.ground, from: '' } : null;
}
