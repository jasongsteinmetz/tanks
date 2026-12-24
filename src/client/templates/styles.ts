// Which template a real building gets, and how tall it is. Works on OpenStreetMap tags alone,
// so it runs in the browser, on the server and in tests.

import { hashInt } from '../../shared/math.ts';

export type Tags = Readonly<Record<string, string | undefined>>;
export type RoofShape = 'flat' | 'gable' | 'hip';
/** Broad building tradition of a place. */
export type Region = 'america' | 'europe' | 'mediterranean';

export interface Style {
  /** SVG sheets for the walls, the roof, and the wall under a gable. */
  facade: string;
  roof: string;
  gable: string;
  shape: RoofShape;
  /** Rise of a sloping roof for each metre across. */
  pitch: number;
  /** Fewest and most storeys when the map does not say. */
  storeys: readonly [number, number];
  /** Colours for the parts marked `paint`. */
  paints: readonly string[];
}

const style = (facade: string, roof: string, shape: RoofShape, pitch: number, storeys: readonly [number, number], paints: readonly string[] = [], gable = 'gable-plaster'): Style => ({ facade, roof, gable, shape, pitch, storeys, paints });

const PLASTER = ['#d9c79f', '#d8b48c', '#c9cdb4', '#e0d8c4', '#cfa58a', '#c3ccd0', '#d9bf7d'];
const BRICKS = ['#83493a', '#8f5a42', '#74433a', '#9a6a4c'];

export const STYLES = {
  'glass-tower': style('glass-tower', 'roof-gravel', 'flat', 0, [14, 34]),
  'concrete-office': style('concrete-office', 'roof-gravel', 'flat', 0, [4, 10]),
  'stone-office': style('stone-office', 'roof-gravel', 'flat', 0, [6, 14]),
  'brick-apartment': style('brick-apartment', 'roof-gravel', 'flat', 0, [3, 6], BRICKS, 'gable-brick'),
  'brick-warehouse': style('brick-warehouse', 'roof-gravel', 'flat', 0, [2, 5], ['#75422f', '#83503c', '#6a4038'], 'gable-brick'),
  brownstone: style('brownstone', 'roof-gravel', 'flat', 0, [3, 4], ['#7d5a46', '#8a6a55', '#6f4d3f', '#94785f'], 'gable-brick'),
  'main-street': style('main-street', 'roof-gravel', 'flat', 0, [2, 3], ['#a0734c', '#8a5040', '#b39272', '#7c4a3a'], 'gable-brick'),
  'modern-apartment': style('modern-apartment', 'roof-membrane', 'flat', 0, [4, 7], ['#c9c6be', '#b9b2a4', '#d8d6d0', '#a8b0b3']),
  'panel-block': style('panel-block', 'roof-gravel', 'flat', 0, [5, 10], ['#aeaba1', '#bcae94', '#a3adb0', '#b8a89c']),
  mediterranean: style('mediterranean', 'roof-clay', 'hip', 0.36, [2, 3], ['#d8bd92', '#d9a57c', '#e2d3b4', '#cf9a7a', '#dcc27c']),
  'half-timbered': style('half-timbered', 'roof-clay', 'gable', 1.15, [2, 3], ['#ddd0b4', '#d8bd8c', '#e3dccb', '#cda98a', '#c9cdb4'], 'gable-timber'),
  'old-town': style('old-town', 'roof-clay', 'gable', 1, [2, 4], PLASTER),
  'clapboard-house': style('clapboard-house', 'roof-shingle', 'gable', 0.62, [1, 2], ['#cfd0c8', '#a9b8bf', '#c9bd9c', '#9fae97', '#e2e0d8', '#8e9aa3'], 'gable-clapboard'),
  'metal-shed': style('metal-shed', 'roof-metal', 'gable', 0.2, [1, 1], ['#8f9a9c', '#a8a594', '#7c8f9a', '#8a9682'], 'gable-metal'),
  'big-store': style('big-store', 'roof-membrane', 'flat', 0, [1, 1], ['#c0b6a3', '#b3aca0', '#c9bda0']),
  boulevard: style('boulevard', 'roof-slate', 'hip', 0.9, [4, 6]),
} as const satisfies Record<string, Style>;

export type StyleName = keyof typeof STYLES;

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

const HOMES = /^(house|detached|bungalow|cabin|farm|villa|semidetached_house)$/;
const ROWS = /^(terrace|residential)$/;
const SHEDS = /^(industrial|hangar|barn|shed|garage|garages|farm_auxiliary|storage_tank|carport|service)$/;
const STORES = /^(supermarket|kiosk)$/;
const PUBLIC = /^(school|university|college|hospital|public|government|civic|train_station|parking)$/;

/** Picks a template. The same building always gets the same one. `area` is the ground it covers in square metres. */
export function pickStyle(tags: Tags, area: number, region: Region, seed: number): StyleName {
  const kind = tags.building ?? 'yes';
  const material = tags['building:material'] ?? tags['building:facade:material'] ?? '';
  const { height, storeys } = known(tags);
  const levels = storeys ?? (height ? height / 3.4 : 0);
  const one = <T>(list: readonly T[]): T => list[hashInt(seed, 31) % list.length]!;

  if (material === 'timber_framing') return 'half-timbered';
  if (material === 'glass' && levels !== 1) return levels && levels < 8 ? 'modern-apartment' : 'glass-tower';
  if (levels >= 16) return kind === 'apartments' && region !== 'america' ? 'panel-block' : one(['glass-tower', 'glass-tower', 'stone-office']);
  if (SHEDS.test(kind) || material === 'metal') return 'metal-shed';
  if (kind === 'warehouse') return material === 'brick' || area < 1800 ? 'brick-warehouse' : 'metal-shed';
  if (STORES.test(kind) || (kind === 'retail' && area > 900 && levels < 3)) return 'big-store';
  if (HOMES.test(kind)) return region === 'america' ? 'clapboard-house' : region === 'mediterranean' ? 'mediterranean' : one(['old-town', 'old-town', 'half-timbered']);
  if (PUBLIC.test(kind)) return levels > 4 || region === 'america' ? 'concrete-office' : 'old-town';
  if (kind === 'apartments') return levels > 7 ? (region === 'america' ? 'modern-apartment' : 'panel-block') : one(region === 'america' ? ['brick-apartment', 'modern-apartment'] : region === 'europe' ? ['boulevard', 'modern-apartment', 'old-town'] : ['modern-apartment', 'mediterranean']);
  if (kind === 'office' || (kind === 'commercial' && (levels > 3 || area > 700))) return levels > 9 ? one(['glass-tower', 'stone-office']) : one(['concrete-office', 'stone-office']);
  if (kind === 'retail' || kind === 'commercial' || tags.shop) return region === 'america' ? 'main-street' : region === 'mediterranean' ? 'mediterranean' : one(['boulevard', 'old-town']);
  if (material === 'brick') return area > 900 ? 'brick-warehouse' : 'brick-apartment';
  if (kind === 'hotel') return one(['modern-apartment', 'stone-office']);

  // Most buildings only say "yes", so size decides.
  if (levels > 6) return region === 'america' ? one(['stone-office', 'concrete-office', 'brick-apartment']) : one(['panel-block', 'boulevard', 'concrete-office']);
  if (area < 60) return region === 'america' ? 'clapboard-house' : region === 'mediterranean' ? 'mediterranean' : 'old-town';
  if (region === 'mediterranean') return area > 1500 ? 'concrete-office' : 'mediterranean';
  if (region === 'europe') return area > 1500 ? one(['concrete-office', 'brick-warehouse']) : ROWS.test(kind) || area < 260 ? one(['old-town', 'half-timbered']) : one(['old-town', 'boulevard']);
  if (area > 2500) return one(['big-store', 'metal-shed', 'concrete-office']);
  if (area > 500) return one(['brick-apartment', 'brick-warehouse', 'concrete-office', 'main-street']);
  return ROWS.test(kind) ? 'brownstone' : area > 220 ? 'main-street' : 'clapboard-house';
}

const SHAPES: Record<string, RoofShape> = { flat: 'flat', gabled: 'gable', saltbox: 'gable', gambrel: 'gable', 'half-hipped': 'gable', hipped: 'hip', pyramidal: 'hip', mansard: 'hip' };

/** The roof the map asks for, or the usual one of the style. */
export function roofShape(tags: Tags, s: Style): RoofShape {
  return SHAPES[tags['roof:shape'] ?? ''] ?? s.shape;
}

/** Colour for the painted parts: the one on the map if it is a plain hex colour, or one from the style. */
export function paint(tags: Tags, s: Style, seed: number): string | null {
  const own = tags['building:colour'];
  if (own && /^#[0-9a-f]{6}$/i.test(own)) return own;
  return s.paints.length ? s.paints[hashInt(seed, 32) % s.paints.length]! : null;
}
