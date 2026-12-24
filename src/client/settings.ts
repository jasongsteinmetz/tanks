// The player's choices, kept in this browser.

import { Level, MapId } from '../shared/config.ts';
import type { Quality } from './gfx/stage.ts';

export interface Settings {
  name: string;
  quality: Quality;
  /** Difficulty of single player. */
  level: Level;
  /** Computer-controlled team mates in single player, 0 to 3. */
  mates: number;
  /** Map of single player and of new lobbies. */
  map: MapId;
  /** Lower the resolution by itself when frames take too long. */
  auto: boolean;
  volume: number;
  music: number;
  sensitivity: number;
  invert: boolean;
  shake: number;
  calmFlashes: boolean;
}

const KEY = 'tanks.settings';
const defaults: Settings = { name: '', quality: 2, level: Level.Normal, mates: 0, map: MapId.City, auto: true, volume: 0.8, music: 0.6, sensitivity: 1, invert: false, shake: 1, calmFlashes: false };

function read(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    const out = { ...defaults };
    for (const k of Object.keys(defaults) as (keyof Settings)[]) if (typeof saved[k] === typeof defaults[k]) (out as Record<string, unknown>)[k] = saved[k];
    return out;
  } catch {
    return { ...defaults };
  }
}

export const settings: Settings = read();
/** True until the player has chosen or confirmed the graphics quality. */
export const firstVisit = (() => {
  try {
    return !localStorage.getItem(KEY);
  } catch {
    return true;
  }
})();

const watchers = new Set<() => void>();

export function change(part: Partial<Settings>): void {
  Object.assign(settings, part);
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Private windows may refuse storage. The choice then lasts until the page closes.
  }
  for (const w of watchers) w();
}

export function onChange(fn: () => void): void {
  watchers.add(fn);
}
