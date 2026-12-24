// Map data of a place, from the saved cities where possible and straight from the sources otherwise.
//
//   const { area } = await loadArea({ lat: 32.7763, lon: -96.7969, half: 400 }, { dir: 'mapdata' });

import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { alongStreets, type Area, cut, decode, projector } from './area.ts';
import { buildIndex, filesOf, get, getText, type Index, latestRelease, readPlace, readStreets, type Spot } from './overture.ts';
import { readTerrain } from './terrain.ts';

/** Where the monthly job puts the files. */
export const SAVED = 'https://github.com/jasongsteinmetz/tanks/releases/download/mapdata/';

export interface City {
  name: string;
  state: string;
  lat: number;
  lon: number;
  half: number;
  file: string;
  bytes: number;
}

export interface Manifest {
  release: string;
  /** Name of the file that holds the index, for places outside the cities. */
  index: string;
  /** Name of the file with the neighborhoods of the cities, to suggest places from. */
  spots: string;
  cities: City[];
}

export interface Loaded {
  area: Area;
  from: 'saved' | 'live';
  city?: string;
}

const unpack = promisify(gunzip);
const text = async (data: Uint8Array): Promise<string> => (await unpack(data)).toString();

/** Reads a file from the folder, or fetches it and keeps it there. */
async function file(name: string, dir: string, url: string): Promise<Uint8Array> {
  const path = join(dir, name);
  const kept = await readFile(path).catch(() => null);
  if (kept) return kept;
  const data = new Uint8Array(await get(url + name));
  await mkdir(dir, { recursive: true });
  // Two maps may want the same city at once, so the file appears only when it is complete.
  const part = `${path}.${randomUUID()}`;
  await writeFile(part, data);
  await rename(part, path);
  return data;
}

/** Fetches the list of cities. Without a connection, the one from last time is used. */
export async function manifest(dir: string, url = SAVED): Promise<Manifest | null> {
  const path = join(dir, 'manifest.json');
  try {
    const fresh = await getText(`${url}manifest.json`);
    await mkdir(dir, { recursive: true });
    await writeFile(path, fresh);
    return JSON.parse(fresh);
  } catch {
    return readFile(path, 'utf8').then(JSON.parse, () => null);
  }
}

/** The saved city that holds the whole square. */
export function cityFor(list: Manifest | null, lat: number, lon: number, half: number): City | undefined {
  return list?.cities.find((c) => projector(c.lat, c.lon)([lon, lat]).every((d) => Math.abs(d) + half <= c.half));
}

/** Neighborhoods and boroughs by city, such as `Dallas, TX`. */
export async function loadSpots(list: Manifest, dir: string, url = SAVED): Promise<Record<string, Spot[]>> {
  return JSON.parse(await text(await file(list.spots, dir, url)));
}

export async function readLive(index: Index, lat: number, lon: number, half: number): Promise<Area> {
  const [place, terrain] = await Promise.all([readPlace(index, lat, lon, half), readTerrain(lat, lon, half)]);
  return { ...place, sources: [...place.sources, ...(terrain?.from ? [terrain.from] : [])], terrain: terrain?.ground ?? null };
}

async function index(known: Manifest | null, dir: string, url: string): Promise<Index> {
  // Overture keeps an edition for about two months, so without a saved index a new one is made.
  if (!known) return buildIndex(await latestRelease());
  const made: Index = JSON.parse(await text(await file(known.index, dir, url)));
  if (made.files.works) return made;
  // An index from before airfields were read. The missing part is looked up once for each edition.
  const path = join(dir, `works.${made.release}.json`);
  const works: Index['files']['works'] = await readFile(path, 'utf8').then(JSON.parse, () => null) ?? await filesOf(made.release, 'works', 3).then(async (found) => {
    // Written aside first, so that nobody reads half of it.
    const part = `${path}.${randomUUID()}`;
    await writeFile(part, JSON.stringify(found));
    await rename(part, path);
    return found;
  }).catch(() => undefined);
  return { ...made, files: { ...made.files, ...(works && { works }) } };
}

/** Turn that lines a square up with the streets around a spot, in degrees. */
export async function streetTurn(at: { lat: number; lon: number; half: number }, dir: string, url = SAVED): Promise<number> {
  const { lat, lon, half } = at;
  const known = await manifest(dir, url);
  const city = cityFor(known, lat, lon, half);
  if (city) return alongStreets(cut(decode(await text(await file(city.file, dir, url))), lat, lon, half), half);
  return alongStreets(await readStreets(await index(known, dir, url), lat, lon, half), half);
}

export async function loadArea(at: { lat: number; lon: number; half: number }, from: { dir: string; url?: string; manifest?: Manifest | null }): Promise<Loaded> {
  const { lat, lon, half } = at;
  const url = from.url ?? SAVED;
  const known = from.manifest === undefined ? await manifest(from.dir, url) : from.manifest;
  const city = cityFor(known, lat, lon, half);
  if (city) return { area: cut(decode(await text(await file(city.file, from.dir, url))), lat, lon, half), from: 'saved', city: `${city.name}, ${city.state}` };
  return { area: await readLive(await index(known, from.dir, url), lat, lon, half), from: 'live' };
}
