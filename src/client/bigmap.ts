// The large map on M: the whole place from above, north at the top unless the map is turned, with the names of streets
// and landmarks, squares to call out, and a key. Tanks and other marks move on it.

import { type Building, Style } from '../shared/things.ts';
import type { PlaceName } from '../shared/layout.ts';
import type { Chart } from './chart.ts';
import type { Game } from './game.ts';
import { TEAM_CSS } from './hud.ts';
import { drawMarks } from './marks.ts';

/** Names for buildings on maps that bring no names of their own. */
const KNOWN: Partial<Record<Style, string>> = {
  [Style.Church]: 'Church', [Style.Hall]: 'Town hall', [Style.Mill]: 'Mill', [Style.Halt]: 'Station', [Style.Station]: 'Station',
  [Style.Bunker]: 'Aircraft shelters', [Style.Silo]: 'Oil tanks', [Style.Watertower]: 'Water tower',
};
const FONT = '"Segoe UI", system-ui, sans-serif';
/** Room for the letters and numbers of the squares, in CSS pixels. */
const EDGE = 22;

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
    row('site', TEAM_CSS[2], 'Command tank');
    row('dot', TEAM_CSS[g.net.team === 0 && g.net.mode === 1 ? 1 : 2], 'Spotted enemy nearby');
    row('box', '#ffa030', 'Ammunition');
    row('box', '#30e090', 'Repairs');
    this.close = document.createElement('small');
    side.append(this.close);
    this.root.append(this.canvas, side);
  }

  show(on: boolean): void {
    this.open = on;
    this.root.hidden = !on;
    this.close.textContent = this.g.input.touch ? 'Tap to close the map' : 'M closes the map';
    if (on) this.draw();
  }

  draw(): void {
    const { g, chart, canvas } = this;
    const ratio = Math.min(2, devicePixelRatio || 1);
    const size = Math.floor(Math.min(innerHeight * 0.94, innerWidth * 0.94));
    const n = Math.min(2000, Math.round(size * ratio));
    const px = n / size;
    if (this.key !== `${size} ${n}`) {
      this.key = `${size} ${n}`;
      canvas.width = canvas.height = n;
      canvas.style.width = canvas.style.height = `${size}px`;
      this.letter(n, px);
    }
    const edge = EDGE * px;
    const half = g.net.world.half;
    const k = (n - edge * 2) / (half * 2);
    const c = canvas.getContext('2d')!;
    c.setTransform(1, 0, 0, 1, 0, 0);
    // Houses that have fallen since the last picture.
    if (chart.update() || !this.under.width || this.under.width !== n) this.print(n, edge, k);
    c.drawImage(this.under, 0, 0);
    c.save();
    c.beginPath();
    c.rect(edge, edge, n - edge * 2, n - edge * 2);
    c.clip();
    c.translate(n / 2, n / 2);
    c.scale(k, k);
    const { drawn, rig } = g;
    const sight = c.createRadialGradient(drawn.x, drawn.z, 6, drawn.x, drawn.z, 95);
    sight.addColorStop(0, 'rgba(255,250,225,.62)');
    sight.addColorStop(1, 'rgba(255,250,225,0)');
    c.fillStyle = sight;
    c.beginPath();
    c.moveTo(drawn.x, drawn.z);
    c.arc(drawn.x, drawn.z, 95, Math.PI / 2 - rig.yaw - 0.55, Math.PI / 2 - rig.yaw + 0.55);
    c.closePath();
    c.fill();
    c.drawImage(this.over, -n / 2 / k, -n / 2 / k, n / k, n / k);
    const m = half - 9 / k;
    const inside = (v: number): number => Math.max(-m, Math.min(m, v));
    drawMarks(c, g, { k: k / px, upright: () => c.scale(px / k, px / k), rim: (x, z) => [inside(x), inside(z)] });
    if (g.net.own) {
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
    const { chart, under } = this;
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
    c.translate(n / 2, n / 2);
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
      const at = n / 2 + ((cuts[i]! + cuts[i - 1]!) / 2) * k;
      const letter = String.fromCharCode(65 + count++);
      for (const y of [edge / 2, n - edge / 2]) c.fillText(letter, at, y);
      for (const x of [edge / 2, n - edge / 2]) c.fillText(String(count), x, at);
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
    const { over } = this;
    const { world } = this.g.net;
    over.width = over.height = n;
    const c = over.getContext('2d')!;
    const k = (n - EDGE * px * 2) / (world.half * 2);
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    // Supplies and command tanks would cover a name.
    const used: Box[] = [...world.supplies, ...world.commandSites].map((s) => ({ x: n / 2 + s.x * k, y: n / 2 + s.z * k, r: 9 * px }));
    const print = (text: string, x: number, z: number, angle: number, size: number, main: boolean): boolean => {
      c.font = `${main ? 700 : 600} ${size * px}px ${FONT}`;
      const wide = c.measureText(text).width;
      const r = size * px * 0.56;
      const [cx, cy] = [n / 2 + x * k, n / 2 + z * k];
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
    const long = ({ points }: PlaceName): number => points.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - points[i - 1]![0], p[1] - points[i - 1]![1]) : 0), 0);
    for (const { text, points } of names) {
      if (points.length > 1) continue;
      const [x, z] = points[0]!;
      // Below the place, or above it.
      if (!print(text, x, z + (13 * px) / k, 0, 13, true)) print(text, x, z - (13 * px) / k, 0, 13, true);
    }
    for (const s of names.filter((s) => s.points.length > 1).sort((a, b) => long(b) - long(a))) {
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
          spots.push({ x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, angle, bend: off + Math.abs((i + j) / 2 / s.points.length - 0.5) * 3 });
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
