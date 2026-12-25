// Driving with fingers: a stick on the left, aiming by dragging anywhere else, and buttons under the
// right thumb. It feeds the same Input as the keyboard and the mouse, so the match cannot tell them apart.

import type { Game } from './game.ts';
import type { Input, Key } from './input.ts';

/** How far the knob travels from the middle, in CSS pixels. */
const REACH = 58;
/** Pulling the finger this far past the rim asks for extra engine power. */
const SURGE = 1.5;
/** A short tap still has to reach the match, which looks 40 times each second. */
const TAP = 120;

/** Whether fingers are the usual way to point on this device. */
export const fingers = (): boolean => navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches;

/** Whether this looks like a small tablet: an Amazon Fire, or anything with little memory. */
export const weak = (): boolean => /\bKF[A-Z]{2,5}\b|\bSilk\//.test(navigator.userAgent) || ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 3;

/** What the stick asks for. x to the right and y forward, both 1 at the rim. */
export function steer(x: number, y: number): { gear: number; turn: number; surge: boolean } {
  const pull = (Math.min(1, Math.abs(y)) - 0.2) / 0.8;
  const gear = pull > 0 ? Math.sign(y) * Math.max(1, Math.ceil(pull * 4 - 0.35)) : 0;
  return { gear, turn: Math.abs(x) > 0.36 ? Math.sign(x) : 0, surge: Math.hypot(x, y) > SURGE && gear !== 0 };
}

export class Touch {
  readonly root = document.createElement('div');
  private readonly g: Game;
  private readonly input: Input;
  private readonly base = document.createElement('div');
  private readonly knob = document.createElement('i');
  private stick = -1;
  private sx = 0;
  private sy = 0;
  /** Fingers that aim, each with its last place. */
  private readonly aiming = new Map<number, [number, number]>();
  private readonly timers = new Set<number>();

  constructor(g: Game, input: Input) {
    this.g = g;
    this.input = input;
    const { root, base } = this;
    root.className = 'touch';
    base.className = 'stick';
    base.append(this.knob);
    root.append(base);
    const { hud } = g;

    root.addEventListener('pointerdown', (e) => {
      if (!this.live(e)) return;
      root.setPointerCapture(e.pointerId);
      if (this.stick < 0 && e.clientX < innerWidth * 0.4 && e.clientY > innerHeight * 0.36) this.grip(e);
      else this.aiming.set(e.pointerId, [e.clientX, e.clientY]);
    });
    root.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.stick) this.pull(e);
      else this.aim(e);
    });
    for (const type of ['pointerup', 'pointercancel'] as const) root.addEventListener(type, (e) => {
      if (e.pointerId === this.stick) this.drop();
      this.aiming.delete(e.pointerId);
    });

    // The right thumb. A finger that rests on a gun button can still aim.
    this.button('fire', 'FIRE', (down) => input.hold('Fire', down), true);
    this.button('gun2', 'MG', (down) => input.hold('Space', down), true);
    this.button('scope', 'SIGHT', (down) => {
      if (down) input.sight = !input.sight;
    });
    this.button('mag2', 'ZOOM', (down) => down && g.nextZoom());
    const once = (cls: string, text: string, k: Key): void => void this.button(cls, text, (down) => down && input.once(k, true));
    once('menu2', '☰', 'menu');
    once('cam', 'VIEW', 'view');
    if (g.crew) {
      once('ping2', 'MARK', 'ping');
      this.button('say2', 'SAY', (down) => down && input.once('say', !input.picking));
    }

    // Parts of the match display that also work as buttons.
    this.press(hud.part('ap'), (down) => down && input.once('ap', true));
    this.press(hud.part('he'), (down) => down && input.once('he', true));
    this.press(hud.part('air'), (down) => down && input.once('air', true));
    this.press(hud.part('smoke'), (down) => this.key('KeyF', down));
    this.press(hud.part('mends'), (down) => this.key('KeyE', down));
    this.press(hud.part('map'), (down) => down && input.once('map', true));
    this.press(hud.part('big'), (down) => down && input.once('map', true));
    let scores = false;
    this.press(hud.part('line'), (down) => {
      if (down) input.once('scores', (scores = !scores));
    });
    hud.lines((row, i) => this.press(row, (down) => down && input.onKey(i, true)));
  }

  /** Lets go of everything, for example when a menu opens. */
  release(): void {
    this.drop();
    this.aiming.clear();
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  private live(e: PointerEvent): boolean {
    if (e.pointerType === 'mouse' || !this.input.enabled) return false;
    e.preventDefault();
    return true;
  }

  private button(cls: string, text: string, run: (down: boolean) => void, aims = false): void {
    const b = document.createElement('div');
    b.className = `tbtn ${cls}`;
    b.textContent = text;
    this.root.append(b);
    this.press(b, run, aims);
  }

  private press(e: HTMLElement, run: (down: boolean) => void, aims = false): void {
    let id = -1;
    e.addEventListener('pointerdown', (o) => {
      o.stopPropagation();
      if (id >= 0 || !this.live(o)) return;
      id = o.pointerId;
      e.setPointerCapture(id);
      e.classList.add('down');
      if (aims) this.aiming.set(id, [o.clientX, o.clientY]);
      run(true);
    });
    e.addEventListener('pointermove', (o) => {
      o.stopPropagation();
      this.aim(o);
    });
    for (const type of ['pointerup', 'pointercancel'] as const) e.addEventListener(type, (o) => {
      o.stopPropagation();
      if (o.pointerId !== id) return;
      id = -1;
      e.classList.remove('down');
      this.aiming.delete(o.pointerId);
      run(false);
    });
  }

  /** Holds a key for as long as the finger stays, and for a moment at least. */
  private key(code: string, down: boolean): void {
    if (down) return this.input.hold(code, true);
    const t = window.setTimeout(() => {
      this.timers.delete(t);
      this.input.hold(code, false);
    }, TAP);
    this.timers.add(t);
  }

  private aim(e: PointerEvent): void {
    const last = this.aiming.get(e.pointerId);
    if (!last) return;
    // A swipe across the whole screen turns the view about as far on a phone as on a tablet.
    const k = 1650 / Math.max(480, innerWidth);
    if (this.input.enabled) {
      this.input.dx += (e.clientX - last[0]) * k;
      this.input.dy += (e.clientY - last[1]) * k;
    }
    last[0] = e.clientX;
    last[1] = e.clientY;
  }

  /** The stick stands wherever the thumb lands. */
  private grip(e: PointerEvent): void {
    this.stick = e.pointerId;
    this.sx = Math.max(REACH + 8, e.clientX);
    this.sy = Math.min(innerHeight - REACH - 8, e.clientY);
    this.base.style.cssText = `left:${this.sx}px;top:${this.sy}px;bottom:auto`;
    this.base.classList.add('held');
    this.pull(e);
  }

  private pull(e: PointerEvent): void {
    const [x, y] = [(e.clientX - this.sx) / REACH, (this.sy - e.clientY) / REACH];
    const far = Math.max(1, Math.hypot(x, y));
    this.knob.style.transform = `translate(${((x / far) * REACH).toFixed(1)}px, ${((-y / far) * REACH).toFixed(1)}px)`;
    if (!this.input.enabled) return;
    const s = steer(x, y);
    this.base.classList.toggle('surge', s.surge);
    this.input.gear = s.gear;
    this.input.hold('KeyA', s.turn < 0);
    this.input.hold('KeyD', s.turn > 0);
    this.input.hold('ShiftLeft', s.surge);
  }

  private drop(): void {
    if (this.stick < 0) return;
    this.stick = -1;
    this.base.style.cssText = this.knob.style.transform = '';
    this.base.classList.remove('held', 'surge');
    this.input.gear = 0;
    for (const k of ['KeyA', 'KeyD', 'ShiftLeft']) this.input.hold(k, false);
  }

  /** Called for every picture. */
  update(): void {
    const { g, input, root } = this;
    root.classList.toggle('seeing', g.rig.inSight);
    if (!input.enabled && (this.stick >= 0 || this.aiming.size)) this.release();
  }
}
