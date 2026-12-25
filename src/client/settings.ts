// The player's choices, kept in this browser.

import { Level, MapId, TankClass, tankOf } from '../shared/config.ts';
import { planOf } from '../shared/maps.ts';
import { Goal } from '../shared/goals.ts';
import { mazeId, mazeNo, MAZES } from '../shared/maze.ts';
import { type Sky, skyOf, type Time, TIMES, type Weather, WEATHERS } from '../shared/sky.ts';
import type { Quality } from './gfx/stage.ts';

export interface Settings {
  name: string;
  quality: Quality;
  /** Difficulty of single player. */
  level: Level;
  /** Computer-controlled team mates in single player, 0 to 3. */
  mates: number;
  /** The tank that the player drives. */
  tank: TankClass;
  /** Map of single player and of new lobbies. */
  map: MapId;
  /** What single player is about, as a Play. */
  play: Play;
  /** Number of the maze, from the easiest to the hardest. */
  maze: number;
  /** Shortest time out of each maze, in seconds, by its id. Whoever has one has finished it. */
  times: Record<string, number>;
  /** Most waves held out on each map, by its key. */
  waves: Record<string, number>;
  /** Time of day and weather last chosen for each map, by its short name. */
  skies: Record<string, Sky>;
  /** Lower the resolution by itself when frames take too long. */
  /** Which list of maps the number above belongs to. */
  edition: number;
  auto: boolean;
  volume: number;
  music: number;
  sensitivity: number;
  invert: boolean;
  shake: number;
  calmFlashes: boolean;
  /** Loose debris that tumbles and piles up: 0 off, 1 some, 2 all. */
  debris: number;
  /** Where the camera is outside the sight, as a CameraView. */
  view: number;
  /** Shows the frame rate during a match. */
  fps: boolean;
  /** Aims with a second stick on touch screens, and not by dragging. */
  aimStick: boolean;
  /** Draws with WebGL 2, because this device dropped a WebGPU picture before. */
  gl: boolean;
}

/** Kinds of single-player matches. */
export const Play = { Battle: 0, Maze: 1, Waves: 2, Hill: 3 } as const;
export type Play = (typeof Play)[keyof typeof Play];

type Times = Settings['times'];
export const mazeDone = (no: number, times: Times = settings.times): boolean => times[mazeId(no)] !== undefined;
/** The easiest maze that is not finished yet, or the last. */
export function mazeNext(times: Times = settings.times): number {
  let no = 1;
  while (no < MAZES && mazeDone(no, times)) no++;
  return no;
}
/** Finished mazes can be played again, and besides them only the next one. */
export const mazeOpen = (no: number, times: Times = settings.times): boolean => no >= 1 && no <= MAZES && (mazeDone(no, times) || no === mazeNext(times));

const KEY = 'tanks.settings';
const defaults: Settings = { name: '', quality: 2, level: Level.Normal, mates: 0, tank: TankClass.Player, map: MapId.Village, edition: 2, play: Play.Battle, maze: 1, times: {}, waves: {}, skies: {}, auto: true, volume: 0.8, music: 0.6, sensitivity: 1, invert: false, shake: 1, calmFlashes: false, debris: 2, view: 0, fps: false, gl: false, aimStick: true };

function read(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    const out = { ...defaults };
    for (const k of Object.keys(defaults) as (keyof Settings)[]) if (typeof saved[k] === typeof defaults[k]) (out as Record<string, unknown>)[k] = saved[k];
    out.skies = { ...out.skies };
    out.times = { ...out.times };
    out.waves = { ...out.waves };
    out.maze = mazeOpen(mazeNo(out.maze), out.times) ? mazeNo(out.maze) : mazeNext(out.times);
    out.play = Object.values(Play).includes(out.play) ? out.play : Play.Battle;
    out.tank = tankOf(out.tank);
    // The first list began with a city that is gone.
    if (saved.map !== undefined && saved.edition !== 2) Object.assign(out, { map: Math.max(0, out.map - 1), edition: 2 });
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

/** The sky chosen for a map, or its usual one. */
export const skyFor = (map: MapId): Sky => skyOf(planOf(map), settings.skies[planOf(map).key]);

/** What the next single-player match is about. */
export const goalNow = (): Goal => (settings.play === Play.Waves ? Goal.Waves : settings.play === Play.Hill ? Goal.Hill : Goal.Command);

/** The map of the next single-player match. */
export const mapNow = (): MapId => (settings.play === Play.Maze ? MapId.Maze : settings.map);

/** A sky given in the address: ?time=night&weather=snow */
export function skyIn(q: URLSearchParams): Partial<Sky> {
  const at = (names: readonly string[], v: string | null): number => (v ? names.findIndex((n) => n.toLowerCase().startsWith(v.toLowerCase())) : -1);
  return { time: at(TIMES, q.get('time')) as Time, weather: at(WEATHERS, q.get('weather')) as Weather };
}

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
