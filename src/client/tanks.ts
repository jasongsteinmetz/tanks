// What the menus say about the tanks that players can choose.

import { SHELLS, SPECS, TankClass } from '../shared/config.ts';

export interface TankFacts {
  /** Name on the button. */
  short: string;
  /** Figures of the real tank. */
  real: string;
  /** How it plays. */
  tip: string;
}

export const FACTS: Partial<Record<TankClass, TankFacts>> = {
  [TankClass.Player]: { short: 'M1A1', real: 'United States, 1985 · 57 t · 1,500 hp · 120 mm gun', tip: 'Fast, strong in front and quick to load. Good at everything.' },
  [TankClass.Leopard]: { short: 'Leopard 2', real: 'Germany, 2001 · 62 t · 1,500 hp · 120 mm gun', tip: 'The long gun beats the most armour, and it backs away fastest. Its sides are thinner.' },
  [TankClass.T72]: { short: 'T-72', real: 'Soviet Union, 1985 · 45 t · 840 hp · 125 mm gun', tip: 'Low, small and hits hardest. The turret and the loading are slow, and it barely reverses.' },
  [TankClass.Challenger]: { short: 'Challenger 2', real: 'United Kingdom, 1998 · 64 t · 1,200 hp · 120 mm gun', tip: 'The thickest armour and the steadiest gun, but the slowest of the modern tanks.' },
  [TankClass.Sherman]: { short: 'Sherman', real: 'United States, 1944 · 34 t · 450 hp · 76 mm gun', tip: 'From the Second World War. It loads fastest but cannot beat modern armour from the front. Go around.' },
};

/** Marks from 0 to 1 for the bars, compared with the best of the five. */
export function marks(cls: TankClass): [string, number][] {
  const s = SPECS[cls]!;
  const { armour: a } = s;
  return [
    ['Speed', s.maxFwd / 14],
    ['Armour', (a.front + a.side + a.turretFront + a.turretSide) / 570],
    ['Gun', (SHELLS[0]!.pen * s.penMul) / 215],
    ['Loading', 3.4 / s.reload],
    ['Turret', s.turretRate / 0.7],
  ];
}
