// Light of the sky for every time of day and weather.

import { type Sky, Time, Weather } from '../../shared/sky.ts';

type Triple = readonly [number, number, number];
export interface Light {
  /** Direction of the sun or the moon. */
  dir: Triple;
  haze: number;
  /** Colour of the air, and light that smoke and dust catch. */
  air: Triple;
  ambient: Triple;
  sun: number;
  power: number;
  above: number;
  below: number;
  fill: number;
  exposure: number;
}

const DAY: Light = { dir: [0.52, 0.62, 0.58], haze: 0.0011, air: [0.5, 0.56, 0.64], ambient: [0.5, 0.54, 0.6], sun: 0xffe6c4, power: 5.8, above: 0xb4cbea, below: 0x6d5a45, fill: 1.25, exposure: 1.28 };
const DESERT: Light = { dir: [-0.62, 0.56, 0.38], haze: 0.0019, air: [0.6, 0.53, 0.42], ambient: [0.6, 0.55, 0.47], sun: 0xffecce, power: 5, above: 0xb9cbe2, below: 0xa07a4c, fill: 0.85, exposure: 1.1 };
const DUSK: Light = { dir: [0.35, 0.8, -0.5], haze: 0.0011, air: [0.085, 0.125, 0.2], ambient: [0.07, 0.09, 0.125], sun: 0xa8c0ea, power: 0.45, above: 0x8fabdc, below: 0x2c2c30, fill: 1.75, exposure: 1.5 };
/** A stormy night, which is how the city and the village were first built. */
const NIGHT: Light = { dir: [-0.45, 0.8, 0.35], haze: 0.0085, air: [0.012, 0.016, 0.022], ambient: [0.035, 0.042, 0.055], sun: 0x9db4d8, power: 0.35, above: 0x3c4a63, below: 0x15110d, fill: 0.42, exposure: 1.9 };

const { Clear, Cloudy, Rain, Storm, Fog, Snow, Dust } = Weather;
const BY_DAY: Partial<Record<Weather, Partial<Light>>> = {
  [Cloudy]: { haze: 0.0018, air: [0.46, 0.5, 0.54], ambient: [0.42, 0.45, 0.49], sun: 0xe8ecf2, power: 1.1, above: 0xc2cbd6, fill: 1.9 },
  [Rain]: { haze: 0.0045, air: [0.27, 0.305, 0.34], ambient: [0.27, 0.3, 0.34], sun: 0xdbe4ee, power: 0.5, above: 0xaab8c8, fill: 1.6 },
  [Storm]: { haze: 0.006, air: [0.15, 0.178, 0.21], ambient: [0.17, 0.195, 0.23], sun: 0xc9d6e6, power: 0.3, above: 0x8b9bb0, fill: 1.35 },
  [Fog]: { haze: 0.03, air: [0.47, 0.5, 0.525], ambient: [0.45, 0.48, 0.5], sun: 0xf0eee8, power: 0.6, above: 0xc8cfd6, fill: 1.8 },
  [Snow]: { haze: 0.013, air: [0.5, 0.54, 0.59], ambient: [0.48, 0.52, 0.57], sun: 0xe6edf6, power: 0.7, above: 0xc3cfdf, below: 0x8c929c, fill: 1.35 },
  [Dust]: { haze: 0.026, air: [0.5, 0.335, 0.17], ambient: [0.5, 0.36, 0.21], sun: 0xffb765, power: 1.3, above: 0xd9ab74, fill: 1.3 },
};
const AT_DUSK: Partial<Record<Weather, Partial<Light>>> = {
  [Cloudy]: { haze: 0.0018, air: [0.075, 0.098, 0.14], power: 0.2, fill: 1.55 },
  [Rain]: { haze: 0.0045, air: [0.052, 0.072, 0.108], power: 0.15, fill: 1.35 },
  [Storm]: { haze: 0.006, air: [0.034, 0.048, 0.075], power: 0.12, fill: 1.1 },
  [Fog]: { haze: 0.03, air: [0.105, 0.128, 0.168], power: 0.15, fill: 1.5 },
  [Snow]: { haze: 0.013, air: [0.115, 0.15, 0.215], power: 0.25, below: 0x4c5364, fill: 1.4 },
  [Dust]: { haze: 0.026, air: [0.125, 0.072, 0.04], ambient: [0.12, 0.08, 0.05], sun: 0xe09a62, power: 0.4, above: 0xb28a70, fill: 1.4 },
};
const AT_NIGHT: Partial<Record<Weather, Partial<Light>>> = {
  [Clear]: { haze: 0.0022, air: [0.009, 0.014, 0.026], power: 0.95, fill: 0.6 },
  [Cloudy]: { haze: 0.003, fill: 0.5 },
  [Rain]: { haze: 0.0065 },
  [Fog]: { haze: 0.03, air: [0.02, 0.024, 0.031] },
  [Snow]: { haze: 0.013, air: [0.026, 0.032, 0.044], power: 0.45, below: 0x272c38, fill: 0.65 },
  [Dust]: { haze: 0.026, air: [0.03, 0.019, 0.01], ambient: [0.05, 0.036, 0.022], sun: 0xc69a70, power: 0.3, above: 0x59493c, fill: 0.5 },
};

/** `dry` stands for the desert, whose pale sand needs less light at night. */
export function lightOf({ time, weather }: Sky, dry: boolean): Light {
  if (time !== Time.Day) {
    const l = time === Time.Night ? { ...NIGHT, ...AT_NIGHT[weather] } : { ...DUSK, ...AT_DUSK[weather] };
    return dry ? { ...l, power: l.power * 0.55, fill: l.fill * 0.6 } : l;
  }
  return { ...(dry ? DESERT : DAY), ...BY_DAY[weather] };
}

/** How much of the sky lies behind clouds. */
export const cloudsOf = (w: Weather): number => (w === Clear ? 0 : w === Cloudy ? 0.88 : 1);
