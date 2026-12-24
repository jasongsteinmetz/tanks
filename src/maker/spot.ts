// Names for a point that somebody picked on the map, so that no AI is needed for it.

import { type Area, projector } from '../mapdata/area.ts';
import { cityFor, loadSpots, type Manifest } from '../mapdata/store.ts';

export interface Named {
  /** Short, for the button. */
  name: string;
  place: string;
}

/** Metres from the point within which a neighborhood gives its name. Farther away, few people know the smaller ones. */
const NEAR = 350;
const SHORT = 24;

/** Rough borders of the United States: the lower 48, Alaska, Hawaii and Puerto Rico. */
export const inUS = (lat: number, lon: number): boolean =>
  (lat > 24 && lat < 49.5 && lon > -125 && lon < -66) || (lat > 51 && lat < 71.5 && lon > -180 && lon < -129) || (lat > 18.5 && lat < 22.5 && lon > -160.5 && lon < -154.5) || (lat > 17.6 && lat < 18.6 && lon > -67.5 && lon < -64.5);

const short = (name: string): string => (name.length <= SHORT ? name : `${name.slice(0, SHORT - 1).trimEnd()}…`);

/** The closest neighborhood, if the point is in one of the saved cities. */
export async function neighborhood(lat: number, lon: number, dir: string, list: Manifest | null): Promise<Named | null> {
  const city = cityFor(list, lat, lon, 0);
  if (!city || !list) return null;
  const key = `${city.name}, ${city.state}`;
  const spots = (await loadSpots(list, dir).catch(() => null))?.[key] ?? [];
  const from = projector(lat, lon);
  const [best] = spots.filter((s) => s.kind === 'neighborhood').map((s) => ({ s, d: Math.hypot(...from([s.lon, s.lat])) })).filter((s) => s.d < NEAR).sort((a, b) => a.d - b.d);
  return best ? { name: short(best.s.name), place: `${best.s.name}, ${key}` } : null;
}

/** The two streets closest to the middle. */
export function crossing(area: Pick<Area, 'roads'>, city = ''): Named {
  const near = new Map<string, number>();
  for (const r of area.roads) {
    if (!r.name || /^(service|footway|path|steps|cycleway|track|pedestrian)$/.test(r.kind)) continue;
    for (let i = 0; i + 1 < r.points.length; i++) {
      const [[ax, az], [bx, bz]] = [r.points[i]!, r.points[i + 1]!];
      const [dx, dz] = [bx - ax, bz - az];
      const t = Math.max(0, Math.min(1, -(ax * dx + az * dz) / (dx * dx + dz * dz || 1)));
      near.set(r.name, Math.min(near.get(r.name) ?? Infinity, Math.hypot(ax + dx * t, az + dz * t)));
    }
  }
  const [a, b] = [...near].sort((p, q) => p[1] - q[1]).map(([n]) => n);
  if (!a) return { name: 'Your map', place: 'the spot you picked' };
  return { name: short(a), place: `${b ? `${a} and ${b}` : a}${city && `, ${city}`}` };
}
