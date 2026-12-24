// Heights of the bare ground in the United States, from the 3D Elevation Program of the US Geological
// Survey. Its files cover one degree each with a sample about every 10 m, and are read in parts.

import { fromUrl, type GeoTIFF } from 'geotiff';
import { bounds, placeAt, type Terrain } from './area.ts';

const BUCKET = 'https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/';
const STEP = 10;

/** The file that holds a place, named after its north-west corner. */
export function sheetName(lat: number, lon: number): string {
  const [n, w] = [Math.floor(lat) + 1, -Math.floor(lon)];
  return `n${String(n).padStart(2, '0')}w${String(w).padStart(3, '0')}`;
}

interface Piece {
  data: ArrayLike<number>;
  width: number;
  height: number;
  /** Column and row of a place in the piece. */
  at(lat: number, lon: number): [number, number];
}

async function open(name: string): Promise<GeoTIFF | null> {
  const url = `${BUCKET}${name}/USGS_13_${name}.tif`;
  for (let left = 3; ; left--) {
    try {
      const head = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(20_000) });
      // There is no file where a whole degree is sea or lies abroad.
      if (head.status === 404) return null;
      if (!head.ok) throw new Error(`${url}: ${head.status}`);
      return await fromUrl(url);
    } catch (e) {
      if (!left) throw e;
      await new Promise((done) => setTimeout(done, 1000));
    }
  }
}

async function read(name: string, box: readonly number[]): Promise<Piece | null> {
  const image = await (await open(name))?.getImage();
  if (!image) return null;
  const [west, north] = image.getOrigin() as [number, number];
  const [dx, dy] = image.getResolution() as [number, number];
  const col = (lon: number): number => (lon - west) / dx - 0.5;
  const row = (lat: number): number => (lat - north) / dy - 0.5;
  const clamp = (v: number, top: number): number => Math.min(top, Math.max(0, v));
  const x0 = clamp(Math.floor(col(box[0]!)) - 1, image.getWidth() - 2);
  const y0 = clamp(Math.floor(row(box[3]!)) - 1, image.getHeight() - 2);
  const x1 = clamp(Math.ceil(col(box[2]!)) + 2, image.getWidth());
  const y1 = clamp(Math.ceil(row(box[1]!)) + 2, image.getHeight());
  const [data] = await image.readRasters({ window: [x0, y0, x1, y1] }) as unknown as ArrayLike<number>[];
  return { data: data!, width: x1 - x0, height: y1 - y0, at: (lat, lon) => [col(lon) - x0, row(lat) - y0] };
}

/** Null where no part of the square has been surveyed. */
export async function readTerrain(lat: number, lon: number, half: number): Promise<Terrain | null> {
  const box = bounds(lat, lon, half);
  const names = new Set([[1, 0], [3, 0], [1, 2], [3, 2]].map(([a, b]) => sheetName(box[a!]!, box[b!]!)));
  if (lon > -60 || lat < 15) return null;
  const sheets = new Map((await Promise.all([...names].map(async (n) => [n, await read(n, box)] as const))));
  if (![...sheets.values()].some(Boolean)) return null;
  const n = 2 * Math.ceil(half / STEP) + 1;
  const from = -((n - 1) * STEP) / 2;
  const heights = new Float32Array(n * n);
  let known = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const p = placeAt(lat, lon, from + i * STEP, from + j * STEP);
      const s = sheets.get(sheetName(p.lat, p.lon));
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
  return known ? { step: STEP, n, heights } : null;
}
