// One short line at a time for somebody who has never played. Each line waits until it is
// useful, goes away once the player has done what it says, and never comes back.

import { Goal } from '../shared/goals.ts';
import { Btn, Mode, SPECS } from '../shared/config.ts';
import type { Game } from './game.ts';
import { settings } from './settings.ts';

interface Hint {
  id: string;
  text: string;
  /** The same for somebody who plays with fingers. */
  touch?: string | (() => string);
  /** Whether this is a good moment for it. */
  when?: (g: Game) => boolean;
  /** Whether the player is doing it right now. Without this the line only needs to be read. */
  doing?: (g: Game) => boolean;
  /** How many seconds of doing it are enough. */
  enough?: number;
}

const own = (g: Game) => g.net.own!;
const held = (g: Game, b: number): boolean => (g.input.buttons() & b) !== 0;

const HINTS: Hint[] = [
  { id: 'repair', text: 'Stop and hold  E  to repair', touch: 'Stop and hold  REPAIR', when: (g) => own(g).body.parts !== 0, doing: (g) => own(g).arms.repair > 0, enough: 0.4 },
  { id: 'smoke', text: 'F  for smoke when you need to get away', touch: 'Tap  SMOKE  when you need to get away', when: (g) => own(g).hp < SPECS[own(g).body.cls]!.hp * 0.5 && own(g).arms.smoke > 0, doing: (g) => own(g).arms.smokeWait > 0, enough: 0 },
  { id: 'drive', text: 'W  for more throttle, a quarter each press.  S  for less.  A  D  to turn', touch: 'Push the stick on the left to drive. Pull far past its rim for extra engine power', doing: (g) => Math.abs(own(g).body.v) > 1.5, enough: 1.2 },
  { id: 'aim', text: 'The turret follows the mouse. The ring is where the gun really points', touch: () => `${settings.aimStick ? 'Pull the stick on the right to aim' : 'Drag anywhere on the right to aim'}. The ring is where the gun really points`, enough: 5 },
  { id: 'steady', text: 'Shells land somewhere inside the ring. Stop, and wait until it is small', when: (g) => own(g).body.bloom > 2, enough: 6 },
  { id: 'sight', text: 'Scroll in, or hold the right mouse button, for the gun sight', touch: 'Tap  SIGHT  to look through the gun sight', doing: (g) => g.rig.inSight, enough: 0.8 },
  { id: 'fire', text: 'Left mouse button to fire', touch: () => (settings.aimStick ? 'Let go of the right stick, then tap it to fire' : 'Tap anywhere on the right to fire'), doing: (g) => own(g).arms.reload > 0.5, enough: 0 },
  { id: 'maze', text: 'Drive to the exit. A violet light marks it', when: (g) => g.net.world.exit !== null, enough: 6 },
  { id: 'flag', when: (g) => g.net.stage.flags !== null, text: 'Drive through the other flag to take it, then bring it to your own. Diamonds on the compass show both', enough: 7 },
  { id: 'hill', when: (g) => g.net.stage.hill !== null, text: 'Drive to the yellow light and stay there. Seconds only count while no machine is on the hill', enough: 7 },
  { id: 'waves', when: (g) => g.net.start.goal === Goal.Waves, text: 'Hold out as long as you can. After each wave your shells are refilled', enough: 7 },
  { id: 'goal', when: (g) => g.net.world.exit === null && g.net.start.goal === Goal.Command, text: 'Destroy the command tanks. Red diamonds on the compass show the way', enough: 7 },
  { id: 'explored', text: 'M  opens a map of the parts where you have been', touch: 'Tap the small map for a large one of the parts where you have been', when: (g) => g.net.world.exit !== null, doing: (g) => g.hud.mapped, enough: 0 },
  { id: 'map', when: (g) => g.net.world.exit === null, text: 'M  opens a map of the whole place', touch: 'Tap the small map to open a large one', doing: (g) => g.hud.mapped, enough: 0 },
  { id: 'mg', text: 'Hold  Space  for the machine gun, for light machines', touch: 'Hold  MG  for the machine gun, for light machines', doing: (g) => held(g, Btn.Mg), enough: 0.3 },
  { id: 'shells', text: '1  for armour piercing,  2  for high explosive against walls and light machines', touch: 'Tap  AP  for armour piercing,  HE  for high explosive against walls and light machines', doing: (g) => held(g, Btn.He), enough: 0.2 },
  { id: 'view', text: 'V  switches between the chase view, a wider one and the driver', touch: 'VIEW  switches between the chase view, a wider one and the driver', when: (g) => !g.rig.inSight, doing: (g) => g.rig.view !== 0, enough: 0 },
  { id: 'team', text: 'Q  marks a spot for your team,  C  for short messages', touch: 'MARK  shows your team a spot,  SAY  sends short messages', when: (g) => g.net.mode !== Mode.Solo, doing: (g) => g.pings.length > 0 || g.input.picking, enough: 0 },
  { id: 'air', text: 'G  twice calls an airstrike to where you look, once in each match', touch: 'Tap  AIRSTRIKE  twice to call a plane to where you look, once in each match', when: (g) => g.net.seat?.air === true && g.target >= 0, doing: (g) => g.planes.length > 0, enough: 0 },
  { id: 'surge', text: 'Hold  Shift  for extra engine power', when: (g) => own(g).body.v > 4, doing: (g) => held(g, Btn.Surge), enough: 0.5 },
];

/** A line that nobody follows leaves after this long, and returns in the next match. */
const PATIENCE = 16;
const PAUSE = 1.6;
const KEY = 'tanks.learned';

export class Hints {
  private readonly learned: Set<string>;
  private readonly skipped = new Set<string>();
  private now: Hint | null = null;
  private did = 0;
  private shown = 0;
  private wait = 2.5;

  constructor() {
    let saved: unknown = [];
    try {
      saved = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    } catch {
      // Without storage the lines simply appear again next time.
    }
    this.learned = new Set(Array.isArray(saved) ? saved.filter((s) => typeof s === 'string') : []);
  }

  /** Keeps quiet while something else is on screen. */
  hold(seconds: number): void {
    this.wait = Math.max(this.wait, seconds);
  }

  /** The line to show now, or nothing. */
  update(g: Game, dt: number): string {
    if (!g.net.own || g.menu || g.over) return '';
    // Whoever already does something does not need to be told.
    for (const h of HINTS) if (h !== this.now && h.doing && !this.learned.has(h.id) && h.doing(g)) this.learn(h);
    if (!this.now) {
      this.wait -= dt;
      if (this.wait > 0) return '';
      this.now = HINTS.find((h) => !(g.input.touch && h.id === 'surge') && !this.learned.has(h.id) && !this.skipped.has(h.id) && (h.when?.(g) ?? true)) ?? null;
      this.did = this.shown = 0;
      if (!this.now) return '';
    }
    const h = this.now;
    this.shown += dt;
    if (!h.doing || h.doing(g)) this.did += dt;
    if (this.did > 0 && this.did >= (h.enough ?? 0)) this.learn(h);
    else if (this.shown > PATIENCE) this.skipped.add(h.id);
    else return g.input.touch ? (typeof h.touch === 'function' ? h.touch() : h.touch) ?? h.text : h.text;
    this.now = null;
    this.wait = PAUSE;
    return '';
  }

  private learn(h: Hint): void {
    this.learned.add(h.id);
    try {
      localStorage.setItem(KEY, JSON.stringify([...this.learned]));
    } catch {
      // See above.
    }
  }
}
