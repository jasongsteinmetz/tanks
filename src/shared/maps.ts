// All playable maps. To add one, write its plan and put it on this list.

import tampa from '../places/tampa.json' with { type: 'json' };
import { MapId } from './config.ts';
import type { Plan } from './layout.ts';
import { DESERT } from './desert.ts';
import { mazePlan, type MazePlan } from './maze.ts';
import { type PlaceData, placePlan } from './place.ts';
import { ROTHENBURG } from './rothenburg.ts';
import { VILLAGE } from './village.ts';

/** In the order of their ids. */
const list: Plan[] = [VILLAGE, DESERT, ROTHENBURG, placePlan(MapId.Tampa, tampa as unknown as PlaceData)];

export const MAPS: readonly Plan[] = list;

/** Adds the map that somebody had made, as the last one. A page or a match worker holds one at a time. */
export function addMade(data: PlaceData): void {
  list[MapId.Made] = placePlan(MapId.Made, data);
}

let labyrinth: MazePlan | null = null;

/** Chooses the maze that stands for `MapId.Maze`. Mazes are not on the list, because they have rules of their own. */
export function setMaze(no: number): void {
  if (labyrinth?.maze.no !== no) labyrinth = mazePlan(no);
}

/** The plan behind an id, also of the maze that was chosen last. */
export const planOf = (id: MapId): Plan => (id === MapId.Maze ? (labyrinth ??= mazePlan(1)) : MAPS[id]!);

/** The map with an id or a short name. Anything unknown, such as a bad message, means the village. */
export const mapOf = (v: unknown): MapId => MAPS.find((m) => m.id === v || m.key === v)?.id ?? MapId.Village;
