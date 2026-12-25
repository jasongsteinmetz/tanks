// Driving with fingers: a stick on the left, a stick or dragging on the right to aim, a tap
// there to fire, and buttons around it. It feeds the same Input as the keyboard and the mouse, so the match cannot tell them apart.

import type { Game } from './game.ts';
import type { Input, Key } from './input.ts';
import { settings } from './settings.ts';

/** How far the knob travels from the middle, in CSS pixels. */
const REACH = 58;
/** Pulling the finger this far past the rim asks for extra engine power. */
const SURGE = 1.5;
/** A short tap still has to reach the match, which looks 40 times each second. */
const TAP = 120;
/** A touch that ends sooner than this, in milliseconds, and hardly moved was a tap. */
const QUICK = 260;
const STILL = 12;
/** Fastest turn of the view by stick, in the same units as mouse movement for one second. */
const SWING = 1000;

/** A button that was not tapped for this long, in milliseconds, fades. */
const FADE = 6000;

/** Whether fingers are the usual way to point on this device. */
export const fingers = (): boolean => navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches;

/** Whether this looks like a small tablet: an Amazon Fire, or anything with little memory. */
export const weak = (): boolean => /\bKF[A-Z]{2,5}\b|\bSilk\//.test(navigator.userAgent) || ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) <= 3;

/** What the stick asks for. x to the right and y forward, both 1 at the rim. The turn goes from -1 to 1. */
export function steer(x: number, y: number): { gear: number; turn: number; surge: boolean } {
  // A thumb that is a little off still drives straight, and small pulls turn gently.
  const side = Math.max(0, Math.min(1, (Math.abs(x) - 0.14) / 0.8));
  const pull = (Math.min(1, Math.abs(y)) - 0.2) / 0.8;
  const gear = pull > 0 ? Math.sign(y) * Math.max(1, Math.ceil(pull * 4 - 0.35)) : 0;
  return { gear, turn: side > 0 ? Math.sign(x) * Math.max(1 / 32, side ** 1.4) : 0, surge: Math.hypot(x, y) > SURGE && gear !== 0 };
}

/** Share of the fastest swing for a pull on the aiming stick. Near the middle it is slow enough to aim. */
export function swing(x: number, y: number): [number, number] {
  const far = Math.hypot(x, y);
  if (far < 0.1) return [0, 0];
  const speed = Math.min(1, (far - 0.1) / 0.9) ** 2.8 / far;
  return [x * speed, y * speed * 0.6];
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
  /** The second stick, for the turret. */
  private readonly base2 = document.createElement('div');
  private readonly knob2 = document.createElement('i');
  private stick2 = -1;
  private ax = 0;
  private ay = 0;
  private readonly lean: [number, number] = [0, 0];
  private since = 0;
  private moved = false;
  private last = 0;
  /** Fingers that aim, each with its last place, and where and when it came down. */
  private readonly aiming = new Map<number, [number, number, number, number, number]>();
  /** Keys that were let go, with the time and the number of pictures until the match has seen them. */
  private readonly ending = new Map<string, { at: number; seen: number }>();

  /** Everything that can be tapped, with the time of the last tap. */
  private readonly taps: { e: HTMLElement; at: number; faded: boolean }[] = [];

  constructor(g: Game, input: Input) {
    this.g = g;
    this.input = input;
    const { root, base } = this;
    root.className = 'touch';
    base.className = 'stick';
    base.append(this.knob);
    this.base2.className = 'stick aim';
    this.base2.append(this.knob2);
    root.append(base, this.base2);
    const { hud } = g;

    root.addEventListener('pointerdown', (e) => {
      if (!this.live(e)) return;
      root.setPointerCapture(e.pointerId);
      if (this.stick < 0 && e.clientX < innerWidth * 0.4 && e.clientY > innerHeight * 0.36) this.grip(e);
      else if (!settings.aimStick) this.follow(e);
      else if (this.stick2 < 0 && e.clientX > innerWidth * 0.5) this.grip2(e);
    });
    root.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.stick) this.pull(e);
      else if (e.pointerId === this.stick2) this.pull2(e);
      else this.aim(e);
    });
    for (const type of ['pointerup', 'pointercancel'] as const) root.addEventListener(type, (e) => {
      if (e.pointerId === this.stick) this.drop();
      if (e.pointerId === this.stick2) {
        const tapped = type === 'pointerup' && !this.moved && e.timeStamp - this.since < QUICK;
        this.drop2();
        if (tapped) this.fire();
      }
      const a = this.aiming.get(e.pointerId);
      this.aiming.delete(e.pointerId);
      if (a && type === 'pointerup' && a[2] > innerWidth * 0.5 && e.timeStamp - a[4] < QUICK && Math.hypot(e.clientX - a[2], e.clientY - a[3]) < STILL) this.fire();
    });

    // The right thumb. A finger that rests on the machine gun can still aim.
    this.button('gun2', 'MG', (down) => input.hold('Space', down), true);
    this.button('scope', 'SIGHT', (down) => {
      if (down) input.sight = !input.sight;
      // The button for the magnification appears together with the sight.
      const zoom = this.taps.find((t) => t.e.matches('.mag2'));
      if (zoom) zoom.at = performance.now();
    });
    this.button('mag2', 'ZOOM', (down) => down && g.nextZoom());
    this.button('lamp2', 'LIGHTS', (down) => down && input.once('lights', true));
    const once = (cls: string, text: string, k: Key): void => void this.button(cls, text, (down) => down && input.once(k, true));
    once('menu2', 'MENU', 'menu');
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
    let scores = false;
    this.press(hud.part('line'), (down) => {
      if (down) input.once('scores', (scores = !scores));
    });
    hud.lines((row, i) => this.press(row, (down) => down && input.onKey(i, true)));
  }

  /** Lets go of everything, for example when a menu opens. */
  release(): void {
    this.drop();
    this.drop2();
    this.aiming.clear();
    for (const code of ['Fire', ...this.ending.keys()]) this.input.hold(code, false);
    this.ending.clear();
  }

  /** One shot, for a tap. */
  private fire(): void {
    if (!this.input.enabled) return;
    this.key('Fire', true);
    this.key('Fire', false);
  }

  private follow(e: PointerEvent): void {
    this.aiming.set(e.pointerId, [e.clientX, e.clientY, e.clientX, e.clientY, e.timeStamp]);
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
    const tap = { e, at: performance.now(), faded: false };
    if (e.matches('.tbtn, .shell')) this.taps.push(tap);
    e.addEventListener('pointerdown', (o) => {
      o.stopPropagation();
      if (id >= 0 || !this.live(o)) return;
      tap.at = Infinity;
      id = o.pointerId;
      e.setPointerCapture(id);
      e.classList.add('down');
      if (aims) this.follow(o);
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
      tap.at = performance.now();
      e.classList.remove('down');
      this.aiming.delete(o.pointerId);
      run(false);
    });
  }

  /** Holds a key for as long as the finger stays, and at least until a slow tablet has noticed it. */
  private key(code: string, down: boolean): void {
    if (down) {
      this.ending.delete(code);
      this.input.hold(code, true);
    } else this.ending.set(code, { at: performance.now() + TAP, seen: 0 });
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
    this.input.ease = Math.abs(s.turn);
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
    this.input.ease = 1;
    for (const k of ['KeyA', 'KeyD', 'ShiftLeft']) this.input.hold(k, false);
  }

  /** The aiming stick also stands where the thumb lands. */
  private grip2(e: PointerEvent): void {
    this.stick2 = e.pointerId;
    this.ax = Math.min(innerWidth - REACH - 8, e.clientX);
    this.ay = Math.min(innerHeight - REACH - 8, e.clientY);
    // The time of the touch itself: a slow tablet may only hear about it later.
    this.since = e.timeStamp;
    this.moved = false;
    this.base2.style.cssText = `left:${this.ax}px;top:${this.ay}px;right:auto;bottom:auto`;
    this.base2.classList.add('held');
    // The first touch is the middle, also near the edge of the screen, so that a tap never aims.
    this.ax = e.clientX;
    this.ay = e.clientY;
  }

  private pull2(e: PointerEvent): void {
    const [x, y] = [(e.clientX - this.ax) / REACH, (e.clientY - this.ay) / REACH];
    if (!this.moved && Math.hypot(x, y) * REACH < STILL) return;
    this.moved = true;
    const far = Math.max(1, Math.hypot(x, y));
    this.lean[0] = x / far;
    this.lean[1] = y / far;
    this.knob2.style.transform = `translate(${(this.lean[0] * REACH).toFixed(1)}px, ${(this.lean[1] * REACH).toFixed(1)}px)`;
  }

  private drop2(): void {
    this.stick2 = -1;
    this.lean[0] = this.lean[1] = 0;
    this.base2.style.cssText = this.knob2.style.transform = '';
    this.base2.classList.remove('held');
  }

  /** Called for every picture. */
  update(): void {
    const { g, input, root } = this;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    for (const [code, e] of this.ending) if (e.seen++ >= 1 && now >= e.at) {
      this.ending.delete(code);
      input.hold(code, false);
    }
    root.classList.toggle('sticks', settings.aimStick);
    for (const t of this.taps) {
      const faded = now - t.at > FADE;
      if (faded !== t.faded) t.e.classList.toggle('faded', (t.faded = faded));
    }
    if (this.stick2 >= 0 && input.enabled) {
      const [x, y] = swing(...this.lean);
      input.dx += x * SWING * dt;
      input.dy += y * SWING * dt;
    }
    root.classList.toggle('seeing', g.rig.inSight);
    root.classList.toggle('lit', input.lights);
    if (!input.enabled && (this.stick >= 0 || this.stick2 >= 0 || this.aiming.size || this.ending.size)) this.release();
  }
}
