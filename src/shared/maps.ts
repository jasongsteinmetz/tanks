// All playable maps. To add one, write its plan and put it on this list.

import { CITY } from './city.ts';
import { MapId } from './config.ts';
import type { Plan } from './layout.ts';
import { DESERT } from './desert.ts';
import { ROTHENBURG, ROTHENBURG_DUSK } from './rothenburg.ts';
import { VILLAGE } from './village.ts';

/** In the order of their ids. */
export const MAPS: readonly Plan[] = [CITY, VILLAGE, DESERT, ROTHENBURG, ROTHENBURG_DUSK];

/** The map with an id or a short name. Anything unknown, such as a bad message, means the city. */
export const mapOf = (v: unknown): MapId => MAPS.find((m) => m.id === v || m.key === v)?.id ?? MapId.City;
