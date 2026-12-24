// Makes a tested map around a spot. When a spot does not work, places close by are tried.

import { performance } from 'node:perf_hooks';
import { alongStreets, cut, placeAt, widen } from '../mapdata/area.ts';
import { check } from '../mapdata/check.ts';
import type { Library } from '../landmarks/library.ts';
import { MARGIN, makePlace, type Request } from '../mapdata/make.ts';
import { loadArea, manifest } from '../mapdata/store.ts';
import { MapId } from '../shared/config.ts';
import { type PlaceData, placePlan } from '../shared/place.ts';
import { HALF } from './size.ts';
import { crossing, type Named, neighborhood, townAt } from './spot.ts';
import { judge, type Trial, trial } from './trial.ts';

/** How far the middle may move, in metres. */
const SHIFT = 160;
const TRIES = [[0, 0], [0, -1], [1, 0], [0, 1], [-1, 0]] as const;

export interface Built {
  data: PlaceData;
  /** Degrees clockwise from north. */
  turn: number;
  from: 'saved' | 'live';
  trials: Trial[];
  /** Metres from the wanted middle. */
  moved: number;
  problems: string[];
}

/**
 * Without a name, the map gets that of the neighborhood or of the streets in the middle. Without a turn,
 * it lines up with the streets.
 */
export async function buildMap(want: Omit<Request, 'half'> & { half?: number; turn?: number }, dir: string, until: number, say: (step: string) => void, library?: Library): Promise<Built> {
  const { half = HALF } = want;
  say('data');
  const list = await manifest(dir);
  const [{ area, from, city }, near] = await Promise.all([loadArea({ lat: want.lat, lon: want.lon, half: Math.ceil((half + MARGIN) * widen(want.turn ?? 45)) + SHIFT }, { dir, manifest: list }), want.name ? null : neighborhood(want.lat, want.lon, dir, list)]);
  if (area.roads.length < 5) throw new Sparse('There are hardly any streets here.');
  const named: Named = want.name ? want : near ?? crossing(area, city ?? townAt(want.lat, want.lon));
  const turn = want.turn ?? alongStreets(area, half);
  const ask = { ...want, ...(!want.name && { ...named, story: `${named.place}. Five command tanks hold the streets. Hunt them down.` }) };
  const problems: string[] = [];
  let took = 0;
  for (const [i, [a, b]] of TRIES.entries()) {
    const start = performance.now();
    // Another try has to end in time.
    if (i && start + took > until) break;
    say(i ? 'again' : 'build');
    const { lat, lon } = placeAt(ask.lat, ask.lon, a * SHIFT, b * SHIFT);
    try {
      const { data } = await makePlace(cut(area, lat, lon, half + MARGIN, turn), { ...ask, lat, lon, half, ...(library && { landmarks: await library.inside(lat, lon, half, turn) }) });
      let bad = [...check(data), ...afloat(data)];
      const trials: Trial[] = [];
      if (!bad.length) {
        say('trial');
        const plan = placePlan(MapId.Made, data);
        for (const seed of [5, 11]) trials.push(trial(plan, seed));
        bad = trials.flatMap(judge);
      }
      if (!bad.length) return { data, turn, from, trials, moved: Math.hypot(a, b) * SHIFT, problems };
      problems.push(...bad.slice(0, 3));
    } catch (e) {
      problems.push((e as Error).message);
    }
    took = performance.now() - start;
  }
  throw new Sparse(problems.join('; '));
}

/** Drivers do not mind a map that is mostly bridges, but it is either open water or a mistake in the data. */
function afloat(data: PlaceData): string[] {
  const count = (l: readonly { at: readonly number[] }[]): number => l.reduce((s, { at }) => s + at.filter((_, i) => !(i % 2) && Math.max(Math.abs(at[i]!), Math.abs(at[i + 1]!)) < data.half * 10).length, 0);
  const share = count(data.bridges) / Math.max(1, count(data.streets));
  return share > 0.35 ? [`${Math.round(share * 100)} % of the streets are bridges`] : [];
}

/** The spot has too little to fight over, or cannot be crossed. */
export class Sparse extends Error {}
