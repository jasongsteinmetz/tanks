// Time of day and weather. Both belong to a match, so everybody in it sees the same.

export const Time = { Day: 0, Dusk: 1, Night: 2 } as const;
export type Time = (typeof Time)[keyof typeof Time];
export const TIMES = ['Day', 'Dusk', 'Night'] as const;

export const Weather = { Clear: 0, Cloudy: 1, Rain: 2, Storm: 3, Fog: 4, Snow: 5, Dust: 6 } as const;
export type Weather = (typeof Weather)[keyof typeof Weather];
export const WEATHERS = ['Clear', 'Cloudy', 'Rain', 'Thunderstorm', 'Fog', 'Snow', 'Dust storm'] as const;

export interface Sky {
  time: Time;
  weather: Weather;
}

/** Farthest that anybody makes out a tank, in metres. The haze on screen is made to match. */
export const VISION: readonly number[] = [Infinity, Infinity, Infinity, Infinity, 70, 130, 80];

/** Share of the usual distance at which tanks notice each other at each time of day. */
export const GLOOM: readonly number[] = [1, 0.85, 0.65];

/** The kinds of weather that a place can have. Snow and dust only come where they would in reality. */
export function climate(has: { snow?: boolean; dust?: boolean }): readonly Weather[] {
  return [Weather.Clear, Weather.Cloudy, Weather.Rain, Weather.Storm, Weather.Fog, ...(has.snow ? [Weather.Snow] : []), ...(has.dust ? [Weather.Dust] : [])];
}

/** What was asked for as far as the place allows it, and otherwise the usual look of the place. */
export function skyOf(place: { sky: Sky; weathers: readonly Weather[] }, wanted: unknown): Sky {
  const v = (typeof wanted === 'object' && wanted !== null ? wanted : {}) as { time?: unknown; weather?: unknown };
  return {
    time: Object.values(Time).find((t) => t === v.time) ?? place.sky.time,
    weather: place.weathers.find((w) => w === v.weather) ?? place.sky.weather,
  };
}

export const sameSky = (a: Sky, b: Sky): boolean => a.time === b.time && a.weather === b.weather;

/** Rain on the ground and in the air, from 0 to 1. */
export const rainIn = (s: Sky): number => (s.weather === Weather.Storm ? 1 : s.weather === Weather.Rain ? 0.6 : 0);
