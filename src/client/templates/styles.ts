// Which template a real building gets, and how tall it is. Works on OpenStreetMap tags alone,
// so it runs in the browser, on the server and in tests.

import { hashInt } from '../../shared/math.ts';

export type Tags = Readonly<Record<string, string | undefined>>;
export type RoofShape = 'flat' | 'gable' | 'hip';
/**
 * Building tradition of a place. The first five are parts of the United States, and `america` is any of
 * them. `tropics` stands for Latin America, southern Africa and southern Asia, `arid` for the Sahara and
 * the Middle East, and `asia` for the east of that continent.
 */
export type Region = 'northeast' | 'midwest' | 'south' | 'southwest' | 'west' | 'america' | 'europe' | 'mediterranean' | 'britain' | 'tropics' | 'arid' | 'asia';

/** The border between Mexico and the United States, from west to east. */
const BORDER = [[-117.1, 32.53], [-114.8, 32.5], [-111, 31.33], [-106.5, 31.76], [-104.5, 29.6], [-101.4, 29.77], [-99.5, 27.5], [-97.1, 25.85], [-80, 24.3], [-65, 18.6], [-30, 18.6]] as const;

function latin(lat: number, lon: number): boolean {
  const i = BORDER.findIndex(([x]) => x > lon);
  if (i < 1) return false;
  const [[ax, ay], [bx, by]] = [BORDER[i - 1]!, BORDER[i]!];
  return lat < ay + ((by - ay) * (lon - ax)) / (bx - ax);
}

/** Region of a place on the map. Only rough, because styles do not stop at state lines. */
export function regionAt(lat: number, lon: number): Region {
  if (lon < -30) {
    if (latin(lat, lon)) return 'tropics';
    if (lon < -130 || lon < -114.6 || (lat > 41 && lon < -111)) return 'west';
    if (lon < -103 && lat < 38) return 'southwest';
    if (lon < -102) return 'west';
    if (lat < 37 || (lat < 39.5 && lon > -82)) return 'south';
    return lon > -80.5 ? 'northeast' : 'midwest';
  }
  // Australia and New Zealand build much like California.
  if (lat < -10 && lon > 112) return 'west';
  if (lat > 50 && lat < 61 && lon < 1.8 && !(lat < 51.05 && lon > 1.4)) return 'britain';
  if (lat < 12 && lon < 60) return 'tropics';
  const island = (lon > 23 && lon < 27 && lat > 34.7) || (lon > 32 && lon < 34.7 && lat > 34.5);
  if (lon < 68 && !island && lat < (lon > -1 && lon < 11.3 ? 37.4 : lon > 38 ? 38 : 35.95)) return 'arid';
  if (lon > 68 && (lat < 20 || (lat < 35 && lon < 97))) return 'tropics';
  if (lon > 73 && lat < 50) return 'asia';
  return lat < 44 && lon > -10 && lon < 42 ? 'mediterranean' : 'europe';
}

/** What a building is for. Styles with the same use can stand in for each other. */
export type Use = 'home' | 'flats' | 'shop' | 'office' | 'works' | 'civic';

type Weights = readonly (readonly [name: string, weight: number])[];

export interface Style {
  /** SVG sheet for the walls. */
  facade: string;
  use: Use;
  /** Coverings that suit the style, and the wall under a gable. */
  roofs: readonly string[];
  gable: string;
  shape: RoofShape;
  /** Rise of a sloping roof for each metre across. */
  pitch: number;
  /** Fewest and most storeys when the map does not say. */
  storeys: readonly [number, number];
  /** Wall materials. `siding` follows what houses in the region are clad with. Empty if the picture holds everything. */
  walls: 'siding' | readonly string[];
  /** Colours for the parts marked `paint`, when there is no wall material. */
  paints: readonly string[];
}

const PLASTER = ['#d9c79f', '#d8b48c', '#c9cdb4', '#e0d8c4', '#cfa58a', '#c3ccd0', '#d9bf7d'];
const SHINGLES = ['roof-shingle', 'roof-shingle', 'roof-shingle-brown', 'roof-shingle-green'];
const FLAT = ['roof-gravel', 'roof-membrane', 'roof-tar'];
const WHITE = ['roof-white', 'roof-membrane', 'roof-white'];
const BRICKS = ['brick-red', 'brick-old', 'brick-brown', 'brick-buff'];
const STUCCO = ['stucco-sand', 'stucco-lace'];

const home = (facade: string, shape: RoofShape, pitch: number, storeys: Style['storeys'], walls: Style['walls'], gable = 'gable-clapboard', roofs: readonly string[] = SHINGLES): Style => ({ facade, use: 'home', roofs, gable, shape, pitch, storeys, walls, paints: [] });
const block = (use: Use, facade: string, storeys: Style['storeys'], walls: Style['walls'], roofs: readonly string[] = FLAT, paints: readonly string[] = []): Style => ({ facade, use, roofs, gable: 'gable-brick', shape: 'flat', pitch: 0, storeys, walls, paints });

export const STYLES = {
  // American houses
  ranch: home('ranch', 'gable', 0.38, [1, 1], 'siding'),
  colonial: home('colonial', 'gable', 0.62, [2, 2], ['brick-old', 'brick-red', 'wood-clapboard', 'vinyl-lap', 'fieldstone'], 'gable-pediment', ['roof-shingle', 'roof-slate']),
  'cape-cod': home('cape-cod', 'gable', 0.95, [1, 2], ['cedar-shingle', 'cedar-shingle', 'wood-clapboard', 'vinyl-lap'], 'gable-clapboard', ['roof-shingle', 'roof-shake']),
  craftsman: home('craftsman', 'gable', 0.5, [1, 2], ['wood-clapboard', 'cement-lap', 'cedar-shingle'], 'gable-craftsman'),
  victorian: home('victorian', 'gable', 1, [2, 3], ['wood-clapboard', 'wood-clapboard', 'vinyl-dutch'], 'gable-shingled', ['roof-slate', 'roof-shingle', 'roof-shingle-green']),
  tudor: home('tudor', 'gable', 1.15, [2, 2], ['brick-brown', 'brick-red', 'fieldstone', 'limestone'], 'gable-tudor', ['roof-slate', 'roof-shingle-brown']),
  'spanish-revival': home('spanish-revival', 'hip', 0.34, [1, 2], ['stucco-lace', 'stucco-sand'], 'gable-vent', ['roof-barrel', 'roof-barrel', 'roof-clay']),
  pueblo: { ...home('pueblo', 'flat', 0, [1, 2], ['adobe'], 'gable-vent', ['roof-gravel']) },
  'midcentury-modern': home('midcentury-modern', 'gable', 0.16, [1, 1], ['brick-stack', 'brick-roman', 'wood-cedar', 'block-painted'], 'gable-vent', ['roof-gravel', 'roof-white']),
  foursquare: home('foursquare', 'hip', 0.6, [2, 2], ['vinyl-lap', 'wood-clapboard', 'brick-brown', 'cedar-shingle']),
  prairie: home('prairie', 'hip', 0.3, [2, 2], ['brick-roman', 'brick-buff', 'stucco-sand'], 'gable-vent', ['roof-shingle-brown', 'roof-concrete-tile']),
  shotgun: home('shotgun', 'gable', 0.65, [1, 1], ['wood-clapboard', 'vinyl-dutch', 'cement-lap'], 'gable-clapboard', ['roof-shingle', 'roof-rusty', 'roof-metal']),
  'modern-farmhouse': home('modern-farmhouse', 'gable', 0.95, [2, 2], ['cement-batten', 'cement-batten', 'cement-lap', 'brick-white'], 'gable-farmhouse', ['roof-metal', 'roof-shingle']),
  'new-traditional': home('new-traditional', 'hip', 0.8, [2, 2], 'siding', 'gable-vent', ['roof-shingle', 'roof-shingle-brown', 'roof-concrete-tile']),
  'greek-revival': home('greek-revival', 'gable', 0.42, [2, 2], ['wood-clapboard', 'wood-clapboard', 'brick-white'], 'gable-pediment', ['roof-metal', 'roof-shingle', 'roof-slate']),
  'log-cabin': home('log-cabin', 'gable', 0.7, [1, 1], ['logs'], 'gable-logs', ['roof-metal-red', 'roof-shake', 'roof-shingle-green']),
  'mobile-home': home('mobile-home', 'gable', 0.22, [1, 1], ['metal-ribbed', 'vinyl-lap'], 'gable-clapboard', ['roof-metal', 'roof-shingle']),
  'clapboard-house': home('clapboard-house', 'gable', 0.62, [1, 2], 'siding'),
  townhouse: { ...home('townhouse', 'flat', 0, [3, 4], ['brick-charcoal', 'cement-lap', 'metal-composite', 'brick-white'], 'gable-vent', WHITE) },
  brownstone: { ...home('brownstone', 'flat', 0, [3, 4], ['sandstone', 'sandstone', 'brick-red', 'limestone'], 'gable-brick', FLAT) },
  // Flats
  'triple-decker': block('flats', 'triple-decker', [3, 3], ['vinyl-dutch', 'vinyl-lap', 'wood-clapboard', 'cedar-shingle'], ['roof-tar', 'roof-membrane']),
  'brick-apartment': block('flats', 'brick-apartment', [3, 6], [...BRICKS, 'brick-white']),
  'five-over-one': block('flats', 'five-over-one', [5, 6], ['cement-lap', 'cement-batten', 'brick-charcoal', 'stucco-sand'], WHITE),
  'modern-apartment': block('flats', 'modern-apartment', [4, 7], ['stucco-sand', 'metal-composite', 'brick-white', 'concrete-precast'], WHITE),
  'panel-block': block('flats', 'panel-block', [5, 10], [], FLAT, ['#aeaba1', '#bcae94', '#a3adb0', '#b8a89c']),
  // Shops and places to eat and sleep
  'main-street': block('shop', 'main-street', [2, 3], [...BRICKS, 'brick-white']),
  'one-part-shop': block('shop', 'one-part-shop', [1, 1], [...BRICKS, 'glass-tile']),
  'cast-iron': block('shop', 'cast-iron', [4, 6], [], FLAT, ['#d8d2c2', '#b9c2bd', '#c9b79a', '#8f9da3']),
  'midcentury-shop': block('shop', 'midcentury-shop', [1, 2], ['glass-tile', 'enamel', 'mosaic', 'marble']),
  'strip-mall': block('shop', 'strip-mall', [1, 1], ['stucco-sand', 'eifs', 'brick-buff', 'block-split'], WHITE),
  'big-store': block('shop', 'big-store', [1, 1], ['block-split', 'eifs', 'block-painted', 'brick-red'], WHITE),
  'gas-station': block('shop', 'gas-station', [1, 1], ['enamel', 'block-painted', 'brick-buff', 'metal-composite'], WHITE),
  'fast-food': block('shop', 'fast-food', [1, 1], ['eifs', 'brick-red', 'stucco-sand'], WHITE),
  motel: block('shop', 'motel', [2, 2], ['block-painted', 'stucco-sand', 'brick-buff']),
  // Offices and hotels
  'glass-tower': block('office', 'glass-tower', [14, 34], []),
  'curtain-wall': block('office', 'curtain-wall', [8, 24], []),
  'concrete-office': block('office', 'concrete-office', [4, 10], []),
  'stone-office': block('office', 'stone-office', [6, 14], ['limestone', 'terracotta', 'brick-buff', 'granite']),
  'chicago-school': block('office', 'chicago-school', [6, 14], ['terracotta', 'brick-buff', 'brick-red', 'limestone']),
  'art-deco': block('office', 'art-deco', [8, 20], ['limestone', 'terracotta', 'brick-buff']),
  'postmodern-office': block('office', 'postmodern-office', [8, 22], ['granite', 'sandstone', 'concrete-precast', 'marble']),
  brutalist: block('office', 'brutalist', [4, 12], ['concrete-board', 'concrete-precast']),
  'hotel-tower': block('office', 'hotel-tower', [6, 14], ['eifs', 'stucco-sand', 'concrete-precast'], WHITE),
  'moorish-hotel': block('office', 'moorish-hotel', [3, 5], ['brick-red', 'brick-old']),
  // Work and storage
  'brick-warehouse': block('works', 'brick-warehouse', [2, 5], ['brick-old', 'brick-red', 'brick-brown']),
  'tilt-up': block('works', 'tilt-up', [1, 1], ['concrete-tilt', 'concrete-tilt', 'metal-ribbed'], WHITE),
  'metal-shed': { ...block('works', 'metal-shed', [1, 1], ['metal-corrugated', 'metal-ribbed', 'metal-seam', 'metal-corten'], ['roof-metal', 'roof-rusty', 'roof-metal-red']), shape: 'gable', pitch: 0.2, gable: 'gable-metal' },
  'self-storage': block('works', 'self-storage', [1, 2], ['block-split', 'metal-ribbed', 'block-plain'], ['roof-metal', 'roof-white']),
  'parking-garage': block('works', 'parking-garage', [3, 6], ['concrete-precast', 'brick-red', 'concrete-board'], ['roof-membrane']),
  barn: { ...block('works', 'barn', [1, 2], ['wood-grey', 'cement-batten', 'metal-corrugated'], ['roof-rusty', 'roof-metal', 'roof-metal-red']), shape: 'gable', pitch: 0.85, gable: 'gable-barn' },
  // Public buildings
  'classical-bank': block('civic', 'classical-bank', [2, 2], ['limestone', 'marble', 'granite'], ['roof-copper', 'roof-gravel']),
  school: block('civic', 'school', [2, 3], ['brick-red', 'brick-buff', 'brick-brown']),
  'gothic-church': { ...block('civic', 'gothic-church', [1, 2], ['fieldstone', 'limestone', 'brick-red', 'ledgestone'], ['roof-slate', 'roof-copper', 'roof-shingle']), shape: 'gable', pitch: 1.2, gable: 'gable-church' },
  // Europe
  mediterranean: { ...home('mediterranean', 'hip', 0.36, [2, 3], STUCCO, 'gable-plaster', ['roof-clay', 'roof-barrel']) },
  'half-timbered': { ...home('half-timbered', 'gable', 1.15, [2, 3], [], 'gable-timber', ['roof-clay']), paints: ['#ddd0b4', '#d8bd8c', '#e3dccb', '#cda98a', '#c9cdb4'] },
  'old-town': { ...home('old-town', 'gable', 1, [2, 4], [], 'gable-plaster', ['roof-clay']), paints: PLASTER },
  boulevard: { ...block('flats', 'boulevard', [4, 6], ['limestone'], ['roof-slate']), shape: 'hip', pitch: 0.9, gable: 'gable-plaster' },
} as const satisfies Record<string, Style>;

export type StyleName = keyof typeof STYLES;

/** Kinds of siding, with the pictures for each. */
const SIDING = {
  vinyl: ['wall-vinyl-lap', 'wall-vinyl-dutch'],
  brick: ['wall-brick-red', 'wall-brick-old', 'wall-brick-brown', 'wall-brick-buff', 'wall-brick-white'],
  stucco: ['wall-stucco-sand', 'wall-stucco-lace'],
  cement: ['wall-cement-lap', 'wall-cement-lap', 'wall-cement-batten'],
  wood: ['wall-wood-clapboard', 'wall-cedar-shingle', 'wall-wood-cedar'],
} as const;

/**
 * Main wall material of houses, in percent. The leading figures follow the Census Bureau's Survey
 * of Construction for houses begun in 2025; it does not publish the small ones, which are guesses.
 */
const CLAD: Record<string, Weights> = {
  northeast: [['vinyl', 72], ['wood', 12], ['cement', 8], ['brick', 6], ['stucco', 2]],
  midwest: [['vinyl', 60], ['wood', 15], ['brick', 12], ['cement', 10], ['stucco', 3]],
  south: [['brick', 36], ['stucco', 22], ['cement', 22], ['vinyl', 17], ['wood', 3]],
  southwest: [['stucco', 62], ['cement', 22], ['brick', 10], ['wood', 4], ['vinyl', 2]],
  west: [['stucco', 55], ['cement', 30], ['wood', 11], ['vinyl', 3], ['brick', 1]],
  america: [['vinyl', 28], ['stucco', 25], ['cement', 23], ['brick', 18], ['wood', 6]],
  // Abroad these are guesses.
  britain: [['brick', 78], ['stucco', 20], ['wood', 2]],
  tropics: [['stucco', 92], ['brick', 8]],
  arid: [['stucco', 100]],
  asia: [['stucco', 70], ['cement', 30]],
};

/** Houses by region. No survey counts styles, so these are judgements from field guides. */
const HOUSES: Record<string, readonly (readonly [StyleName, number])[]> = {
  northeast: [['colonial', 24], ['cape-cod', 18], ['victorian', 14], ['clapboard-house', 12], ['ranch', 8], ['greek-revival', 6], ['tudor', 6], ['foursquare', 6], ['new-traditional', 6]],
  midwest: [['ranch', 22], ['foursquare', 16], ['craftsman', 13], ['clapboard-house', 13], ['victorian', 8], ['prairie', 8], ['tudor', 7], ['cape-cod', 6], ['new-traditional', 7]],
  south: [['ranch', 28], ['new-traditional', 18], ['craftsman', 14], ['shotgun', 9], ['modern-farmhouse', 9], ['colonial', 9], ['greek-revival', 7], ['tudor', 3], ['spanish-revival', 3]],
  southwest: [['ranch', 26], ['spanish-revival', 24], ['pueblo', 20], ['new-traditional', 18], ['midcentury-modern', 12]],
  west: [['ranch', 26], ['craftsman', 20], ['spanish-revival', 18], ['midcentury-modern', 12], ['new-traditional', 12], ['victorian', 6], ['modern-farmhouse', 6]],
  america: [['ranch', 24], ['colonial', 14], ['craftsman', 13], ['new-traditional', 13], ['clapboard-house', 9], ['cape-cod', 6], ['victorian', 6], ['tudor', 4], ['foursquare', 4], ['modern-farmhouse', 4], ['spanish-revival', 3]],
};

function weighed<T extends string>(list: readonly (readonly [T, number])[], ...seed: [number, number]): T {
  let at = ((hashInt(...seed) & 0xffff) / 0x10000) * list.reduce((s, e) => s + e[1], 0);
  for (const [name, weight] of list) if ((at -= weight) < 0) return name;
  return list[0]![0];
}

const pick = <T>(list: readonly T[], ...seed: [number, number]): T => list[(hashInt(...seed) >>> 3) % list.length]!;

/** Every picture of a wall material. */
export const MATERIALS: readonly string[] = [...new Set([
  ...Object.values(SIDING).flat(),
  ...Object.values(STYLES).flatMap((s: Style) => (s.walls === 'siding' ? [] : s.walls.map((w) => `wall-${w}`))),
  'wall-ledgestone', 'wall-glass-block', 'wall-metal-composite',
])];

/** Pictures for the values of `building:material`. */
const TAGGED: Record<string, readonly string[]> = {
  brick: BRICKS, bricks: BRICKS, wood: ['wood-clapboard', 'wood-cedar', 'cedar-shingle'], vinyl: ['vinyl-lap', 'vinyl-dutch'], vinyl_siding: ['vinyl-lap', 'vinyl-dutch'], siding: ['vinyl-lap', 'cement-lap'],
  plaster: STUCCO, stucco: STUCCO, pebbledash: ['stucco-lace'], concrete: ['concrete-precast', 'concrete-board'], cement_block: ['block-plain', 'block-painted', 'block-split'], masonry: ['block-painted', 'brick-red'],
  metal: ['metal-ribbed', 'metal-corrugated'], steel: ['metal-corrugated', 'metal-ribbed'], tin: ['metal-corrugated'], metal_plates: ['metal-composite'], stone: ['limestone', 'fieldstone', 'ledgestone'], limestone: ['limestone'], sandstone: ['sandstone'], marble: ['marble'], granite: ['granite'],
  adobe: ['adobe'], mud: ['adobe'], rammed_earth: ['adobe'], clay: ['adobe'], loam: ['adobe'], tiles: ['terracotta', 'mosaic'], terracotta: ['terracotta'], log: ['logs'], logs: ['logs'], corten: ['metal-corten'],
};

/** Picture of the wall material: the one on the map, or a usual one for the style and region. */
export function pickWall(tags: Tags, s: Style, region: Region, seed: number): string | null {
  if (s.walls !== 'siding' && !s.walls.length) return null;
  const tagged = TAGGED[tags['building:material'] ?? tags['building:facade:material'] ?? ''];
  if (tagged) {
    const both = s.walls === 'siding' ? [] : tagged.filter((m) => s.walls.includes(m));
    return `wall-${pick(both.length ? both : tagged, seed, 37)}`;
  }
  if (s.walls !== 'siding') return `wall-${pick(s.walls, seed, 37)}`;
  return pick(SIDING[weighed(CLAD[region] ?? CLAD.america!, seed, 38) as keyof typeof SIDING], seed, 37);
}

const COVERS: Record<string, string> = { roof_tiles: 'roof-clay', slate: 'roof-slate', metal: 'roof-metal', tar_paper: 'roof-tar', gravel: 'roof-gravel', concrete: 'roof-membrane', copper: 'roof-copper', wood: 'roof-shake', asphalt_shingle: 'roof-shingle', asphalt: 'roof-shingle', tin: 'roof-rusty' };

export function pickRoof(tags: Tags, s: Style, region: Region, seed: number): string {
  const tagged = COVERS[tags['roof:material'] ?? ''];
  if (tagged) return tagged;
  // Tiles cover most new houses in the dry states.
  if (s.walls === 'siding' && region === 'southwest' && hashInt(seed, 39) & 1) return 'roof-concrete-tile';
  return pick(s.roofs, seed, 40);
}

/** The gable of the style, or a plain one when its own would not go with the wall. */
export function pickGable(s: Style, wall: string | null): string {
  if (s.gable !== 'gable-clapboard' || !wall) return s.gable;
  return wall.includes('brick') ? 'gable-brick' : wall.includes('stucco') ? 'gable-vent' : s.gable;
}

/** Metres in a tag such as "12", "12.5 m" or "40'". */
export function metres(text: string | undefined): number | undefined {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(m|ft|')?/.exec(text ?? '');
  if (!m) return undefined;
  const v = Number(m[1]) * (m[2] === 'ft' || m[2] === "'" ? 0.3048 : 1);
  return v > 0 ? v : undefined;
}

export interface Known {
  height?: number;
  storeys?: number;
}

/** What the map says about the size. Both are missing for most buildings. */
export function known(tags: Tags): Known {
  const storeys = Math.round(Number.parseFloat(tags['building:levels'] ?? ''));
  return { height: metres(tags.height), storeys: storeys > 0 ? Math.min(storeys, 120) : undefined };
}

const HOMES = /^(house|detached|bungalow|farm|villa|semidetached_house|semi)$/;
const ROWS = /^(terrace|residential)$/;
const SHEDS = /^(industrial|hangar|shed|garage|garages|storage_tank|carport|service|manufacture)$/;
const FARMS = /^(barn|farm_auxiliary|stable|cowshed|sty)$/;
const PRAYER = /^(church|chapel|cathedral|temple|synagogue|religious)$/;
const PUBLIC = /^(university|college|hospital|public|government|civic|train_station|library|courthouse|townhall)$/;

/** Values of `building:architecture` that have a style of their own. */
const NAMED: Record<string, StyleName> = {
  art_deco: 'art-deco', brutalist: 'brutalist', brutalism: 'brutalist', modernist: 'curtain-wall', modern: 'curtain-wall', international_style: 'curtain-wall', postmodern: 'postmodern-office', victorian: 'victorian', queen_anne: 'victorian', tudor: 'tudor', tudor_revival: 'tudor', gothic_revival: 'gothic-church', neoclassical: 'classical-bank',
  neoclassicism: 'classical-bank', beaux_arts: 'classical-bank', chicago_school: 'chicago-school', craftsman: 'craftsman', bungalow: 'craftsman', prairie: 'prairie', colonial_revival: 'colonial', georgian: 'colonial', federal: 'colonial', greek_revival: 'greek-revival', spanish_colonial_revival: 'spanish-revival', mission_revival: 'spanish-revival',
  pueblo_revival: 'pueblo', ranch: 'ranch', cape_cod: 'cape-cod', 'mid-century_modern': 'midcentury-modern',
};

/** Picks a template. The same building always gets the same one. `area` is the ground it covers in square metres. */
export function pickStyle(tags: Tags, area: number, region: Region, seed: number): StyleName {
  const kind = tags.building ?? 'yes';
  const material = tags['building:material'] ?? tags['building:facade:material'] ?? '';
  const { height, storeys } = known(tags);
  const levels = storeys ?? (height ? height / 3.4 : 0);
  const one = (...list: StyleName[]): StyleName => pick(list, seed, 31);

  const named = NAMED[tags['building:architecture'] ?? ''];
  if (named && (STYLES[named].use !== 'home' || levels < 5)) return named;
  if (material === 'timber_framing') return region === 'europe' || region === 'mediterranean' ? 'half-timbered' : 'tudor';
  if (kind === 'static_caravan') return 'mobile-home';
  if (kind === 'cabin' || material === 'log' || material === 'logs') return 'log-cabin';
  if (kind === 'mosque') return 'moorish-hotel';
  if (/^(temple|shrine|pagoda)$/.test(kind) && (region === 'asia' || region === 'tropics')) return 'classical-bank';
  if (PRAYER.test(kind) || (kind === 'yes' && tags.amenity === 'place_of_worship')) return 'gothic-church';
  if (kind === 'parking' || (kind === 'yes' && tags.amenity === 'parking')) return 'parking-garage';
  if (FARMS.test(kind)) return 'barn';
  if (region === 'europe' || region === 'mediterranean') return abroad(tags, area, region, levels, kind, material, one);

  if (region in LOOKS) return elsewhere(tags, area, LOOKS[region as keyof typeof LOOKS], levels, kind, material, one);

  const year = Number.parseInt(tags.start_date ?? '', 10) || 0;
  const amenity = tags.amenity ?? '';
  const shop = tags.shop ?? '';
  if (material === 'glass' && levels !== 1) return levels && levels < 6 ? 'curtain-wall' : 'glass-tower';
  if (kind === 'hotel' || tags.tourism === 'hotel' || tags.tourism === 'motel') return tags.tourism === 'motel' || (levels > 0 && levels < 4) ? 'motel' : 'hotel-tower';
  if (kind === 'apartments' && levels < 16) return apartments(levels, year, region, one);
  if (levels > 7) return offices(levels, year, one);
  if (amenity === 'fuel') return 'gas-station';
  if (amenity === 'fast_food') return 'fast-food';
  if (amenity === 'bank' && year < 1950) return 'classical-bank';
  if (kind === 'school' || kind === 'kindergarten' || amenity === 'school') return 'school';
  if (PUBLIC.test(kind) || amenity === 'townhall' || amenity === 'courthouse') return levels > 4 ? one('brutalist', 'concrete-office') : one('classical-bank', 'school', 'brutalist');
  if (shop === 'storage_rental' || tags.landuse === 'garages') return 'self-storage';
  if (SHEDS.test(kind)) return area > 3000 ? one('tilt-up', 'metal-shed') : 'metal-shed';
  if (kind === 'warehouse') return material === 'brick' || (year && year < 1950) || area < 1800 ? 'brick-warehouse' : one('tilt-up', 'tilt-up', 'metal-shed');
  if (kind === 'supermarket' || shop === 'supermarket' || shop === 'mall' || shop === 'department_store') return 'big-store';
  if (HOMES.test(kind)) return levels > 4 ? 'townhouse' : area < 75 && region === 'south' ? one('shotgun', 'ranch') : weighed(HOUSES[region]!, seed, 41);
  if (kind === 'terrace') return region === 'northeast' ? 'brownstone' : 'townhouse';
  if (kind === 'office') return offices(levels, year, one);
  if (kind === 'retail' || kind === 'commercial' || kind === 'kiosk' || shop) {
    if (levels > 3) return one('cast-iron', 'main-street', 'chicago-school');
    if (area > 2500) return one('big-store', 'strip-mall');
    if (area > 700) return one('strip-mall', 'strip-mall', 'midcentury-shop');
    return levels >= 2 ? one('main-street', 'main-street', 'midcentury-shop') : one('one-part-shop', 'one-part-shop', 'midcentury-shop', 'main-street');
  }

  // Most buildings only say "yes", so size decides.
  if (levels > 4) return offices(levels, year, one);
  if (area > 5000) return one('tilt-up', 'tilt-up', 'big-store');
  if (area > 2000) return one('big-store', 'strip-mall', 'tilt-up', 'metal-shed', 'parking-garage');
  if (area > 700) return one('strip-mall', 'five-over-one', 'concrete-office', 'brick-warehouse', 'main-street');
  if (area > 330) return one('main-street', 'one-part-shop', 'brick-apartment', 'midcentury-shop', 'metal-shed');
  if (levels >= 3) return region === 'northeast' ? one('triple-decker', 'brownstone') : 'townhouse';
  return area < 28 ? 'metal-shed' : weighed(HOUSES[region]!, seed, 41);
}

type One = (...list: StyleName[]) => StyleName;

function apartments(levels: number, year: number, region: Region, one: One): StyleName {
  if (levels > 7) return one('modern-apartment', 'brick-apartment', 'hotel-tower');
  if (levels === 3 && region === 'northeast' && !(year > 1950)) return 'triple-decker';
  if (year > 1995) return one('five-over-one', 'five-over-one', 'modern-apartment');
  return year && year < 1950 ? 'brick-apartment' : one('five-over-one', 'brick-apartment', 'modern-apartment');
}

/** Office blocks by age, or a mixture when the map does not tell. */
function offices(levels: number, year: number, one: One): StyleName {
  if (year) return year < 1920 ? one('chicago-school', 'stone-office') : year < 1945 ? one('art-deco', 'stone-office') : year < 1980 ? one('curtain-wall', 'curtain-wall', 'brutalist', 'concrete-office') : year < 1998 ? 'postmodern-office' : levels > 7 ? 'glass-tower' : 'curtain-wall';
  if (levels >= 16) return one('glass-tower', 'glass-tower', 'curtain-wall', 'postmodern-office', 'art-deco');
  if (levels > 7) return one('chicago-school', 'stone-office', 'art-deco', 'curtain-wall', 'postmodern-office', 'glass-tower');
  return one('concrete-office', 'brutalist', 'chicago-school', 'curtain-wall', 'stone-office');
}

function abroad(tags: Tags, area: number, region: Region, levels: number, kind: string, material: string, one: One): StyleName {
  const south = region === 'mediterranean';
  if (material === 'glass' && levels !== 1) return levels && levels < 8 ? 'modern-apartment' : 'glass-tower';
  if (levels >= 16) return kind === 'apartments' ? 'panel-block' : one('glass-tower', 'glass-tower', 'curtain-wall');
  if (SHEDS.test(kind) || material === 'metal') return 'metal-shed';
  if (kind === 'warehouse') return material === 'brick' || area < 1800 ? 'brick-warehouse' : 'metal-shed';
  if (kind === 'supermarket' || kind === 'kiosk' || (kind === 'retail' && area > 900 && levels < 3)) return 'big-store';
  if (HOMES.test(kind)) return south ? 'mediterranean' : one('old-town', 'old-town', 'half-timbered');
  if (PUBLIC.test(kind) || kind === 'school') return levels > 4 ? 'concrete-office' : south ? 'mediterranean' : 'old-town';
  if (kind === 'apartments') return levels > 7 ? 'panel-block' : south ? one('modern-apartment', 'mediterranean') : one('boulevard', 'modern-apartment', 'old-town');
  if (kind === 'office' || (kind === 'commercial' && (levels > 3 || area > 700))) return levels > 9 ? one('glass-tower', 'stone-office') : one('concrete-office', 'stone-office');
  if (kind === 'retail' || kind === 'commercial' || tags.shop) return south ? 'mediterranean' : one('boulevard', 'old-town');
  if (material === 'brick') return area > 900 ? 'brick-warehouse' : 'brick-apartment';
  if (kind === 'hotel') return one('modern-apartment', 'stone-office');
  if (levels > 6) return one('panel-block', 'boulevard', 'concrete-office');
  if (south) return area > 1500 ? 'concrete-office' : 'mediterranean';
  return area > 1500 ? one('concrete-office', 'brick-warehouse') : ROWS.test(kind) || area < 260 ? one('old-town', 'half-timbered') : one('old-town', 'boulevard');
}

interface Looks {
  home: readonly StyleName[];
  flats: readonly StyleName[];
  /** Flats of eight storeys and more. */
  blocks: readonly StyleName[];
  shop: readonly StyleName[];
  office: readonly StyleName[];
  tower: readonly StyleName[];
  civic: readonly StyleName[];
}

/** What is usual in other parts of the world, out of the styles there are. */
const LOOKS = {
  britain: {
    home: ['new-traditional', 'new-traditional', 'brownstone', 'colonial', 'tudor'], flats: ['brick-apartment', 'brownstone', 'modern-apartment'], blocks: ['panel-block', 'modern-apartment'],
    shop: ['main-street', 'cast-iron', 'main-street'], office: ['stone-office', 'chicago-school', 'concrete-office'], tower: ['glass-tower', 'curtain-wall', 'brutalist'], civic: ['classical-bank', 'school'],
  },
  tropics: {
    home: ['mediterranean', 'spanish-revival', 'pueblo', 'mediterranean'], flats: ['modern-apartment', 'modern-apartment', 'concrete-office'], blocks: ['modern-apartment', 'panel-block', 'hotel-tower'],
    shop: ['midcentury-shop', 'one-part-shop', 'mediterranean'], office: ['concrete-office', 'brutalist', 'curtain-wall'], tower: ['curtain-wall', 'glass-tower', 'brutalist'], civic: ['classical-bank', 'mediterranean'],
  },
  arid: {
    home: ['pueblo', 'pueblo', 'modern-apartment'], flats: ['modern-apartment', 'panel-block'], blocks: ['panel-block', 'hotel-tower', 'modern-apartment'],
    shop: ['midcentury-shop', 'modern-apartment'], office: ['concrete-office', 'stone-office'], tower: ['glass-tower', 'curtain-wall', 'postmodern-office'], civic: ['classical-bank', 'moorish-hotel'],
  },
  asia: {
    home: ['new-traditional', 'midcentury-modern', 'new-traditional'], flats: ['modern-apartment', 'concrete-office'], blocks: ['panel-block', 'modern-apartment', 'hotel-tower'],
    shop: ['midcentury-shop', 'modern-apartment', 'one-part-shop'], office: ['concrete-office', 'curtain-wall'], tower: ['glass-tower', 'curtain-wall', 'postmodern-office'], civic: ['concrete-office', 'school'],
  },
} as const satisfies Partial<Record<Region, Looks>>;

function elsewhere(tags: Tags, area: number, l: Looks, levels: number, kind: string, material: string, one: One): StyleName {
  if (material === 'glass' && levels !== 1) return levels && levels < 6 ? 'curtain-wall' : 'glass-tower';
  if (kind === 'apartments') return levels > 7 ? one(...l.blocks) : one(...l.flats);
  if (kind === 'hotel') return levels > 5 ? 'hotel-tower' : one(...l.office);
  if (levels > 7) return one(...l.tower);
  if (SHEDS.test(kind) || material === 'metal') return 'metal-shed';
  if (kind === 'warehouse') return material === 'brick' ? 'brick-warehouse' : one('tilt-up', 'metal-shed');
  if (kind === 'supermarket' || (kind === 'retail' && area > 1500 && levels < 3)) return 'big-store';
  if (HOMES.test(kind) || kind === 'terrace') return levels > 3 ? one(...l.flats) : one(...l.home);
  if (kind === 'school' || kind === 'kindergarten') return 'school';
  if (PUBLIC.test(kind)) return levels > 4 ? one(...l.office) : one(...l.civic);
  if (kind === 'office' || (kind === 'commercial' && (levels > 3 || area > 700))) return one(...l.office);
  if (kind === 'retail' || kind === 'commercial' || kind === 'kiosk' || tags.shop) return one(...l.shop);
  if (area > 1500) return one(...l.office);
  if (levels > 3 || area > 420) return one(...l.flats);
  return area > 170 ? one(...l.shop, ...l.home) : area < 20 ? 'metal-shed' : one(...l.home);
}

const SHAPES: Record<string, RoofShape> = { flat: 'flat', gabled: 'gable', saltbox: 'gable', gambrel: 'gable', 'half-hipped': 'gable', hipped: 'hip', pyramidal: 'hip', mansard: 'hip' };

/** The roof the map asks for, or the usual one of the style. */
export function roofShape(tags: Tags, s: Style): RoofShape {
  return SHAPES[tags['roof:shape'] ?? ''] ?? s.shape;
}

/** Colours by the start of the material's name. Bricks and stone come in their own colours. */
const COLOURS: readonly (readonly [RegExp, readonly string[]])[] = [
  [/vinyl|cement|wood-clapboard/, ['#e2e0d8', '#e2e0d8', '#cfd0c8', '#b3c0c6', '#c9bd9c', '#a3b09b', '#8e9aa3', '#6f7f8a', '#b7a48a', '#d9c98f', '#8f5148']],
  [/cedar-shingle/, ['#8d8578', '#8d8578', '#a08c72', '#75777a']],
  [/stucco|eifs/, ['#d9ccb4', '#d8bd92', '#e2d3b4', '#e6e0d2', '#cf9f7c', '#c7b299', '#d6c08c']],
  [/adobe/, ['#b98a62', '#c2966e', '#a87a56', '#c9a683']],
  [/block-painted|concrete-tilt/, ['#dcd8cb', '#c7c3b9', '#c4cdd1', '#d8c9a4', '#b9bfae']],
  [/metal-(corrugated|ribbed|composite)/, ['#9aa3a5', '#b9b4a5', '#7c8f9a', '#c9c7be', '#8a9682', '#8a4a3c']],
  [/enamel|mosaic/, ['#5f9a96', '#c9c6b8', '#b5533c', '#d2a23c', '#6e93ad']],
  [/glass-tile/, ['#23272b', '#23272b', '#2f4a45', '#4a2529']],
];

/** Colour for the painted parts: the one on the map if it is a plain hex colour, or a usual one. */
export function paint(tags: Tags, s: Style, wall: string | null, seed: number): string | null {
  const own = tags['building:colour'];
  if (own && /^#[0-9a-f]{6}$/i.test(own)) return own;
  const list = wall ? COLOURS.find(([name]) => name.test(wall))?.[1] : s.paints;
  return list?.length ? pick(list, seed, 32) : null;
}
