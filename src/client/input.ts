// Keyboard and mouse. Nothing uses Ctrl, because the browser keeps many Ctrl shortcuts.

import { Btn } from '../shared/config.ts';

const HELD: Record<string, number> = {
  KeyW: Btn.Forward, ArrowUp: Btn.Forward, KeyS: Btn.Back, ArrowDown: Btn.Back, KeyA: Btn.Left, ArrowLeft: Btn.Left, KeyD: Btn.Right, ArrowRight: Btn.Right,
  Space: Btn.Mg, ShiftLeft: Btn.Surge, ShiftRight: Btn.Surge, KeyE: Btn.Repair, KeyF: Btn.Smoke,
};
/** Keys that do something once, handled by the game. */
export type Key = 'menu' | 'map' | 'ping' | 'air' | 'say' | 'scores' | 'ap' | 'he' | 'lights' | 'view' | 'debug' | number;
const ONCE: Record<string, Key> = { Escape: 'menu', KeyP: 'menu', KeyM: 'map', KeyQ: 'ping', KeyG: 'air', KeyC: 'say', Tab: 'scores', Digit1: 'ap', Digit2: 'he', KeyL: 'lights', KeyV: 'view', F3: 'debug' };

/** Keys that move the throttle by a quarter for each press. */
const GEAR: Record<string, number> = { KeyW: 1, ArrowUp: 1, KeyS: -1, ArrowDown: -1 };
const REPEAT_AFTER = 300;
const REPEAT_EVERY = 130;

export class Input {
  /** The throttle in quarters, from -4 to 4. It stays where the player puts it. */
  gear = 0;
  private gearKey = '';
  private gearAt = 0;
  /** Look movement since the last read, in pixels. */
  dx = 0;
  dy = 0;
  wheel = 0;
  sight = false;
  he = false;
  lights = true;
  enabled = false;
  /** Fingers play: the mouse is not taken, and the match shows its buttons. */
  touch = false;
  /** While the message menu is open, digits choose a line. */
  picking = false;
  onKey: (k: Key, down: boolean) => void = () => {};
  /** The browser took the mouse away, for example with Escape. */
  onRelease: () => void = () => {};
  /** The player changed between fingers and a mouse. */
  onTouch: () => void = () => {};
  private readonly keys = new Set<string>();
  /** How hard A and D turn, up to 1. Only a stick asks for less. */
  ease = 1;
  private fire = false;
  private canvas: HTMLCanvasElement;
  private grabbedAt = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    addEventListener('keydown', (e) => this.key(e, true));
    addEventListener('keyup', (e) => this.key(e, false));
    addEventListener('blur', () => this.clear());
    addEventListener('pointerdown', (e) => this.useTouch(e.pointerType === 'touch'), true);
    this.listen(canvas);
    addEventListener('mouseup', (e) => {
      if (e.button === 0) this.fire = false;
      if (e.button === 2) this.sight = false;
    });
    addEventListener('mousemove', (e) => {
      if (!this.enabled || !this.grabbed) return;
      // Some browsers report one huge step just after the mouse was taken.
      if (Math.abs(e.movementX) > 600 || Math.abs(e.movementY) > 600) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    addEventListener('contextmenu', (e) => this.enabled && e.preventDefault());
    addEventListener('wheel', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      this.wheel += Math.sign(e.deltaY);
    }, { passive: false });
    document.addEventListener('pointerlockchange', () => {
      if (this.grabbed) this.grabbedAt = performance.now();
      else if (this.enabled && this.grabbedAt) this.onRelease();
      if (!this.grabbed) this.clear();
    });
  }

  /** Takes the mouse from this canvas from now on. */
  listen(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    canvas.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      if (!this.grabbed) {
        this.grab();
        return;
      }
      if (e.button === 0) this.fire = true;
      if (e.button === 2) this.sight = true;
    });
  }

  useTouch(on: boolean): void {
    document.documentElement.classList.toggle('touch', on);
    if (on === this.touch) return;
    this.touch = on;
    this.onTouch();
  }

  get grabbed(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  grab(): void {
    if (this.grabbed || this.touch) return;
    try {
      // The promise form fails when the player presses Escape and clicks again quickly.
      void Promise.resolve(this.canvas.requestPointerLock() as unknown as Promise<void> | undefined).catch(() => {});
    } catch {
      // Without the mouse lock the game can still be driven with the keyboard.
    }
  }

  release(): void {
    this.grabbedAt = 0;
    if (this.grabbed) document.exitPointerLock();
  }

  clear(): void {
    this.keys.clear();
    this.gear = 0;
    this.ease = 1;
    this.gearKey = '';
    this.fire = false;
    this.sight = false;
  }

  private key(e: KeyboardEvent, down: boolean): void {
    if (!this.enabled || (e.target as HTMLElement | null)?.tagName === 'INPUT') return;
    if (this.picking && down && /^Digit[1-9]$/.test(e.code)) {
      e.preventDefault();
      if (!e.repeat) this.onKey(Number(e.code.slice(5)), true);
      return;
    }
    const held = HELD[e.code];
    const once = ONCE[e.code];
    if (held === undefined && once === undefined) return;
    // Leave the browser's own shortcuts alone.
    if (e.ctrlKey || e.metaKey) {
      this.keys.delete(e.code);
      return;
    }
    e.preventDefault();
    if (e.repeat) return;
    if (GEAR[e.code]) {
      if (down) {
        this.shift(GEAR[e.code]!);
        this.gearKey = e.code;
        this.gearAt = performance.now() + REPEAT_AFTER;
      } else if (this.gearKey === e.code) this.gearKey = '';
      return;
    }
    if (held !== undefined) {
      if (down) this.keys.add(e.code);
      else this.keys.delete(e.code);
      return;
    }
    this.once(once!, down);
  }

  /** Does what one of the single keys does. */
  once(k: Key, down: boolean): void {
    if (down && k === 'ap') this.he = false;
    if (down && k === 'he') this.he = true;
    if (down && k === 'lights') this.lights = !this.lights;
    this.onKey(k, down);
  }

  private shift(by: number): void {
    this.gear = Math.max(-4, Math.min(4, this.gear + by));
  }

  /** A held key keeps moving the throttle, but stops at zero until it is pressed again. */
  update(): void {
    const by = GEAR[this.gearKey];
    const now = performance.now();
    while (by && this.gearKey && now >= this.gearAt) {
      this.gearAt += REPEAT_EVERY;
      this.shift(by);
      if (this.gear === 0) this.gearKey = '';
    }
  }

  /** Bits for the match. */
  buttons(): number {
    const part = Math.round(this.ease * 32);
    let b = this.gear > 0 ? Btn.Forward : this.gear < 0 ? Btn.Back : 0;
    b |= (Math.abs(this.gear) & 3) * Btn.Quarter;
    for (const k of this.keys) b |= HELD[k]!;
    if (part > 0 && part < 32 && b & (Btn.Left | Btn.Right)) b |= part * Btn.Ease;
    if (this.fire) b |= Btn.Fire;
    if (this.sight) b |= Btn.Sight;
    if (this.lights) b |= Btn.Lights;
    if (this.he) b |= Btn.He;
    return b;
  }

  /** Holds a control without a key: for the buttons on a touch screen, and for automated checks. */
  hold(code: string, down: boolean): void {
    if (code === 'Fire') this.fire = down;
    else if (code === 'Sight') this.sight = down;
    else if (down) this.keys.add(code);
    else this.keys.delete(code);
  }
}
