import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { alongStreets, type Area, bounds, clipLine, clipRing, cut, decode, encode, heightAt, placeAt, type Point, projector, quarter } from '../src/mapdata/area.ts';
import cities from '../src/mapdata/cities.json' with { type: 'json' };
import { assemble, buildingTags, pieces, type Row, retry, spotsOf } from '../src/mapdata/overture.ts';
import { makePlace } from '../src/mapdata/make.ts';
import { fillRing, Land, points } from '../src/shared/place.ts';
import { cityFor, loadArea, type Manifest } from '../src/mapdata/store.ts';
import { bare, sheetName, tileName } from '../src/mapdata/terrain.ts';

const DALLAS = { lat: 32.7763, lon: -96.7969 };
const BOX = { xmin: 0, ymin: 0, xmax: 0, ymax: 0 };

/** A plain that rises by 1 m for each 100 m to the east, with a street, a yard house, a lake and two trees. */
function sample(): Area {
  const n = 201;
  const heights = Float32Array.from({ length: n * n }, (_, i) => 130 + (i % n) / 10);
  return {
    ...DALLAS, half: 1000, release: 'test', sources: ['OpenStreetMap'], rails: [], terrain: { step: 10, n, heights },
    buildings: [
      { outline: [[480, -10], [520, -10], [520, 30], [480, 30]], holes: [[[490, 0], [510, 0], [510, 20], [490, 20]]], tags: { building: 'yes' }, osm: 'w1' },
      { outline: [[-500, 0], [-480, 0], [-480, 20]], tags: { building: 'house' } },
    ],
    roads: [{ points: [[-1000, 0], [1000, 0]], kind: 'primary', name: 'Main Street' }],
    water: [{ kind: 'lake', rings: [[[550, 50], [900, 50], [900, 400], [550, 400]]] }, { kind: 'stream', line: [[500, -900], [500, 900]] }],
    ground: [{ kind: 'park', rings: [[[-900, -900], [-800, -900], [-800, -800]]] }],
    trees: [[500, 40], [-500, 40]],
  };
}

test('places survive the way to metres and back', () => {
  const p = placeAt(DALLAS.lat, DALLAS.lon, 1234, -567);
  assert.deepEqual(projector(DALLAS.lat, DALLAS.lon)([p.lon, p.lat]), [1234, -567]);
  const [west, south, east, north] = bounds(DALLAS.lat, DALLAS.lon, 400);
  assert.ok(west < DALLAS.lon && east > DALLAS.lon && south < DALLAS.lat && north > DALLAS.lat);
});

test('outlines and lines end at the edge of the square', () => {
  assert.deepEqual(clipRing([[-50, -5], [50, -5], [50, 5], [-50, 5]], 10), [[-10, -5], [10, -5], [10, 5], [-10, 5]]);
  assert.deepEqual(clipRing([[20, 20], [30, 20], [30, 30]], 10), []);
  assert.deepEqual(clipLine([[-20, 0], [0, 0], [20, 0]], 10), [[[-10, 0], [0, 0], [10, 0]]]);
  // Out on one side and back again gives two lines.
  assert.deepEqual(clipLine([[0, 0], [20, 0], [20, 5], [0, 5]], 10), [[[0, 0], [10, 0]], [[10, 5], [0, 5]]]);
  assert.deepEqual(clipLine([[-20, 11], [20, 11]], 10), []);
});

test('text form keeps everything, with heights to 10 cm', () => {
  const a = sample();
  const b = decode(encode(a));
  assert.deepEqual({ ...b, terrain: null }, { ...a, terrain: null });
  a.terrain!.heights.forEach((h, i) => assert.ok(Math.abs(b.terrain!.heights[i]! - h) < 0.051));
  assert.throws(() => decode('{"format":0}'), /format/);
});

test('a small map comes out of a city with its own middle', () => {
  const at = placeAt(DALLAS.lat, DALLAS.lon, 500, 0);
  const a = cut(sample(), at.lat, at.lon, 100);
  assert.deepEqual(a.buildings.map((b) => [b.osm, b.outline[0], b.holes?.[0]?.[0]]), [['w1', [-20, -10], [-10, 0]]]);
  assert.deepEqual(a.roads.map((r) => [r.name, r.points]), [['Main Street', [[-100, 0], [100, 0]]]]);
  assert.deepEqual(a.water.map((w) => w.rings?.[0] ?? w.line), [[[50, 50], [100, 50], [100, 100], [50, 100]], [[0, -100], [0, 100]]]);
  assert.deepEqual([a.ground, a.trees], [[], [[0, 40]]]);
  assert.equal(a.terrain!.n, 21);
  assert.ok(Math.abs(heightAt(a.terrain!, 0, 0) - 145) < 0.02);
  assert.ok(Math.abs(heightAt(a.terrain!, 55, -30) - 145.55) < 0.02);
});

test('a street is cut where its bridge begins and ends', () => {
  const row: Row = {
    bbox: BOX, geometry: { type: 'LineString', coordinates: [] }, class: 'primary', names: { primary: 'Elm Street' },
    road_flags: [{ values: ['is_bridge'], between: [0.25, 0.5] }], level_rules: [{ value: 1, between: [0.25, 0.5] }],
  };
  const line: Point[] = [[0, 0], [40, 0], [100, 0]];
  assert.deepEqual(pieces(row, line), [
    { points: [[0, 0], [25, 0]], kind: 'primary', name: 'Elm Street' },
    { points: [[25, 0], [40, 0], [50, 0]], kind: 'primary', name: 'Elm Street', bridge: true, level: 1 },
    { points: [[50, 0], [100, 0]], kind: 'primary', name: 'Elm Street' },
  ]);
  assert.equal(pieces({ ...row, road_flags: [{ values: ['is_tunnel'] }], level_rules: null }, line)[0]!.tunnel, true);
});

test('rows of the source become buildings, streets and water', () => {
  const near = (x: number, z: number): number[] => {
    const p = placeAt(DALLAS.lat, DALLAS.lon, x, z);
    return [p.lon, p.lat];
  };
  const square = [near(0, 0), near(10, 0), near(10, 10), near(0, 10), near(0, 0)];
  const house: Row = { bbox: BOX, geometry: { type: 'Polygon', coordinates: [square] }, class: 'house', height: 6.94, sources: [{ dataset: 'OpenStreetMap', property: '', record_id: 'w465277735@1' }, { dataset: 'USGS Lidar', property: '/properties/height' }] };
  const a = assemble({ ...DALLAS, half: 100, release: 'test' }, {
    buildings: [house, { ...house, is_underground: true }],
    segments: [{ bbox: BOX, geometry: { type: 'LineString', coordinates: [near(-200, 0), near(200, 0)] }, subtype: 'road', class: 'residential' }, { bbox: BOX, geometry: { type: 'LineString', coordinates: [near(0, 0), near(0, 50)] }, subtype: 'rail', class: 'tram' }],
    water: [{ bbox: BOX, geometry: { type: 'MultiPolygon', coordinates: [[square], [square]] }, subtype: 'lake', class: null }],
    use: [], land: [{ bbox: BOX, geometry: { type: 'Point', coordinates: near(5, 5) }, class: 'tree' }],
    works: [
      { bbox: BOX, geometry: { type: 'LineString', coordinates: [near(0, -200), near(0, 200)] }, subtype: 'airport', class: 'runway' },
      { bbox: BOX, geometry: { type: 'Polygon', coordinates: [square] }, subtype: 'airport', class: 'military_airport', names: { primary: 'Üs', common: { en: 'Base' } } },
      { bbox: BOX, geometry: { type: 'LineString', coordinates: [near(0, 0), near(9, 0)] }, subtype: 'barrier', class: 'fence' },
    ],
  });
  assert.deepEqual(a.buildings, [{ outline: [[0, 0], [10, 0], [10, 10], [0, 10]], tags: { building: 'house', height: '6.9' }, osm: 'w465277735' }]);
  assert.deepEqual(a.roads, [{ points: [[-100, 0], [100, 0]], kind: 'residential' }]);
  assert.deepEqual(a.airfield, [{ kind: 'runway', line: [[0, -100], [0, 100]] }, { kind: 'airport', name: 'Base', rings: [[[0, 0], [10, 0], [10, 10], [0, 10]]] }]);
  assert.deepEqual([a.rails.length, a.water.length, a.trees, a.sources], [1, 2, [[5, 5]], ['OpenStreetMap', 'USGS Lidar']]);
  assert.equal(buildingTags({ ...house, class: null, subtype: 'education' }).building, 'school');
});

test('neighborhoods go to the city above them', () => {
  const at = (id: string, name: string, subtype: string, parent: string, lon = -74.006, lat = 40.7127) => ({ id, names: { primary: name }, subtype, geometry: { coordinates: [lon, lat] as [number, number] }, hierarchies: [[{ division_id: parent, subtype: 'locality' }, { division_id: id, subtype }]] });
  const rows = [
    at('ny', 'New York', 'locality', 'state'), at('far', 'New York', 'locality', 'state', -90),
    at('b1', 'The Bronx', 'neighborhood', 'ny'), at('b2', 'The Bronx', 'locality', 'ny'), at('f', 'Fordham', 'neighborhood', 'ny', -73.897, 40.862),
    at('x', 'Elsewhere', 'neighborhood', 'far'), at('p', 'Port Saint Lucie', 'locality', 'state', -80.35, 27.29), at('t', 'Tradition', 'neighborhood', 'p'),
    { ...at('h', 'Capitol Hill', 'macrohood', 'x', -104.98, 39.73), hierarchies: [[{ division_id: 'c', subtype: 'county', name: 'Denver' }]] },
  ];
  const got = spotsOf(rows, [{ name: 'New York', lat: 40.7127, lon: -74.006 }, { name: 'Port St. Lucie', lat: 27.29, lon: -80.35 }, { name: 'Denver', lat: 39.7392, lon: -104.9849 }]);
  assert.deepEqual(got.map((l) => l.map((s) => [s.name, s.kind])), [[['Fordham', 'neighborhood'], ['The Bronx', 'district']], [['Tradition', 'neighborhood']], [['Capitol Hill', 'neighborhood']]]);
  assert.deepEqual([got[0]![0]!.lat, got[0]![0]!.lon], [40.862, -73.897]);
});

test('a place inside a saved city never goes to the network', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mapdata-'));
  try {
    const list: Manifest = { release: 'test', index: 'none', spots: 'none', cities: [{ name: 'Dallas', state: 'TX', ...DALLAS, half: 1000, file: 'dallas.json.gz', bytes: 1 }] };
    await writeFile(join(dir, 'dallas.json.gz'), gzipSync(encode(sample())));
    const got = await loadArea({ ...DALLAS, half: 400 }, { dir, manifest: list, url: 'http://127.0.0.1:1/' });
    assert.deepEqual([got.from, got.city, got.area.roads.length], ['saved', 'Dallas, TX', 1]);
    const edge = placeAt(DALLAS.lat, DALLAS.lon, 700, 0);
    assert.equal(cityFor(list, edge.lat, edge.lon, 400), undefined);
    assert.ok(cityFor(list, edge.lat, edge.lon, 300));
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('a dropped connection is tried again, but not for ever', async () => {
  let calls = 0;
  const drop = (times: number) => async (): Promise<string> => {
    if (calls++ < times) throw new TypeError('fetch failed');
    return 'data';
  };
  assert.equal(await retry('Heights', drop(3), 1), 'data');
  calls = 0;
  await assert.rejects(retry('Heights', drop(9), 1), /Heights: fetch failed/);
  assert.equal(calls, 4);
});

test('the list has 100 different places in the United States', () => {
  assert.equal(new Set(cities.map((c) => c.name + c.state)).size, 100);
  for (const c of cities) assert.ok(c.lat > 18 && c.lat < 62 && c.lon > -160 && c.lon < -66, c.name);
  assert.equal(sheetName(32.7763, -96.7969), 'n33w097');
  assert.equal(sheetName(61.2, -149.9), 'n62w150');
});

test('a square turns with the streets, and everything in it with the square', () => {
  const at = placeAt(DALLAS.lat, DALLAS.lon, 500, 0);
  // Turned to the east, the street that ran across runs up, and the ground rises towards the top.
  const a = cut(sample(), at.lat, at.lon, 100, 90);
  assert.deepEqual(a.roads.map((r) => r.points), [[[0, 100], [0, -100]]]);
  assert.deepEqual(a.trees, [[40, 0]]);
  assert.ok(heightAt(a.terrain!, 0, -90) > heightAt(a.terrain!, 0, 90) + 1.7);
  assert.equal(a.turn, 90);
  const rad = (d: number): number => (d * Math.PI) / 180;
  const street = (deg: number, off: number, kind = 'residential') => ({ kind, points: [-400, 400].map((s): Point => [Math.cos(rad(deg)) * s - Math.sin(rad(deg)) * off, Math.sin(rad(deg)) * s + Math.cos(rad(deg)) * off]) });
  const grid = [-200, -100, 0, 100, 200].flatMap((off) => [street(-28, off), street(62, off)]);
  assert.ok(Math.abs(alongStreets({ roads: [...grid, street(10, 0), street(0, 5, 'motorway')] }, 570) + 28) < 0.2);
  const straight = cut({ ...sample(), roads: grid }, DALLAS.lat, DALLAS.lon, 570, -28);
  assert.ok(Math.abs(alongStreets(straight, 570)) < 0.2, 'nothing is left to turn');
  assert.equal(alongStreets({ roads: Array.from({ length: 18 }, (_, i) => street(i * 10, 0)) }, 570), 0, 'an old town keeps north at the top');
  assert.equal(alongStreets({ roads: [] }, 570), 0);
  assert.deepEqual([50, -45, 45, 180, -100].map(quarter), [-40, 45, 45, 0, -10]);
});

test('files of heights abroad are named after their south-west corner, and roofs are taken off', () => {
  assert.equal(tileName(48.86, 2.29), 'Copernicus_DSM_COG_10_N48_00_E002_00_DEM');
  assert.equal(tileName(-33.86, -70.6), 'Copernicus_DSM_COG_10_S34_00_W071_00_DEM');
  const n = 101;
  const hill = (i: number): number => i % n * 0.5;
  const heights = Float32Array.from({ length: n * n }, (_, i) => hill(i) + (Math.abs(i % n - 50) < 5 && Math.abs(Math.floor(i / n) - 50) < 5 ? 60 : 0));
  const t = bare({ step: 10, n, heights });
  assert.ok(Math.abs(heightAt(t, 0, 0) - 25) < 3, 'the tower is gone');
  assert.ok(heightAt(t, 400, 0) - heightAt(t, -400, 0) > 35, 'the slope stays');
});

test('open ground without a street makes a map with cover, and open water does not', async () => {
  const half = 570;
  const base: Area = { ...DALLAS, half: half + 150, release: 'test', sources: ['OpenStreetMap'], rails: [], terrain: null, buildings: [], roads: [], water: [], ground: [], trees: [] };
  const apron: Point[] = [[100, 60], [300, 60], [300, 200], [100, 200]];
  const field: Area = { ...base, airfield: [{ kind: 'runway', line: [[-700, 0], [700, 0]] }, { kind: 'apron', rings: [apron] }] };
  const ask = { key: 'open', name: 'Open', place: 'Open', story: 'S', lat: DALLAS.lat, lon: DALLAS.lon, half };
  const { data } = await makePlace(field, ask);
  assert.deepEqual(data.spawns.map((s) => s.length), [4, 4]);
  assert.ok(data.pairs.length >= 5 && data.supplies.length > 4);
  assert.ok(data.banks!.length > 40 && data.stores!.length > 10, 'something to hide behind');
  assert.ok(data.fight![1] >= 200, 'tanks fight from farther away than in a town');
  assert.ok(data.banks!.every((b) => Math.abs(b[1]!) > 225 && Math.abs(b[3]!) > 225), 'the runway stays free');
  const land = new Land(data);
  const [ax, az, bx, bz] = data.banks![0]!.map((v) => v / 10);
  assert.ok(land.heightAt((ax! + bx!) / 2, (az! + bz!) / 2) > 1.5, 'banks are part of the ground');
  assert.ok(points(data.airfield!.strips[0]!.at).length > 100);
  let paved = 0;
  fillRing(points(data.airfield!.aprons[0]!), half, 4, () => paved++);
  assert.ok(Math.abs(paved * 16 - 200 * 140) < 2500);
  const sea: Area = { ...base, water: [{ kind: 'ocean', rings: [[[-720, -720], [720, -720], [720, 720], [-720, 720]]] }] };
  await assert.rejects(makePlace(sea, ask));
});

test('an airfield lies along its runway', () => {
  assert.ok(Math.abs(alongStreets({ roads: [], airfield: [{ kind: 'runway', line: [[0, 0], [400, -100]] }] }, 500) + 14) < 1.6);
});
