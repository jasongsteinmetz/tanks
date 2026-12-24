import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { across, bands, doorShift, readSheet, type Sheet, wallHeight } from '../src/client/templates/sheet.ts';
import { area, boxSite, inset, plan, planAll, type Point, ShellBuilder, type Site, tidy } from '../src/client/templates/shell.ts';
import { MATERIALS, metres, pickStyle, pickWall, type Region, regionAt, type Style, STYLES, type StyleName, type Tags } from '../src/client/templates/styles.ts';
import { sacredHeart } from '../src/client/gfx/church.ts';
import { LANDMARKS } from '../src/shared/landmarks.ts';
import { MapId } from '../src/shared/config.ts';
import { MAPS } from '../src/shared/maps.ts';
import { isPlace } from '../src/shared/place.ts';
import { World } from '../src/shared/world.ts';

const dir = 'src/client/templates/svg/';
const svg = (name: string): string => readFileSync(`${dir}${name}.svg`, 'utf8');
const sheet = (name: string): Sheet => readSheet(svg(name));
const layer = (): number => 0;
const rect = (w: number, d: number): Point[] => [[0, 0], [w, 0], [w, d], [0, d]];

test('every template picture exists, is used, and its measurements add up', () => {
  const own = Object.values(LANDMARKS).flatMap((l) => (l.own ? Object.values(l.own.pictures).flat() : []));
  const used = new Set([...own, ...MATERIALS, ...Object.values(STYLES).flatMap((s: Style) => [s.facade, s.gable, ...s.roofs])]);
  for (const name of used) assert.ok(readdirSync(dir).includes(`${name}.svg`), name);
  // Only pictures that a tag on the map asks for may be missing from the styles.
  const spare = readdirSync(dir).map((f) => f.replace('.svg', '')).filter((n) => !used.has(n));
  assert.deepEqual(spare, []);
  for (const s of Object.values(STYLES) as Style[]) {
    const m = sheet(s.facade);
    assert.ok(m.bays > 0 && m.floors > 0 && m.pier > 0, s.facade);
    assert.ok(Math.abs(m.cap + m.floors * m.floor + m.ground - m.height) < 1e-6, s.facade);
    if (s.paints.length) assert.ok(m.paint, `${s.facade} has a colour to replace`);
  }
});

test('pictures leave room for a wall material exactly where a style brings one', () => {
  const open = (name: string): boolean => / class="(wall|[^"]* wall)\b/.test(svg(name));
  for (const [name, s] of Object.entries(STYLES) as [string, Style][]) {
    const brings = s.walls === 'siding' || s.walls.length > 0;
    assert.equal(open(s.facade), brings, name);
    // Without a material the open places of a gable would stay white.
    if (!brings && s.shape === 'gable') assert.ok(!open(s.gable), `${name} ${s.gable}`);
  }
  for (const m of MATERIALS) assert.ok(!open(m), m);
});

test('houses are clad like those the Census Bureau counted', () => {
  const share = (region: Region, kind: RegExp): number => {
    let n = 0;
    for (let seed = 0; seed < 4000; seed++) if (kind.test(pickWall({}, STYLES.ranch, region, seed)!)) n++;
    return n / 40;
  };
  assert.ok(Math.abs(share('northeast', /vinyl/) - 72) < 4);
  assert.ok(Math.abs(share('west', /stucco/) - 55) < 4);
  assert.ok(share('south', /brick/) > 30);
  assert.match(pickWall({ 'building:material': 'brick' }, STYLES['strip-mall'], 'america', 1)!, /brick/);
});

test('cities fall into the right region', () => {
  const cities: [string, number, number, Region][] = [
    ['Dallas', 32.78, -96.8, 'south'], ['Tampa', 27.95, -82.46, 'south'], ['Boston', 42.36, -71.06, 'northeast'], ['New York', 40.71, -74.01, 'northeast'], ['Chicago', 41.88, -87.63, 'midwest'], ['Phoenix', 33.45, -112.07, 'southwest'],
    ['Santa Fe', 35.69, -105.94, 'southwest'], ['Los Angeles', 34.05, -118.24, 'west'], ['Seattle', 47.61, -122.33, 'west'], ['Rothenburg', 49.38, 10.18, 'europe'], ['London', 51.5, -0.13, 'britain'], ['Calais', 50.95, 1.86, 'europe'], ['Honolulu', 21.3, -157.86, 'west'], ['Miami', 25.77, -80.19, 'south'], ['El Paso', 31.8, -106.4, 'southwest'], ['Mexico City', 19.43, -99.13, 'tropics'], ['Monterrey', 25.67, -100.31, 'tropics'], ['Rio', -22.9, -43.2, 'tropics'],
    ['Cairo', 30.04, 31.24, 'arid'], ['Tunis', 36.8, 10.18, 'arid'], ['Malaga', 36.72, -4.42, 'mediterranean'], ['Athens', 37.98, 23.73, 'mediterranean'], ['Istanbul', 41, 28.98, 'mediterranean'], ['Mumbai', 19.05, 72.87, 'tropics'], ['Delhi', 28.6, 77.2, 'tropics'], ['Lagos', 6.45, 3.4, 'tropics'],
    ['Tokyo', 35.68, 139.76, 'asia'], ['Beijing', 39.9, 116.4, 'asia'], ['Singapore', 1.29, 103.85, 'tropics'], ['Sydney', -33.87, 151.2, 'west'], ['Moscow', 55.75, 37.62, 'europe'], ['Rome', 41.9, 12.5, 'mediterranean'],
  ];
  for (const [name, lat, lon, region] of cities) assert.equal(regionAt(lat, lon), region, name);
});

test('a map never asks for more facades than allowed, and keeps shops shops', () => {
  const kinds = ['house', 'yes', 'retail', 'office', 'apartments', 'school', 'church', 'warehouse', 'industrial', 'hotel', 'barn', 'parking'];
  const sites: Site[] = Array.from({ length: 600 }, (_, i) => ({ outline: rect(10 + (i % 7) * 6, 9 + (i % 5) * 5), tags: { building: kinds[i % kinds.length] } as Tags, seed: i }));
  const all = planAll(sites, 'south', sheet, 999);
  const few = planAll(sites, 'south', sheet, 12);
  assert.ok(new Set(all.map((e) => e.plan.name)).size > 24);
  assert.equal(few.length, all.length);
  assert.ok(new Set(few.map((e) => e.plan.name)).size <= 12);
  few.forEach((e, i) => assert.equal(e.plan.style.use, all[i]!.plan.style.use));
});

test('the front door is on the street side only', () => {
  for (const s of Object.values(STYLES)) {
    const m = sheet(s.facade);
    if (m.door === null) continue;
    const bay = m.width / m.bays;
    for (let n = 1; n <= m.bays; n++) {
      const first = doorShift(m, n * bay);
      assert.ok(first <= m.door && m.door < first + n, `${s.facade} ${n}`);
    }
    assert.ok(bands(m, 7, 2, true)[0]!.v0 <= (m.cap + m.floors * m.floor) / m.height + 1e-9, s.facade);
  }
  const front = (street: Point): number => plan({ outline: rect(14, 11), tags: {}, seed: 1, style: 'colonial', street }, 'america', sheet)!.front;
  assert.equal(new Set([front([0, 1]), front([0, -1]), front([1, 0]), front([-1, 0])]).size, 4);
});

test('pictures stand alone and only use known classes', () => {
  const known = new Set(['glass', 'metal', 'deep', 'in', 'out', 'high', 'paint', 'ink', 'wall']);
  for (const f of readdirSync(dir)) {
    const text = readFileSync(dir + f, 'utf8');
    for (const m of text.matchAll(/class="([^"]*)"/g)) for (const c of m[1]!.split(' ')) assert.ok(known.has(c), `${f}: ${c}`);
    assert.doesNotMatch(text, /<script|<image|<text|href="(?!#)/, f);
    const ids = new Set([...text.matchAll(/ id="([^"]*)"/g)].map((m) => m[1]));
    for (const m of text.matchAll(/(?:href="#|url\(#)([^")]*)/g)) assert.ok(ids.has(m[1]), `${f}: ${m[1]}`);
  }
});

test('storeys fill a wall without gaps', () => {
  const m = sheet('old-town');
  for (const [h, n] of [[wallHeight(m, 3), 3], [11, 3], [4, 1]] as const) {
    const b = bands(m, h, n);
    assert.equal(b[0]!.y0, 0);
    assert.ok(Math.abs(b.at(-1)!.y1 - h) < 1e-9);
    for (let i = 1; i < b.length; i++) assert.equal(b[i]!.y0, b[i - 1]!.y1);
    for (const r of b) assert.ok(r.v0 > r.v1 && r.v1 >= 0 && r.v0 <= 1 + 1e-9);
  }
  assert.ok(across(m, 0.8, 1).plain);
  const wide = across(m, 14, 0);
  assert.equal(wide.to - wide.from, 5);
});

test('tags choose sensible templates, and always the same ones', () => {
  assert.equal(STYLES[pickStyle({ building: 'house' }, 120, 'america', 1)].use, 'home');
  assert.equal(pickStyle({ building: 'office', start_date: '1931', 'building:levels': '30', 'building:architecture': 'art_deco' }, 900, 'america', 1), 'art-deco');
  assert.equal(pickStyle({ building: 'church' }, 500, 'south', 1), 'gothic-church');
  assert.equal(pickStyle({ building: 'house' }, 120, 'mediterranean', 1), 'mediterranean');
  assert.equal(pickStyle({ building: 'house', 'building:material': 'timber_framing' }, 120, 'europe', 1), 'half-timbered');
  assert.equal(pickStyle({ building: 'supermarket' }, 3000, 'europe', 1), 'big-store');
  assert.equal(pickStyle({ building: 'office', 'building:material': 'glass', 'building:levels': '40' }, 900, 'america', 1), 'glass-tower');
  for (const building of [undefined, 'yes', 'apartments', 'retail', 'church', 'no-such-kind']) {
    for (const region of ['northeast', 'midwest', 'south', 'southwest', 'west', 'america', 'europe', 'mediterranean'] as const) {
      for (let seed = 0; seed < 20; seed++) {
        const name = pickStyle({ building }, 20 + seed * 200, region, seed);
        assert.ok(name in STYLES);
        assert.equal(name, pickStyle({ building }, 20 + seed * 200, region, seed));
      }
    }
  }
  assert.equal(metres('12.5 m'), 12.5);
  assert.ok(Math.abs(metres("40'")! - 12.192) < 1e-9);
  assert.equal(metres('tall'), undefined);
});

const build = (site: Site) => {
  const p = plan(site, 'europe', sheet)!;
  const b = new ShellBuilder(sheet, layer);
  b.add(site, p);
  const wall = {} as never;
  const faces = b.build(wall, null as never).flatMap((m) => {
    const [at, normal, tone] = (['position', 'normal', 'tone'] as const).map((n) => m.geometry.getAttribute(n));
    return Array.from({ length: at!.count / 3 }, (_, i) => {
      const [a, q, r] = [0, 1, 2].map((k) => [at!.getX(i * 3 + k), at!.getY(i * 3 + k), at!.getZ(i * 3 + k)] as const) as [Corner, Corner, Corner];
      const u = [q[0] - a[0], q[1] - a[1], q[2] - a[2]] as const;
      const v = [r[0] - a[0], r[1] - a[1], r[2] - a[2]] as const;
      // Twice the area, in the direction the corners turn. The stored normal must agree.
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
      assert.ok(n.every(Number.isFinite));
      assert.ok(n[0] * normal!.getX(i * 3) + n[1] * normal!.getY(i * 3) + n[2] * normal!.getZ(i * 3) >= 0);
      return { wall: m.material === wall, n, a, under: Math.abs(tone!.getX(i * 3) - 0.35) < 1e-4, ys: [a[1], q[1], r[1]] };
    });
  });
  const ys = faces.flatMap((f) => f.ys);
  return { p, faces, low: Math.min(...ys), high: Math.max(...ys) };
};
type Corner = readonly [number, number, number];

test('buildings without height or storeys still get both', () => {
  for (const style of Object.keys(STYLES) as StyleName[]) {
    for (let seed = 0; seed < 5; seed++) {
      const p = plan({ outline: rect(14, 11), tags: {}, seed, style }, 'europe', sheet)!;
      assert.ok(p.storeys >= STYLES[style].storeys[0] && p.storeys <= STYLES[style].storeys[1], `${style} ${p.storeys}`);
      assert.ok(p.eaves > 2.4);
    }
  }
  const tall = plan({ outline: rect(20, 20), tags: { height: '60' }, seed: 1, style: 'stone-office' }, 'america', sheet)!;
  assert.equal(tall.eaves, 60);
});

test('walls and roofs face outwards for either direction of the outline', () => {
  const L: Point[] = [[0, 0], [20, 0], [20, 9], [9, 9], [9, 22], [0, 22]];
  for (const style of ['old-town', 'mediterranean', 'brick-apartment'] as const) {
    for (const o of [rect(10, 16), rect(16, 10), L]) {
      for (const outline of [o, [...o].reverse()]) {
        const { p, faces, low, high } = build({ outline, tags: { 'building:levels': '3' }, seed: 4, style });
        // Outward walls add up to twice the ground area for each metre of height.
        const flow = faces.filter((f) => f.wall).reduce((s, f) => s + (f.a[0] * f.n[0] + f.a[2] * f.n[2]) / 2, 0);
        assert.ok(Math.abs(flow - 2 * Math.abs(area(o)) * (p.eaves + 1.5)) < flow * 0.001, `${style} ${flow}`);
        const roof = faces.filter((f) => !f.wall && Math.abs(f.n[1]) > 0.3 * Math.hypot(...f.n));
        assert.ok(roof.length > 0 && roof.every((f) => (f.under ? f.n[1] < 0 : f.n[1] > 0)), style);
        // The roof covers all of the ground.
        assert.ok(roof.filter((f) => !f.under).reduce((s, f) => s + f.n[1] / 2, 0) > Math.abs(area(o)) * 0.99, style);
        assert.equal(low, -1.5);
        assert.ok(high < p.eaves + p.rise + 0.2);
      }
    }
  }
});

test('the boxes of the game keep their ridge and wall height', () => {
  const site = boxSite({ x: 40, z: -20, hx: 7, hz: 4, angle: 0.4, eaves: 6 }, { tags: {}, seed: 2, style: 'old-town' });
  const { p, high } = build(site);
  assert.equal(p.eaves, 6);
  // The ridge runs along the second side even though it is the shorter one.
  assert.ok(Math.abs(p.rise - 7) < 0.01);
  assert.ok(high > 12.9);
});

test('broken outlines are repaired or left out', () => {
  assert.equal(tidy([[0, 0], [5, 0], [5, 0], [10, 0], [10, 8], [0, 8]]).length, 4);
  assert.equal(plan({ outline: [[0, 0], [5, 0], [10, 0]], tags: {}, seed: 1 }, 'europe', sheet), null);
  assert.equal(inset(rect(4, 10), 2.5), null);
  assert.ok(Math.abs(area(inset(rect(4, 10), 1)!) - 16) < 1e-9);
});

test('the saved measurements of the pictures are up to date', () => {
  const saved = JSON.parse(readFileSync('src/client/templates/sheets.json', 'utf8')) as Record<string, Sheet>;
  const names = readdirSync('src/client/templates/svg').map((f) => f.replace('.svg', ''));
  assert.deepEqual(Object.keys(saved).sort(), names.sort());
  for (const n of names) assert.deepEqual(saved[n], sheet(n), `${n}: run node tools/sheets.mjs`);
});

test('Sacred Heart uses only its own pictures, has windows on every side, and stops shells at its walls', () => {
  const { pictures } = LANDMARKS.w105949830!.own!;
  const known = new Set([...pictures.walls, ...pictures.roofs]);
  const sides = new Set<string>();
  let panes = 0;
  const b = {
    begin: (_: unknown, __: string, facade: string) => assert.ok(pictures.facades.includes(facade)),
    laid: (p: readonly unknown[], what: string) => assert.ok(known.has(what) && p.length > 2, what),
    pane: (p: readonly (readonly number[])[], what: string) => {
      assert.ok(known.has(what));
      panes++;
      const [dx, dz] = [p[1]![0]! - p[0]![0]!, p[1]![2]! - p[0]![2]!];
      sides.add(Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'south' : 'north') : dz > 0 ? 'west' : 'east');
    },
  };
  sacredHeart(b as unknown as ShellBuilder, (p) => p);
  assert.ok(panes > 60, String(panes));
  assert.equal(sides.size, 4);
  const map = MAPS[MapId.Tampa]!;
  assert.ok(isPlace(map));
  const land = map.land();
  const mark = land.data.marks!.find((m) => m.key === 'sacred-heart')!;
  const [x, z, yaw] = [mark.at[0]! / 10, mark.at[1]! / 10, mark.yaw / 1024];
  const world = new World(1, map);
  // From the front, at the height of the rose window. The glass is about a metre behind the gable.
  const [u, y] = [-10, land.heightAt(x, z) + 14.7];
  const hit = world.raycast(x + u * Math.cos(yaw), y, z - u * Math.sin(yaw), Math.cos(yaw), 0, -Math.sin(yaw), 40);
  assert.ok(hit && Math.abs(hit.t - 10) < 1.2, String(hit?.t));
});
