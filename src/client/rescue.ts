// Brings the picture back when the graphics chip drops it. Phones and tablets do that when they
// run short of memory, when a frame takes too long, or when another app needs the chip.

import type { Quality } from './gfx/stage.ts';

export interface Loss {
  api: string;
  message: string;
  reason: string;
}

/** How to draw after a loss, or null when another try makes no sense. */
export interface Plan {
  gl: boolean;
  quality: Quality;
}

/** Losses closer together than this belong together, in milliseconds. */
const SPELL = 5 * 60_000;

/**
 * Picks the next, more careful way to draw. `before` counts the losses of the last minutes.
 * A page in the background loses its picture without any fault, so that changes nothing.
 */
export function nextTry(before: number, now: Plan, touch: boolean, background: boolean): Plan | null {
  if (background && before < 6) return now;
  if (before >= 4) return null;
  // A computer usually recovers from a driver that was restarted. Phones fail the same way again.
  if (!now.gl) return { gl: touch || before > 0, quality: now.quality };
  if (before === 0) return now;
  return { gl: true, quality: touch ? -1 : (Math.min(now.quality, 0) as Quality) };
}

export class Losses {
  private readonly times: number[] = [];

  /** Notes one more and returns how many came shortly before it. */
  add(now: number): number {
    while (this.times.length && now - this.times[0]! > SPELL) this.times.shift();
    this.times.push(now);
    return this.times.length - 1;
  }
}

const KEY = 'tanks.graphics';

/** Keeps the last few reports in this browser. They are never sent anywhere. */
export function keep(report: string): void {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[];
    localStorage.setItem(KEY, JSON.stringify([report, ...list].slice(0, 3)));
  } catch {
    // Without storage there is no report.
  }
}

export function reports(): string {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]).join('\n\n');
  } catch {
    return '';
  }
}
