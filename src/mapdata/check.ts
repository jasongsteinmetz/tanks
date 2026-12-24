// Tries out a finished map before anybody plays it. Every problem comes back as a line of text.

import { MapId } from '../shared/config.ts';
import { Nav, type Point } from '../shared/nav.ts';
import { type PlaceData, placePlan } from '../shared/place.ts';
import { Kind, World } from '../shared/world.ts';

const HARD: ReadonlySet<Kind> = new Set<Kind>([Kind.Mass, Kind.Collapse, Kind.Parapet, Kind.Pillar, Kind.Freight, Kind.Container, Kind.Edge]);

export function check(data: PlaceData, seeds: readonly number[] = [1, 2, 3, 77, 4096]): string[] {
  const plan = placePlan(MapId.Made, data);
  const bad = new Set<string>();
  for (const seed of seeds) {
    const w = new World(seed, plan);
    const nav = new Nav(w);
    const length = (p: Point[]): number => p.reduce((sum, q, i) => (i ? sum + Math.hypot(q.x - p[i - 1]!.x, q.z - p[i - 1]!.z) : 0), 0);
    if (w.commandSites.length !== 5 || new Set(w.commandSites).size !== 5 || w.commandSites.some((p) => !p)) bad.add('not five command tanks');
    if (w.spawns.some((team) => team.length < 4)) bad.add('not four starting places for each team');
    const spots = [...w.commandSites, ...w.supplies];
    for (const p of spots) for (const team of w.spawns) {
      const end = nav.path(team[0]!.x, team[0]!.z, p.x, p.z).at(-1);
      if (!end || Math.hypot(end.x - p.x, end.z - p.z) >= 6) bad.add(`no way to ${p.x},${p.z}`);
    }
    const [a, b] = w.spawns.map((team) => w.commandSites.reduce((sum, p) => sum + length(nav.path(team[0]!.x, team[0]!.z, p.x, p.z)), 0)) as [number, number];
    if (!(Math.abs(a / b - 1) < 0.12)) bad.add(`seed ${seed}: one team drives ${Math.round(a)} m and the other ${Math.round(b)} m`);
    for (const p of [...spots, ...w.spawns.flat()]) {
      const y = w.ground(p.x, p.z, 3);
      if (plan.deep(p.x, p.z, y)) bad.add(`under water at ${p.x},${p.z}`);
      w.near(p.x, p.z, 4, (s) => {
        if (!HARD.has(s.kind) || s.y1 < y + 0.4 || s.y0 > y + 2.5) return;
        const [dx, dz] = [p.x - s.x, p.z - s.z];
        if (Math.abs(dx * s.cos - dz * s.sin) - s.hx < 2.4 && Math.abs(dx * s.sin + dz * s.cos) - s.hz < 2.4) bad.add(`no room for a tank at ${p.x},${p.z}`);
      });
    }
    if (w.solids.length > 20 * w.half + 200) bad.add(`${w.solids.length} things are too many`);
  }
  return [...bad];
}
