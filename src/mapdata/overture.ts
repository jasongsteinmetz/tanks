// Reads streets, buildings, water and ground cover of any place from Overture Maps, which puts out a
// new edition of OpenStreetMap and other open data every month. Its files hold the whole world, sorted
// by place, so only the parts around the wanted square are fetched.

import { type AsyncBuffer, type FileMetaData, parquetMetadataAsync, parquetReadObjects, type RowGroup } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { type Area, bounds, clipLine, clipRing, type Point, projector, type Rings, type Way } from './area.ts';

const BUCKET = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/';
type Box = readonly [west: number, south: number, east: number, north: number];

const LAYERS = {
  buildings: { path: 'theme=buildings/type=building', columns: ['bbox', 'geometry', 'names', 'sources', 'subtype', 'class', 'height', 'min_height', 'num_floors', 'facade_material', 'facade_color', 'roof_material', 'roof_shape', 'roof_color', 'roof_height', 'is_underground'] },
  segments: { path: 'theme=transportation/type=segment', columns: ['bbox', 'geometry', 'names', 'sources', 'subtype', 'class', 'subclass', 'road_surface', 'road_flags', 'rail_flags', 'level_rules', 'width_rules'] },
  water: { path: 'theme=base/type=water', columns: ['bbox', 'geometry', 'names', 'sources', 'subtype', 'class'] },
  use: { path: 'theme=base/type=land_use', columns: ['bbox', 'geometry', 'names', 'sources', 'subtype', 'class'] },
  land: { path: 'theme=base/type=land', columns: ['bbox', 'geometry', 'names', 'sources', 'subtype', 'class'] },
} as const;
type Layer = keyof typeof LAYERS;

/** Which file covers which part of the world. */
export interface Index {
  release: string;
  files: Record<Layer, [key: string, size: number, box: Box][]>;
}

/** Fetches, and tries again when the connection or the server fails. */
export async function get(url: string, init?: RequestInit): Promise<Response> {
  for (let wait = 500; ; wait *= 3) {
    const r = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) }).catch((e: Error) => e);
    if (!(r instanceof Error) && r.ok) return r;
    const lasting = !(r instanceof Error) && r.status < 500 && r.status !== 429;
    if (lasting || wait > 5000) throw new Error(`${url}: ${r instanceof Error ? r.message : r.status}`, { cause: r });
    await new Promise((done) => setTimeout(done, wait));
  }
}

async function list(query: string): Promise<string[]> {
  const out: string[] = [];
  for (let next = ''; ;) {
    const text = await (await get(`${BUCKET}?list-type=2&${query}${next && `&continuation-token=${encodeURIComponent(next)}`}`)).text();
    out.push(text);
    next = /<NextContinuationToken>(.*?)</.exec(text)?.[1] ?? '';
    if (!next) return out;
  }
}

export async function latestRelease(): Promise<string> {
  const names = (await list('prefix=release/&delimiter=/')).flatMap((t) => [...t.matchAll(/<Prefix>release\/([\d.-]+)\/</g)].map((m) => m[1]!));
  if (!names.length) throw new Error('Overture Maps lists no edition');
  return names.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)!;
}

function remote(key: string, byteLength: number): AsyncBuffer {
  return {
    byteLength,
    slice: async (from, to = byteLength) => (await get(BUCKET + key, { headers: { range: `bytes=${from}-${to - 1}` } })).arrayBuffer(),
  };
}

const footers = new Map<string, Promise<FileMetaData>>();
/** The table of contents at the end of a file. The last few are kept, since places near each other share files. */
function footer(key: string, size: number): Promise<FileMetaData> {
  let f = footers.get(key);
  if (!f) {
    f = parquetMetadataAsync(remote(key, size), { initialFetchSize: 2_500_000 });
    f.catch(() => footers.delete(key));
    footers.set(key, f);
    if (footers.size > 24) footers.delete(footers.keys().next().value!);
  }
  return f;
}

function boxOf(g: RowGroup): Box {
  const edge = (name: string, side: 'min_value' | 'max_value'): number => {
    const v = g.columns.find((c) => c.meta_data?.path_in_schema.join('.') === `bbox.${name}`)?.meta_data?.statistics?.[side];
    if (typeof v !== 'number') throw new Error('An Overture file has no bounds');
    return v;
  };
  return [edge('xmin', 'min_value'), edge('ymin', 'min_value'), edge('xmax', 'max_value'), edge('ymax', 'max_value')];
}

const meet = (a: Box, b: Box): boolean => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/** Runs a job for every item, a few at a time. */
export async function each<T>(items: readonly T[], width: number, job: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: width }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await job(item);
  }));
}

/** Looks at the end of every file once. Takes about a minute, and saves that for every place afterwards. */
export async function buildIndex(release: string): Promise<Index> {
  const files = {} as Index['files'];
  for (const layer of Object.keys(LAYERS) as Layer[]) {
    const found = (await list(`prefix=release/${release}/${LAYERS[layer].path}/`)).flatMap((t) => [...t.matchAll(/<Key>(.*?)<\/Key>[\s\S]*?<Size>(\d+)</g)]);
    const rows: Index['files'][Layer] = [];
    await each(found.filter((m) => m[1]!.endsWith('.parquet')), 24, async (m) => {
      const meta = await parquetMetadataAsync(remote(m[1]!, Number(m[2])), { initialFetchSize: 2_500_000 });
      const boxes = meta.row_groups.map(boxOf);
      const all = (k: 0 | 1 | 2 | 3, pick: typeof Math.min): number => boxes.reduce((v, b) => pick(v, b[k]), boxes[0]![k]);
      rows.push([m[1]!, Number(m[2]), [all(0, Math.min), all(1, Math.min), all(2, Math.max), all(3, Math.max)]]);
    });
    if (!rows.length) throw new Error(`Overture Maps ${release} has no ${layer}`);
    files[layer] = rows.sort((a, b) => a[0].localeCompare(b[0]));
  }
  return { release, files };
}

type Ruled<T> = ({ between?: [number, number] | null } & T)[] | null | undefined;
type Geometry =
  | { type: 'Point'; coordinates: number[] }
  | { type: 'LineString' | 'MultiPoint'; coordinates: number[][] }
  | { type: 'Polygon' | 'MultiLineString'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] };
/** The columns of a row that are used here. */
export interface Row {
  bbox: { xmin: number; ymin: number; xmax: number; ymax: number };
  geometry: Geometry;
  names?: { primary?: string | null } | null;
  sources?: { property?: string | null; dataset: string; record_id?: string | null }[] | null;
  subtype?: string | null;
  class?: string | null;
  subclass?: string | null;
  height?: number | null;
  min_height?: number | null;
  num_floors?: number | null;
  facade_material?: string | null;
  facade_color?: string | null;
  roof_material?: string | null;
  roof_shape?: string | null;
  roof_color?: string | null;
  roof_height?: number | null;
  is_underground?: boolean | null;
  road_surface?: Ruled<{ value: string }>;
  road_flags?: Ruled<{ values: string[] }>;
  rail_flags?: Ruled<{ values: string[] }>;
  level_rules?: Ruled<{ value: number }>;
  width_rules?: Ruled<{ value: number }>;
}

async function rows(index: Index, layer: Layer, box: Box): Promise<Row[]> {
  const files = index.files[layer].filter((f) => meet(f[2], box));
  const parts = await Promise.all(files.map(async ([key, size]) => {
    const metadata = await footer(key, size);
    const groups = metadata.row_groups.filter((g) => meet(boxOf(g), box));
    const have = new Set(metadata.schema.map((s) => s.name));
    return Promise.all(groups.map(async (g) => {
      const all = await parquetReadObjects({
        file: remote(key, size),
        metadata: { ...metadata, row_groups: [g], num_rows: g.num_rows },
        columns: LAYERS[layer].columns.filter((c) => have.has(c)),
        compressors,
      }) as unknown as Row[];
      return all.filter((r) => meet([r.bbox.xmin, r.bbox.ymin, r.bbox.xmax, r.bbox.ymax], box));
    }));
  }));
  return parts.flat(2);
}

/** `building` in OpenStreetMap for buildings of which only the use is known. */
const USES: Record<string, string> = { agricultural: 'farm_auxiliary', civic: 'civic', commercial: 'commercial', education: 'school', industrial: 'industrial', medical: 'hospital', outbuilding: 'shed', religious: 'church', residential: 'residential' };

export function buildingTags(r: Row): Record<string, string> {
  const tags: Record<string, string> = { building: r.class ?? USES[r.subtype ?? ''] ?? 'yes' };
  const put = (key: string, v: string | number | null | undefined): void => {
    if (v !== null && v !== undefined && v !== '') tags[key] = String(typeof v === 'number' ? Math.round(v * 10) / 10 : v);
  };
  put('name', r.names?.primary);
  put('height', r.height);
  put('min_height', r.min_height);
  put('building:levels', r.num_floors);
  put('building:material', r.facade_material);
  put('building:colour', r.facade_color);
  put('roof:material', r.roof_material);
  put('roof:shape', r.roof_shape);
  put('roof:colour', r.roof_color);
  put('roof:height', r.roof_height);
  return tags;
}

const lengthOf = (a: Point, b: Point): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Cuts a street where a bridge, a tunnel, its level, width or surface begins or ends. */
export function pieces(r: Row, line: Point[]): Way[] {
  const flags = r.road_flags ?? r.rail_flags;
  const ends = new Set([0, 1]);
  for (const list of [flags, r.level_rules, r.width_rules, r.road_surface]) for (const rule of list ?? []) rule.between?.forEach((t) => ends.add(t));
  const stops = [...ends].sort((a, b) => a - b);
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1]! + lengthOf(line[i - 1]!, line[i]!));
  const total = along.at(-1)!;
  if (!total) return [];
  const at = (d: number): Point => {
    const i = Math.max(1, along.findIndex((a) => a >= d));
    const t = (d - along[i - 1]!) / (along[i]! - along[i - 1]! || 1);
    return [0, 1].map((k) => Math.round((line[i - 1]![k]! + (line[i]![k]! - line[i - 1]![k]!) * t) * 10) / 10) as Point;
  };
  const out: Way[] = [];
  for (let i = 1; i < stops.length; i++) {
    const [a, b] = [stops[i - 1]!, stops[i]!];
    const holds = (rule: { between?: [number, number] | null }): boolean => !rule.between || (rule.between[0] <= a && rule.between[1] >= b);
    const [from, to] = [a * total, b * total];
    const points = [a === 0 ? line[0]! : at(from), ...line.filter((_, k) => along[k]! > from && along[k]! < to), b === 1 ? line.at(-1)! : at(to)]
      .filter((p, k, l) => !k || lengthOf(p, l[k - 1]!) > 0);
    if (points.length < 2) continue;
    const marks = (flags ?? []).filter(holds).flatMap((f) => f.values);
    const level = r.level_rules?.find(holds)?.value;
    const width = r.width_rules?.find(holds)?.value;
    const surface = r.road_surface?.find(holds)?.value;
    out.push({
      points,
      kind: r.class ?? 'unknown',
      ...(r.names?.primary && { name: r.names.primary }),
      ...(r.subclass && { use: r.subclass }),
      ...(marks.includes('is_bridge') && { bridge: true as const }),
      ...(marks.includes('is_tunnel') && { tunnel: true as const }),
      ...(level && { level }),
      ...(width && { width: Math.round(width * 10) / 10 }),
      ...(surface && surface !== 'unknown' && { surface }),
    });
  }
  return out;
}

/** Everything but the heights of the ground. */
export async function readPlace(index: Index, lat: number, lon: number, half: number): Promise<Omit<Area, 'terrain'>> {
  const box = bounds(lat, lon, half);
  const [buildings, segments, water, use, land] = await Promise.all((Object.keys(LAYERS) as Layer[]).map((l) => rows(index, l, box)));
  return assemble({ lat, lon, half, release: index.release }, { buildings: buildings!, segments: segments!, water: water!, use: use!, land: land! });
}

export function assemble(at: Pick<Area, 'lat' | 'lon' | 'half' | 'release'>, found: Record<Layer, Row[]>): Omit<Area, 'terrain'> {
  const { half } = at;
  const put = projector(at.lat, at.lon);
  const ring = (r: number[][]): Point[] => {
    const o = r.map(put).filter((p, i, l) => !i || p[0] !== l[i - 1]![0] || p[1] !== l[i - 1]![1]);
    // The source repeats the first corner at the end.
    if (o.length > 1 && o[0]![0] === o.at(-1)![0] && o[0]![1] === o.at(-1)![1]) o.pop();
    return o;
  };
  const polygons = (g: Geometry): Rings[] => {
    const list = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    return list.map((p) => p.map(ring).filter((r, i) => !i || r.length > 2)).filter((p) => p[0]!.length > 2);
  };
  const lines = (g: Geometry): Point[][] => (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []).map((l) => l.map(put));
  const covers = (g: Geometry): Rings[] => polygons(g).map((p) => p.map((r) => clipRing(r, half)).filter((r, i) => !i || r.length)).filter((p) => p[0]!.length);
  const label = (r: Row): { name?: string } => (r.names?.primary ? { name: r.names.primary } : {});
  const sources = new Set<string>();
  for (const r of Object.values(found).flat()) for (const s of r.sources ?? []) sources.add(s.dataset);

  const out: Omit<Area, 'terrain'> = { ...at, sources: [...sources].sort(), buildings: [], roads: [], rails: [], water: [], ground: [], trees: [] };
  for (const r of found.buildings) {
    if (r.is_underground) continue;
    const osm = r.sources?.find((s) => s.dataset === 'OpenStreetMap' && !s.property)?.record_id?.replace(/@.*/, '');
    for (const [outline, ...holes] of polygons(r.geometry)) out.buildings.push({ outline: outline!, ...(holes.length && { holes }), tags: buildingTags(r), ...(osm && { osm }) });
  }
  for (const r of found.segments) {
    const ways = lines(r.geometry).flatMap((l) => pieces(r, l)).flatMap((w) => clipLine(w.points, half).map((points) => ({ ...w, points })));
    if (r.subtype === 'road') out.roads.push(...ways);
    else if (r.subtype === 'rail') out.rails.push(...ways);
  }
  for (const r of found.water) {
    const kind = r.class ?? r.subtype ?? 'water';
    for (const rings of covers(r.geometry)) out.water.push({ kind, ...label(r), rings });
    for (const l of lines(r.geometry)) for (const line of clipLine(l, half)) out.water.push({ kind, ...label(r), line });
  }
  for (const r of [...found.land, ...found.use]) {
    const kind = r.class ?? r.subtype ?? 'land';
    if (r.geometry.type === 'Point' && kind === 'tree') {
      const p = put(r.geometry.coordinates);
      if (Math.abs(p[0]) <= half && Math.abs(p[1]) <= half) out.trees.push(p);
    }
    for (const rings of covers(r.geometry)) out.ground.push({ kind, ...label(r), rings });
  }
  return out;
}
