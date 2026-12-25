// The map in the corner and the large one, drawn like a printed military map: relief, contour lines, a grid of
// 100 metres, woods, water, roads with their edges, and houses that turn into ruins.

import { MapId } from '../shared/config.ts';
import { lookOf } from '../shared/lots.ts';
import { isMaze, type Maze, middle, sight, walls } from '../shared/maze.ts';
import { isPlace, points } from '../shared/place.ts';
import { STREAM_LINE } from '../shared/village.ts';
import { Kind, type Patch, Style, type World } from '../shared/world.ts';

/** Metres between two points of the relief, and between two contour lines. */
const STEP = 3;
const RISE = 1.5;

const INK = '#2a241b';
/** Parts of a maze where the player has not been, and how far a tank uncovers it, in metres. */
const VEIL = '#2f2a22';
const SIGHT = 75;
const COVER: Record<Patch['cover'], string> = {
  square: '#b9ae97', yard: '#ab9d80', plough: '#a08d6b', stubble: '#b3a26f', orchard: '#93a072', wood: '#74895a', grave: '#a3a78c', runway: '#cfc8b6', pad: '#c2b9a4', oil: '#3b332b', salt: '#d9d2bf',
};
/** Large things that stand about and would be on a good map. */
const STORES: ReadonlySet<Kind> = new Set<Kind>([Kind.Freight, Kind.Container, Kind.Tanker]);

/** One endless dash, for streets that end straight at the river. */

type Line = readonly (readonly [number, number])[];

/** Draws in the frame of something that stands at an angle. */
function turned(c: CanvasRenderingContext2D, at: { x: number; z: number; sin: number; cos: number }, draw: () => void): void {
  c.save();
  c.transform(at.cos, -at.sin, at.sin, at.cos, at.x, at.z);
  draw();
  c.restore();
}

export class Chart {
  readonly canvas = document.createElement('canvas');
  private readonly c: CanvasRenderingContext2D;
  private readonly w: World;
  /** Pixels for each metre. */
  readonly scale: number;
  /** Half the side of what is drawn, in metres. */
  readonly half: number;
  /** The whole map of a maze while the player sees only what was explored. */
  private whole: HTMLCanvasElement | null = null;
  private readonly maze: Maze | null;
  private readonly lookedFrom = { x: Infinity, z: Infinity };
  /** Counts the changes, so that every picture made from this drawing knows whether it is still right. */
  edition = 0;
  /** Cells of a maze whose middle was seen. */
  private readonly been = new Set<number>();
  /** State of each building as it is drawn. */
  private readonly drawn: Uint8Array;

  constructor(w: World) {
    this.w = w;
    this.maze = isMaze(w.plan) ? w.plan.maze : null;
    this.drawn = new Uint8Array(w.buildings.length);
    this.half = w.half + 8;
    const scale = Math.min(3.2, 2000 / (this.half * 2));
    this.scale = scale;
    this.canvas.width = this.canvas.height = Math.round(this.half * 2 * scale);
    this.c = this.canvas.getContext('2d')!;
    this.c.scale(scale, scale);
    this.c.translate(this.half, this.half);
    this.c.lineJoin = 'round';
    this.land();
    this.relief();
    this.ways();
    this.trees();
    this.grid();
    this.houses();
  }

  /** Redraws the buildings that have fallen since the last call. */
  update(): void {
    const now = this.w.buildingState;
    for (let i = 0; i < this.drawn.length; i++) {
      if (this.drawn[i] === now[i]) continue;
      this.drawn[i] = now[i]!;
      if (now[i]! < 3) continue;
      this.ruin(i);
      this.edition++;
    }
  }

  /** Covers a maze until the player has been there. */
  veil(): void {
    if (!this.maze || this.whole) return;
    const { canvas, c } = this;
    this.whole = document.createElement('canvas');
    this.whole.width = this.whole.height = canvas.width;
    this.whole.getContext('2d')!.drawImage(canvas, 0, 0);
    c.fillStyle = VEIL;
    c.fillRect(-this.half, -this.half, this.half * 2, this.half * 2);
    this.edition++;
  }

  /** Uncovers what a tank at this place sees. Walls hide what is behind them. */
  explore(x: number, z: number): void {
    const { maze, whole, c, half, lookedFrom: last } = this;
    if (!maze || !whole || Math.hypot(x - last.x, z - last.z) < 2.5) return;
    Object.assign(last, { x, z });
    c.save();
    c.beginPath();
    for (const [px, pz] of sight(maze, x, z, SIGHT)) c.lineTo(px, pz);
    c.closePath();
    c.clip();
    c.drawImage(whole, -half, -half, half * 2, half * 2);
    c.restore();
    this.edition++;
    for (let i = 0; i < maze.n * maze.n; i++) if (!this.been.has(i)) {
      const [cx, cz] = middle(maze, i);
      if (Math.hypot(cx - x, cz - z) < SIGHT && c.isPointInPath((cx + half) * this.scale, (cz + half) * this.scale)) this.been.add(i);
    }
  }

  /** Whether the player may know what is at a place. */
  known(x: number, z: number): boolean {
    const { maze, whole } = this;
    if (!maze || !whole) return true;
    const at = (v: number): number => Math.max(0, Math.min(maze.n - 1, Math.floor((v + maze.size / 2) / maze.cell)));
    return this.been.has(at(z) * maze.n + at(x));
  }

  private line(points: Line, color: string, width: number, dash: number[] = []): void {
    const { c } = this;
    c.strokeStyle = color;
    c.lineWidth = width;
    c.lineCap = dash.length ? 'butt' : 'round';
    c.setLineDash(dash);
    c.beginPath();
    points.forEach(([x, z], i) => (i ? c.lineTo(x, z) : c.moveTo(x, z)));
    c.stroke();
    c.setLineDash([]);
  }

  private land(): void {
    const { c, w } = this;
    c.fillStyle = w.map === MapId.Village || w.map === MapId.Rothenburg ? '#a9a983' : w.map === MapId.Desert ? '#cdb588' : '#b0a78f';
    c.fillRect(-this.half, -this.half, this.half * 2, this.half * 2);
    for (const p of w.patches) turned(c, p, () => {
      if (p.cover === 'oil' || p.cover === 'salt') {
        c.fillStyle = COVER[p.cover];
        c.beginPath();
        c.ellipse(0, 0, p.hx, p.hz, 0, 0, 7);
        c.fill();
        return;
      }
      c.fillStyle = COVER[p.cover];
      c.fillRect(-p.hx, -p.hz, p.hx * 2, p.hz * 2);
      if (p.cover !== 'plough') return;
      // Furrows.
      c.strokeStyle = 'rgba(70,52,30,.28)';
      c.lineWidth = 0.5;
      c.beginPath();
      for (let x = -p.hx + 2; x < p.hx; x += 4) {
        c.moveTo(x, -p.hz);
        c.lineTo(x, p.hz);
      }
      c.stroke();
    });
    if (isPlace(w.plan)) {
      const { data } = w.plan.land();
      const shape = (v: readonly number[], fill: string): void => {
        c.fillStyle = fill;
        c.beginPath();
        points(v).forEach(([x, z], i) => (i ? c.lineTo(x, z) : c.moveTo(x, z)));
        c.closePath();
        c.fill();
      };
      for (const l of data.lawns) shape(l, '#98a274');
      for (const l of data.plazas) shape(l, '#c4baa2');
      for (const l of data.airfield?.aprons ?? []) shape(l, '#d6cba9');
      for (const l of data.airfield?.strips ?? []) this.line(points(l.at), l.runway ? '#ece2c2' : '#d9cda8', l.half / 5);
      for (const v of data.waters) {
        shape(v, '#5f8a9c');
        c.strokeStyle = '#2f5566';
        c.lineWidth = 1;
        c.stroke();
      }
    } else if (w.map === MapId.Village) {
      this.line(STREAM_LINE, '#2f5566', 12);
      this.line(STREAM_LINE, '#5f8a9c', 10);
    }
  }

  /** Slopes are light towards the north-west and dark on the other side. Brown lines join equal heights. */
  private relief(): void {
    const { c, w } = this;
    const n = Math.floor((this.half * 2) / STEP) + 1;
    const h = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = w.terrain(i * STEP - this.half, j * STEP - this.half);
    const shade = document.createElement('canvas');
    shade.width = shade.height = n;
    const s = shade.getContext('2d')!;
    const img = s.createImageData(n, n);
    const place = isPlace(w.plan) ? w.plan.land() : null;
    /** Banks and bridges of a real place are drawn as such, and not as hills. */
    const built = (x: number, z: number): boolean => !!place && [-5, 0, 5].some((a) => [-5, 0, 5].some((b) => place.afloat(x + a, z + b) || place.onBridge(x + a, z + b)));
    for (let j = 1; j < n - 1; j++) for (let i = 1; i < n - 1; i++) {
      if (built(i * STEP - this.half, j * STEP - this.half)) continue;
      const slope = (h[j * n + i + 1]! - h[j * n + i - 1]! + h[(j + 1) * n + i]! - h[(j - 1) * n + i]!) / (STEP * 2);
      const o = (j * n + i) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = slope > 0 ? 255 : 0;
      img.data[o + 3] = Math.min(105, Math.abs(slope) * 420);
    }
    s.putImageData(img, 0, 0);
    c.drawImage(shade, -this.half - STEP / 2, -this.half - STEP / 2, n * STEP, n * STEP);

    c.strokeStyle = 'rgba(116,74,36,.6)';
    c.lineWidth = 0.55;
    c.beginPath();
    for (let j = 0; j < n - 1; j++) {
      const z = j * STEP - this.half;
      for (let i = 0; i < n - 1; i++) {
        const x = i * STEP - this.half;
        if (built(x, z)) continue;
        const q = [h[j * n + i]!, h[j * n + i + 1]!, h[(j + 1) * n + i + 1]!, h[(j + 1) * n + i]!] as const;
        const top = Math.max(...q);
        for (let l = Math.floor(Math.min(...q) / RISE) + 1; l * RISE <= top; l++) {
          // Half a step aside, so that level ground at zero has no lines.
          const y = l * RISE - RISE / 2;
          const cut: [number, number][] = [];
          const edge = (a: number, b: number, x0: number, z0: number, x1: number, z1: number): void => {
            if (a < y === b < y) return;
            const t = (y - a) / (b - a);
            cut.push([x + (x0 + (x1 - x0) * t) * STEP, z + (z0 + (z1 - z0) * t) * STEP]);
          };
          edge(q[0], q[1], 0, 0, 1, 0);
          edge(q[1], q[2], 1, 0, 1, 1);
          edge(q[2], q[3], 1, 1, 0, 1);
          edge(q[3], q[0], 0, 1, 0, 0);
          for (let k = 0; k + 1 < cut.length; k += 2) {
            c.moveTo(...cut[k]!);
            c.lineTo(...cut[k + 1]!);
          }
        }
      }
    }
    c.stroke();
    // Shell holes.
    for (const o of w.holes) {
      c.strokeStyle = 'rgba(70,48,28,.7)';
      c.lineWidth = 0.6;
      c.beginPath();
      c.arc(o.x, o.z, Math.max(1.2, o.r * 0.7), 0, 7);
      c.stroke();
    }
  }

  /** All edges first and then all surfaces, so that crossings stay open. */
  private ways(): void {
    const { c, w } = this;
    const paved = w.paths.filter((p) => p.surface !== 'rail');
    for (const p of paved) this.line(p.points, 'rgba(58,46,32,.85)', p.half * 2 + 1.4, p.surface === 'dirt' ? [5, 2] : []);
    for (const p of paved) this.line(p.points, p.surface !== 'dirt' ? '#e2d5b0' : '#cbb88c', p.half * 2);
    for (const p of w.paths) if (p.surface === 'rail') {
      this.line(p.points, INK, 3);
      this.line(p.points, '#e6dcc0', 1.8, [4, 4]);
    }
    for (const d of w.decks) {
      c.fillStyle = '#d9cca8';
      c.fillRect(d.x0, d.z0, d.x1 - d.x0, d.z1 - d.z0);
      for (const x of [d.x0, d.x1]) this.line([[x, d.z0], [x, d.z1]], INK, 1);
    }
  }

  private trees(): void {
    const { c, w } = this;
    for (const s of w.solids) {
      if (s.kind === Kind.Tree) {
        const r = Math.min(3.2, 1.3 + (s.y1 - s.y0) * 0.14);
        c.fillStyle = 'rgba(38,52,26,.45)';
        c.beginPath();
        c.arc(s.x + 0.7, s.z + 0.7, r, 0, 7);
        c.fill();
        c.fillStyle = '#54703f';
        c.beginPath();
        c.arc(s.x, s.z, r, 0, 7);
        c.fill();
      } else if (STORES.has(s.kind)) {
        // The town wall is thin, but it matters more than anything else that stands there.
        const wall = w.map === MapId.Rothenburg;
        c.fillStyle = wall ? '#3a2d22' : '#7d6a55';
        turned(c, s, () => c.fillRect(-s.hx - (wall ? 0.6 : 0), -s.hz, s.hx * 2 + (wall ? 1.2 : 0), s.hz * 2));
      }
    }
  }

  private grid(): void {
    const most = Math.floor((this.half - 1) / 100) * 100;
    for (let a = -most; a <= most; a += 100) {
      this.line([[a, -this.half], [a, this.half]], 'rgba(40,52,72,.42)', 0.6);
      this.line([[-this.half, a], [this.half, a]], 'rgba(40,52,72,.42)', 0.6);
    }
  }

  private houses(): void {
    const { c, w, maze } = this;
    if (maze) {
      c.fillStyle = '#3f342b';
      for (const s of walls(maze)) c.fillRect(s.x - s.hx - 0.7, s.z - s.hz - 0.7, s.hx * 2 + 1.4, s.hz * 2 + 1.4);
      return;
    }
    if (isPlace(w.plan)) return this.blocks();
    for (const b of w.buildings) turned(c, { ...b, x: b.x + 1.2, z: b.z + 1.2 }, () => {
      c.fillStyle = 'rgba(30,24,16,.4)';
      c.fillRect(-b.hx, -b.hz, b.hx * 2, b.hz * 2);
    });
    const old = w.map === MapId.Village || w.map === MapId.Rothenburg;
    for (const b of w.buildings) turned(c, b, () => {
      const holy = b.style === Style.Church || b.style === Style.Steeple;
      // Burnt-out houses are only walls.
      c.fillStyle = b.wear === 2 ? '#a58f78' : b.hollow ? '#8a6a4c' : holy ? '#4a4640' : old ? '#a1523f' : '#6d5f56';
      c.fillRect(-b.hx, -b.hz, b.hx * 2, b.hz * 2);
      if (old && b.wear < 2 && b.style !== Style.Steeple) {
        // The side of the roof away from the light in the north-west is darker, and the ridge shows.
        c.fillStyle = 'rgba(28,10,6,.3)';
        if (b.cos - b.sin > 0) c.fillRect(0, -b.hz, b.hx, b.hz * 2);
        else c.fillRect(-b.hx, -b.hz, b.hx, b.hz * 2);
        c.strokeStyle = 'rgba(30,14,8,.75)';
        c.lineWidth = 0.4;
        c.beginPath();
        c.moveTo(0, -b.hz);
        c.lineTo(0, b.hz);
        c.stroke();
      }
      c.strokeStyle = INK;
      c.lineWidth = 0.8;
      c.strokeRect(-b.hx, -b.hz, b.hx * 2, b.hz * 2);
      if (b.style === Style.Steeple) {
        c.strokeStyle = '#efe6cc';
        c.lineWidth = 1.3;
        c.beginPath();
        c.moveTo(0, -b.hz * 0.7);
        c.lineTo(0, b.hz * 0.7);
        c.moveTo(-b.hx * 0.5, -b.hz * 0.2);
        c.lineTo(b.hx * 0.5, -b.hz * 0.2);
        c.stroke();
      }
    });
    // Gate towers stand over their streets, under a roof with four sides.
    if (w.map === MapId.Rothenburg) for (const s of w.solids) if (s.kind === Kind.Pillar && lookOf(s) === 1) turned(c, s, () => {
      c.fillStyle = '#6b3428';
      c.strokeStyle = INK;
      c.lineWidth = 0.9;
      c.fillRect(-s.hx, -s.hz, s.hx * 2, s.hz * 2);
      c.strokeRect(-s.hx, -s.hz, s.hx * 2, s.hz * 2);
      c.beginPath();
      for (const k of [-1, 1]) {
        c.moveTo(-s.hx, -s.hz * k);
        c.lineTo(s.hx, s.hz * k);
      }
      c.stroke();
    });
  }

  /** Buildings of a real place, in their true outline. */
  private blocks(): void {
    const { c, w } = this;
    if (!isPlace(w.plan)) return;
    const { houses } = w.plan.land().data;
    const standing = new Set(w.buildings.map((b) => (b.look ?? 0) - 1));
    const trace = (v: readonly number[], off: number): void => {
      c.beginPath();
      points(v).forEach(([x, z], i) => (i ? c.lineTo(x + off, z + off) : c.moveTo(x + off, z + off)));
      c.closePath();
    };
    houses.forEach((h, i) => {
      if (!standing.has(i)) return;
      trace(h.outline, 1.2);
      c.fillStyle = 'rgba(30,24,16,.4)';
      c.fill();
    });
    houses.forEach((h, i) => {
      if (!standing.has(i)) return;
      trace(h.outline, 0);
      // The taller, the darker.
      c.fillStyle = h.tall > 600 ? '#4c423d' : h.tall > 250 ? '#5f524b' : '#7a6b61';
      c.fill();
      c.strokeStyle = INK;
      c.lineWidth = 0.8;
      c.stroke();
    });
  }

  /** A fallen building: pale rubble inside a broken outline. */
  private ruin(i: number): void {
    const { c } = this;
    const b = this.w.buildings[i]!;
    turned(c, b, () => {
      c.fillStyle = '#b5a58a';
      c.fillRect(-b.hx - 0.5, -b.hz - 0.5, b.hx * 2 + 1, b.hz * 2 + 1);
      c.strokeStyle = 'rgba(58,40,26,.9)';
      c.lineWidth = 0.9;
      c.setLineDash([2.5, 2]);
      c.strokeRect(-b.hx, -b.hz, b.hx * 2, b.hz * 2);
      c.setLineDash([]);
      c.fillStyle = 'rgba(58,40,26,.75)';
      for (let k = 0; k < (b.hx * b.hz) / 4; k++) {
        const u = Math.abs(Math.sin((i + 1) * 12.9 + k * 78.2) * 43758.5) % 1;
        const v = Math.abs(Math.sin((i + 1) * 39.3 + k * 11.1) * 24634.6) % 1;
        c.fillRect((u * 2 - 1) * (b.hx - 1), (v * 2 - 1) * (b.hz - 1), 1.1, 1.1);
      }
    });
  }
}
