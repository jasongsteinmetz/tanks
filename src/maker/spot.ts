// Names for a point that somebody picked on the map, so that no AI is needed for it.

import { type Area, projector } from '../mapdata/area.ts';
import type { Town } from '../mapdata/overture.ts';
import { cityFor, loadSpots, type Manifest } from '../mapdata/store.ts';
import world from '../mapdata/world.json' with { type: 'json' };

/** Every city with more than 60,000 people, and every capital, largest first. */
export const TOWNS = world as unknown as readonly Town[];

export interface Named {
  /** Short, for the button. */
  name: string;
  place: string;
}

/** Metres from the point within which a neighborhood gives its name. Farther away, few people know the smaller ones. */
const NEAR = 350;
const SHORT = 24;

/** Where maps can be made: everywhere but close to the poles and to the line where the date changes. */
export const onEarth = (lat: number, lon: number): boolean => Math.abs(lat) < 75 && Math.abs(lon) < 179.8;

/** The city around a point, as it follows the name of a street. A large city reaches farther than a small one. */
export function townAt(lat: number, lon: number): string {
  let best = { score: 1, name: '' };
  TOWNS.forEach(([name, , a, b], rank) => {
    if (Math.abs(a - lat) > 0.3) return;
    const reach = rank < 100 ? 25_000 : rank < 1000 ? 14_000 : 7000;
    const score = Math.hypot(...projector(lat, lon)([b, a])) / reach;
    if (score < best.score) best = { score, name };
  });
  return best.name;
}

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

/** The airfield that a point lies on. */
export function airfieldAt(area: Pick<Area, 'airfield'>): Named | null {
  const own = area.airfield?.find((s) => s.kind === 'airport' && s.name && s.rings && holds(s.rings[0]!));
  return own ? { name: short(own.name!), place: own.name! } : null;
}
const holds = (o: readonly (readonly [number, number])[]): boolean => o.reduce((is, a, i) => {
  const b = o[(i + 1) % o.length]!;
  return a[1] > 0 !== b[1] > 0 && 0 < ((b[0] - a[0]) * -a[1]) / (b[1] - a[1]) + a[0] ? !is : is;
}, false);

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
