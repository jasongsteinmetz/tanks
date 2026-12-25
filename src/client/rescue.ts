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
  // Chrome blocks a page for two minutes after the second loss, so a phone gets the lightest picture at once.
  if (touch) return { gl: true, quality: -1 };
  // A computer usually recovers from a driver that was restarted.
  if (!now.gl) return { gl: before > 0, quality: now.quality };
  if (before === 0) return now;
  return { gl: true, quality: Math.min(now.quality, 0) as Quality };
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

/** Seconds to wait before each new try while the browser refuses to draw. Chrome does so for two minutes. */
export const WAITS: readonly number[] = [1, 4, 10, 15, 15, 15, 15, 15, 15, 15, 15, 15];

const past: { at: number; what: string }[] = [];

/** Remembers what the picture just went through, for the report. */
export function note(what: string): void {
  past.push({ at: performance.now(), what });
  if (past.length > 14) past.shift();
}

/** The last notes, each with the seconds that have passed since. */
export const story = (now: number): string => past.map((p) => `${((now - p.at) / 1000).toFixed(1)} s ago ${p.what}`).join(', ');

const KEY = 'tanks.graphics';

/** Keeps the last few reports in this browser. They are never sent anywhere. */
export function keep(report: string): void {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[];
    localStorage.setItem(KEY, JSON.stringify([report, ...list].slice(0, 4)));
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
