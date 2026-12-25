// The large map on M: the whole place from above, north at the top unless the map is turned, with the names of streets
// and landmarks, squares to call out, and a key. Tanks and other marks move on it. It can be zoomed with
// the wheel or two fingers, and then shows more names.

import { type Building, Style } from '../shared/things.ts';
import type { PlaceName } from '../shared/layout.ts';
import type { Chart } from './chart.ts';
import type { Game } from './game.ts';
import { TEAM_CSS } from './hud.ts';
import { Goal } from '../shared/goals.ts';
import { drawMarks, EXIT_CSS, HILL_CSS } from './marks.ts';

/** Names for buildings on maps that bring no names of their own. */
const KNOWN: Partial<Record<Style, string>> = {
  [Style.Church]: 'Church', [Style.Hall]: 'Town hall', [Style.Mill]: 'Mill', [Style.Halt]: 'Station', [Style.Station]: 'Station',
  [Style.Bunker]: 'Aircraft shelters', [Style.Silo]: 'Oil tanks', [Style.Watertower]: 'Water tower',
};
const FONT = '"Segoe UI", system-ui, sans-serif';
/** Room for the letters and numbers of the squares, in CSS pixels. */
const EDGE = 22;

/** A touch that moved less than this, in CSS pixels, was a tap. */
const STILL = 10;
const QUICK = 400;
/** Milliseconds without a change until the names are set again. */
const CALM = 140;

/** What the map shows: how many times larger than the whole place, and its middle in metres. */
export interface Sight {
  zoom: number;
  x: number;
  z: number;
}

/** Keeps a view inside the place, and between the whole of it and `most` times larger. */
export function hold(s: Sight, half: number, most: number): Sight {
  const zoom = Math.max(1, Math.min(most, s.zoom));
  const room = half - half / zoom;
  const keep = (v: number): number => Math.max(-room, Math.min(room, v)) + 0;
  return { zoom, x: keep(s.x), z: keep(s.z) };
}

/**
 * The view after a zoom to `zoom`, with the ground that was at `from` now at `to`. Both are measured from the
 * middle of the picture, in shares of half its side.
 */
export function zoomed(s: Sight, zoom: number, half: number, most: number, from: readonly [number, number] = [0, 0], to = from): Sight {
  const next = Math.max(1, Math.min(most, zoom));
  const at = (c: number, a: number, b: number): number => c + (a * half) / s.zoom - (b * half) / next;
  return hold({ zoom: next, x: at(s.x, from[0], to[0]), z: at(s.z, from[1], to[1]) }, half, most);
}

interface Box {
  x: number;
  y: number;
  r: number;
}

export class BigMap {
  readonly root = document.createElement('div');
  open = false;
  private readonly g: Game;
  private readonly chart: Chart;
  private readonly canvas = document.createElement('canvas');
  /** Everything that stands still, at the size of the screen. */
  private readonly under = document.createElement('canvas');
  private readonly over = document.createElement('canvas');
  private readonly close: HTMLElement;
  private key = '';
  private view: Sight = { zoom: 1, x: 0, z: 0 };
  /** The view for which the names were set. */
  private named: Sight = { zoom: 0, x: 0, z: 0 };
  private changedAt = 0;
  /** The map goes along with the own tank until the player moves it. */
  private follows = true;
  private gliding = false;
  /** Fingers on the map, each with its last place. */
  private readonly fingers = new Map<number, [number, number]>();
  private tap = false;
  private downAt: [number, number, number] = [0, 0, 0];
  private size = 1;

  constructor(g: Game, chart: Chart) {
    this.g = g;
    this.chart = chart;
    this.root.className = 'bigmap';
    this.root.hidden = true;
    const title = document.createElement('b');
    const { place } = g.net.world.plan;
    title.textContent = place[0]!.toUpperCase() + place.slice(1);
    const side = document.createElement('div');
    side.className = 'key';
    side.append(title);
    const row = (mark: string, color: string, text: string): void => {
      const e = document.createElement('span');
      const i = document.createElement('i');
      i.className = mark;
      i.style.color = color;
      e.append(i, text);
      side.append(e);
    };
    row('tank', '#f4efe2', 'You');
    if (g.net.seats.filter((s) => s.team === g.net.team).length > 1) row('tank', TEAM_CSS[g.net.team], 'Your team');
    if (g.net.stage.flags) {
      row('box', TEAM_CSS[g.net.team], 'Your flag');
      row('box', TEAM_CSS[g.net.team === 0 ? 1 : 0], 'Their flag');
    } else if (g.net.world.exit) row('box', EXIT_CSS, 'Exit');
    else if (g.net.stage.hill) row('box', HILL_CSS, 'Hill');
    else if (g.net.start.goal === Goal.Command) row('site', TEAM_CSS[2], 'Command tank');
    row('dot', TEAM_CSS[g.net.team === 0 && g.net.mode === 1 ? 1 : 2], 'Spotted enemy nearby');
    row('box', '#ffa030', 'Ammunition');
    row('box', '#30e090', 'Repairs');
    this.close = document.createElement('small');
    side.append(this.close);
    const buttons = document.createElement('div');
    buttons.className = 'zoom';
    for (const [text, by] of [['+', 1.6], ['−', 1 / 1.6]] as const) {
      const b = document.createElement('div');
      b.textContent = text;
      b.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (this.live(e)) this.zoom(by);
      });
      buttons.append(b);
    }
    this.root.append(this.canvas, buttons, side);
    this.listen();
  }

  private live(e: PointerEvent): boolean {
    if (e.pointerType === 'mouse' || !this.g.input.enabled) return false;
    e.preventDefault();
    return true;
  }

  /** One finger moves the map, two zoom it, and a tap closes it. */
  private listen(): void {
    const { root, fingers } = this;
    root.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (!this.live(e) || fingers.size > 1) return;
      root.setPointerCapture(e.pointerId);
      this.tap = !fingers.size;
      this.downAt = [e.clientX, e.clientY, e.timeStamp];
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
    });
    root.addEventListener('pointermove', (e) => {
      const last = fingers.get(e.pointerId);
      if (!last) return;
      e.stopPropagation();
      if (this.tap && Math.hypot(e.clientX - this.downAt[0], e.clientY - this.downAt[1]) < STILL) return;
      this.tap = false;
      const old = [...fingers.values()].map(([x, y]): [number, number] => [x, y]);
      last[0] = e.clientX;
      last[1] = e.clientY;
      const now = [...fingers.values()];
      const middle = (l: readonly [number, number][]): [number, number] => [(l[0]![0] + l.at(-1)![0]) / 2, (l[0]![1] + l.at(-1)![1]) / 2];
      const apart = (l: readonly [number, number][]): number => Math.max(20, Math.hypot(l[0]![0] - l.at(-1)![0], l[0]![1] - l.at(-1)![1]));
      this.go(zoomed(this.view, this.view.zoom * (now.length > 1 ? apart(now) / apart(old) : 1), this.half, this.most, this.spot(middle(old)), this.spot(middle(now))));
    });
    for (const type of ['pointerup', 'pointercancel'] as const) root.addEventListener(type, (e) => {
      if (!fingers.delete(e.pointerId)) return;
      e.stopPropagation();
      if (this.tap && type === 'pointerup' && e.timeStamp - this.downAt[2] < QUICK) this.g.input.once('map', true);
      this.tap = false;
    });
  }

  private get half(): number {
    return this.g.net.world.half;
  }

  /** Closer than this, the drawing would only get blurred. */
  private get most(): number {
    const whole = (this.size * Math.min(2, devicePixelRatio || 1)) / (this.half * 2);
    return Math.max(3, Math.min(8, (this.chart.scale * 2.6) / whole));
  }

  /** A place on the screen, from the middle of the picture in shares of half its side. */
  private spot([x, y]: readonly [number, number]): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    const side = r.width / 2 - EDGE;
    return [(x - r.left - r.width / 2) / side, (y - r.top - r.height / 2) / side];
  }

  private go(next: Sight, follows = next.zoom === 1): void {
    this.view = next;
    this.follows = follows;
    this.gliding = false;
    this.changedAt = performance.now();
  }

  /** Zooms around the own tank, or around the middle once the player has moved the map. */
  zoom(by: number): void {
    const next = this.view.zoom * by;
    const { x, z } = this.follows ? this.g.drawn : this.view;
    this.go(this.follows ? hold({ zoom: next, x, z }, this.half, this.most) : zoomed(this.view, next, this.half, this.most), this.follows || next <= 1);
  }

  /** The mouse moves a zoomed map. False when it shows the whole place, so that the mouse is free to aim. */
  pan(dx: number, dy: number): boolean {
    if (!this.open || this.view.zoom <= 1) return false;
    if (dx || dy) this.go(zoomed(this.view, this.view.zoom, this.half, this.most, [0, 0], [-dx / (this.size / 2 - EDGE), -dy / (this.size / 2 - EDGE)]));
    return true;
  }

  /** Something moves, so that every picture counts. */
  get busy(): boolean {
    return this.open && (this.gliding || performance.now() - this.changedAt < CALM * 2);
  }

  /** Moves on when the own tank has left the middle of a zoomed map. */
  private follow(): void {
    const { view, half } = this;
    if (!this.follows || view.zoom <= 1) return;
    const { x, z } = this.g.drawn;
    const want = hold({ zoom: view.zoom, x, z }, half, this.most);
    const off = Math.max(Math.abs(want.x - view.x), Math.abs(want.z - view.z)) * (view.zoom / half);
    if (off > 0.5) this.gliding = true;
    if (!this.gliding) return;
    this.view = off < 0.02 ? want : { zoom: view.zoom, x: view.x + (want.x - view.x) * 0.2, z: view.z + (want.z - view.z) * 0.2 };
    this.gliding = off >= 0.02;
    this.changedAt = performance.now();
  }

  show(on: boolean): void {
    this.open = on;
    this.root.hidden = !on;
    this.close.textContent = this.g.preview > 0 ? '' : this.g.input.touch ? 'Pinch to zoom, tap to close' : 'Wheel zooms, M closes';
    this.fingers.clear();
    this.tap = false;
    // It opens with the own tank in view, as large as it was last time.
    if (on) {
      this.go(hold({ zoom: this.view.zoom, x: this.g.drawn.x, z: this.g.drawn.z }, this.half, this.most), true);
      this.draw();
    }
  }

  draw(): void {
    const { g, chart, canvas } = this;
    const ratio = Math.min(2, devicePixelRatio || 1);
    const size = Math.floor(Math.min(innerHeight * 0.94, innerWidth * 0.94));
    const n = Math.min(2000, Math.round(size * ratio));
    const px = n / size;
    this.size = size;
    if (canvas.width !== n || canvas.style.width !== `${size}px`) {
      canvas.width = canvas.height = n;
      canvas.style.width = canvas.style.height = `${size}px`;
      this.named.zoom = 0;
    }
    this.follow();
    const { view, named } = this;
    // Names take a moment to set, so they only move along while fingers are at work.
    if (!named.zoom || ((named.zoom !== view.zoom || named.x !== view.x || named.z !== view.z) && performance.now() - this.changedAt > CALM)) {
      this.letter(n, px);
      this.named = { ...view };
    }
    const edge = EDGE * px;
    const half = g.net.world.half;
    const k = ((n - edge * 2) / (half * 2)) * view.zoom;
    const c = canvas.getContext('2d')!;
    c.setTransform(1, 0, 0, 1, 0, 0);
    // Houses that have fallen since the last picture.
    chart.update();
    const key = `${n} ${view.zoom} ${view.x} ${view.z} ${chart.edition}`;
    if (this.key !== key) this.print(n, edge, k);
    this.key = key;
    c.drawImage(this.under, 0, 0);
    c.save();
    c.beginPath();
    c.rect(edge, edge, n - edge * 2, n - edge * 2);
    c.clip();
    c.translate(n / 2 - view.x * k, n / 2 - view.z * k);
    c.scale(k, k);
    const { drawn, rig } = g;
    const sight = c.createRadialGradient(drawn.x, drawn.z, 6, drawn.x, drawn.z, 95);
    sight.addColorStop(0, 'rgba(255,250,225,.62)');
    sight.addColorStop(1, 'rgba(255,250,225,0)');
    c.fillStyle = g.preview > 0 ? 'transparent' : sight;
    c.beginPath();
    c.moveTo(drawn.x, drawn.z);
    c.arc(drawn.x, drawn.z, 95, Math.PI / 2 - rig.heading - 0.55, Math.PI / 2 - rig.heading + 0.55);
    c.closePath();
    c.fill();
    const old = this.named;
    const wide = ((n / k) * view.zoom) / old.zoom;
    c.drawImage(this.over, old.x - wide / 2, old.z - wide / 2, wide, wide);
    const m = half / view.zoom - (9 * px) / k;
    const inside = (v: number, middle: number): number => Math.max(middle - m, Math.min(middle + m, v));
    drawMarks(c, g, { k: k / px, upright: () => c.scale(px / k, px / k), rim: (x, z) => [inside(x, view.x), inside(z, view.z)] });
    if (g.net.own && g.preview <= 0) {
      // The eye finds the own tank first.
      c.strokeStyle = '#fff';
      c.lineWidth = (2.5 * px) / k;
      c.beginPath();
      c.arc(drawn.x, drawn.z, ((20 + 5 * Math.sin(performance.now() / 260)) * px) / k, 0, 7);
      c.stroke();
    }
    c.restore();
  }

  /** The printed map in its frame. */
  private print(n: number, edge: number, k: number): void {
    const { chart, under, view } = this;
    if (under.width !== n) under.width = under.height = n;
    const c = under.getContext('2d')!;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#d8ccab';
    c.fillRect(0, 0, n, n);
    c.save();
    c.beginPath();
    c.rect(edge, edge, n - edge * 2, n - edge * 2);
    c.clip();
    c.imageSmoothingQuality = 'high';
    c.translate(n / 2 - view.x * k, n / 2 - view.z * k);
    c.scale(k, k);
    c.drawImage(chart.canvas, -chart.half, -chart.half, chart.half * 2, chart.half * 2);
    c.restore();
    c.strokeStyle = '#2a241b';
    c.lineWidth = Math.max(1, n / 700);
    c.strokeRect(edge, edge, n - edge * 2, n - edge * 2);
    // Letters from west to east and numbers from north to south, between the lines of the grid.
    const { half } = this.g.net.world;
    c.fillStyle = '#2a241b';
    c.font = `600 ${Math.round(edge * 0.62)}px ${FONT}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const cuts = [-half, ...Array.from({ length: 19 }, (_, i) => i * 100 - 900).filter((v) => Math.abs(v) < half - 1), half];
    let count = 0;
    for (let i = 1; i < cuts.length; i++) {
      if (cuts[i]! - cuts[i - 1]! < 30) continue;
      const letter = String.fromCharCode(65 + count++);
      // In the middle of what can be seen of the square.
      const at = (middle: number): number | null => {
        const [a, b] = [Math.max(edge, n / 2 + (cuts[i - 1]! - middle) * k), Math.min(n - edge, n / 2 + (cuts[i]! - middle) * k)];
        return b - a > edge * 0.6 ? (a + b) / 2 : null;
      };
      const [across, down] = [at(view.x), at(view.z)];
      if (across !== null) for (const y of [edge / 2, n - edge / 2]) c.fillText(letter, across, y);
      if (down !== null) for (const x of [edge / 2, n - edge / 2]) c.fillText(String(count), x, down);
    }
    const { turn } = this.g.net.world.plan;
    if (!turn) return;
    // An arrow to the north, in the corner.
    const r = edge * 1.1;
    c.save();
    c.translate(n - edge - r * 1.35, edge + r * 1.35);
    c.fillStyle = 'rgba(236,226,196,.92)';
    c.strokeStyle = '#2a241b';
    c.beginPath();
    c.arc(0, 0, r, 0, 7);
    c.fill();
    c.stroke();
    c.rotate(-turn);
    c.fillStyle = '#a5311f';
    c.beginPath();
    c.moveTo(0, -r * 0.88);
    c.lineTo(r * 0.3, 0);
    c.lineTo(-r * 0.3, 0);
    c.fill();
    c.fillStyle = '#2a241b';
    c.fillText('N', 0, r * 0.42);
    c.restore();
  }

  /** Names of places first, then of the longest streets. A name that has no room is left out. */
  private letter(n: number, px: number): void {
    const { over, view } = this;
    const { world } = this.g.net;
    over.width = over.height = n;
    const c = over.getContext('2d')!;
    const k = ((n - EDGE * px * 2) / (world.half * 2)) * view.zoom;
    const [ox, oy] = [n / 2 - view.x * k, n / 2 - view.z * k];
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    // Supplies and command tanks would cover a name.
    const used: Box[] = [...world.supplies, ...world.commandSites].map((s) => ({ x: ox + s.x * k, y: oy + s.z * k, r: 9 * px }));
    const print = (text: string, x: number, z: number, angle: number, size: number, main: boolean): boolean => {
      c.font = `${main ? 700 : 600} ${size * px}px ${FONT}`;
      const wide = c.measureText(text).width;
      const r = size * px * 0.56;
      const [cx, cy] = [ox + x * k, oy + z * k];
      const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
      const steps = Math.max(1, Math.ceil(wide / (r * 1.6)));
      const boxes = Array.from({ length: steps }, (_, i): Box => {
        const a = ((i + 0.5) / steps - 0.5) * wide;
        return { x: cx + ux * a, y: cy + uy * a, r };
      });
      const rim = (EDGE + 4) * px;
      if (boxes.some((b) => b.x < rim || b.y < rim || b.x > n - rim || b.y > n - rim || used.some((o) => Math.hypot(o.x - b.x, o.y - b.y) < o.r + b.r))) return false;
      used.push(...boxes);
      c.save();
      c.translate(cx, cy);
      c.rotate(angle);
      c.strokeStyle = main ? 'rgba(248,240,216,.92)' : 'rgba(236,224,190,.85)';
      c.lineWidth = size * px * 0.28;
      c.strokeText(text, 0, 0);
      c.fillStyle = main ? '#5a1410' : '#1d1812';
      c.fillText(text, 0, 0);
      c.restore();
      return true;
    };
    const names = world.plan.names ?? common(world.buildings);
    const reach = world.half / view.zoom;
    const shown = ({ points }: PlaceName): boolean => Math.min(...points.map((p) => p[0])) < view.x + reach && Math.max(...points.map((p) => p[0])) > view.x - reach
      && Math.min(...points.map((p) => p[1])) < view.z + reach && Math.max(...points.map((p) => p[1])) > view.z - reach;
    const long = ({ points }: PlaceName): number => points.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - points[i - 1]![0], p[1] - points[i - 1]![1]) : 0), 0);
    for (const { text, points } of names) {
      if (points.length > 1) continue;
      const [x, z] = points[0]!;
      // Below the place, or above it.
      if (!print(text, x, z + (13 * px) / k, 0, 13, true)) print(text, x, z - (13 * px) / k, 0, 13, true);
    }
    for (const s of names.filter((s) => s.points.length > 1 && shown(s)).sort((a, b) => long(b) - long(a))) {
      for (const size of [11.5, 9.5]) {
        c.font = `600 ${size * px}px ${FONT}`;
        const need = (c.measureText(s.text).width / k) * 0.92;
        const total = long(s);
        if (need > total) continue;
        // Along the straightest piece that is long enough and still free.
        const spots: { x: number; z: number; angle: number; bend: number }[] = [];
        for (let i = 0; i < s.points.length; i++) {
          let j = i;
          let run = 0;
          while (j < s.points.length - 1 && run < need) {
            run += Math.hypot(s.points[j + 1]![0] - s.points[j]![0], s.points[j + 1]![1] - s.points[j]![1]);
            j++;
          }
          if (run < need) break;
          const [a, b] = [s.points[i]!, s.points[j]!];
          const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
          let angle = Math.atan2(b[1] - a[1], b[0] - a[0]);
          if (Math.abs(angle) > Math.PI / 2) angle -= Math.sign(angle) * Math.PI;
          const middle = s.points[(i + j) >> 1]!;
          const off = Math.abs((middle[0] - a[0]) * (b[1] - a[1]) - (middle[1] - a[1]) * (b[0] - a[0])) / (chord || 1);
          spots.push({ x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, angle, bend: off * view.zoom + Math.abs((i + j) / 2 / s.points.length - 0.5) * 3 });
        }
        spots.sort((a, b) => a.bend - b.bend);
        if (spots.some((p) => p.bend < 8 && print(s.text, p.x, p.z, p.angle, size, false))) break;
      }
    }
  }
}

/** One name for each kind of known building, at the largest of them. */
function common(buildings: readonly Building[]): PlaceName[] {
  const best = new Map<string, Building>();
  for (const b of buildings) {
    const text = KNOWN[b.style];
    const old = text && best.get(text);
    if (text && (!old || b.hx * b.hz > old.hx * old.hz)) best.set(text, b);
  }
  return [...best].map(([text, b]) => ({ text, points: [[b.x, b.z]] }));
}
