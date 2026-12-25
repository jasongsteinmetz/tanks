// Puts a maze on screen: high walls with a cap, a foot and posts where they meet, between the usual cars and trees.

import { type Maze, isMaze, THICK, WALL } from '../../shared/maze.ts';
import { Kind, type Solid, type World } from '../../shared/world.ts';
import { startArt } from '../templates/art.ts';
import { templateMaterial } from '../templates/material.ts';
import { ShellBuilder, templateLayout } from '../templates/shell.ts';
import type { FaceBins } from './facade.ts';
import { Panes } from './panes.ts';
import type { PieceBins } from './pieces.ts';
import { Place } from './place.ts';
import type * as THREE from 'three/webgpu';

type V3 = readonly [number, number, number];

const mazeOf = (w: World): Maze => {
  if (!isMaze(w.plan)) throw new Error(`${w.plan.name} is no maze`);
  return w.plan.maze;
};

/** Sides of an upright box, and its top or bottom, with corners counter-clockwise as seen from outside. */
function box(b: ShellBuilder, what: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, sides: string): void {
  const faces: Record<string, V3[]> = {
    e: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]],
    w: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]],
    s: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]],
    n: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]],
    t: [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]],
    b: [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]],
  };
  for (const s of sides) b.laid(faces[s]!, what);
}

export class Labyrinth extends Place {
  protected override raise(_still: FaceBins, _falling: FaceBins, _pieces: PieceBins): void {
    const { world, surfaces: s } = this;
    const m = mazeOf(world);
    const { wall, cap } = m.look;
    const art = (this.art = startArt([], { facades: ['church-windows'], walls: [wall], roofs: [cap] }));
    this.walls = new Panes(templateLayout(() => art.facades.glass));
    const b = new ShellBuilder(art.sheet, art.layer, this.walls);
    const half = m.size / 2;
    const { n, cell, east, south } = m;
    const line = (k: number): number => (k === 0 ? THICK - half : k === n ? half - THICK : k * cell - half);
    const across = (i: number, k: number): boolean => i >= 0 && i < n && (k === 0 || k === n || south[(k - 1) * n + i] === 1);
    const down = (k: number, j: number): boolean => j >= 0 && j < n && (k === 0 || k === n || east[j * n + k - 1] === 1);
    /** One stretch of wall between two posts. */
    const stretch = (x0: number, x1: number, z0: number, z1: number, sides: string): void => {
      b.begin([(x0 + x1) / 2, 0, (z0 + z1) / 2], wall, 'church-windows');
      const wide = sides === 'ns' ? [0, 1] as const : [1, 0] as const;
      const grown = (d: number): [number, number, number, number] => [x0 - wide[0] * d, x1 + wide[0] * d, z0 - wide[1] * d, z1 + wide[1] * d];
      box(b, wall, x0, x1, -0.4, WALL - 0.4, z0, z1, sides);
      const [a0, a1, c0, c1] = grown(0.3);
      box(b, cap, a0, a1, WALL - 0.4, WALL, c0, c1, `${sides}tb`);
    };
    for (let k = 0; k <= n; k++) for (let i = 0; i < n; i++) {
      if (across(i, k)) stretch(line(i), line(i + 1), line(k) - THICK, line(k) + THICK, 'ns');
      if (down(k, i)) stretch(line(k) - THICK, line(k) + THICK, line(i), line(i + 1), 'ew');
    }
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      if (!across(i, j) && !across(i - 1, j) && !down(i, j) && !down(i, j - 1)) continue;
      const [x, z, r] = [line(i), line(j), THICK + 0.45];
      b.begin([x, 0, z], wall, 'church-windows');
      box(b, wall, x - r, x + r, -0.4, WALL + 0.6, z - r, z + r, 'ewsn');
      box(b, cap, x - r - 0.25, x + r + 0.25, WALL + 0.6, WALL + 1, z - r - 0.25, z + r + 0.25, 'ewsntb');
    }
    this.walls.finish();
    this.show(b.build(templateMaterial(art.facades, art.walls, s.noise, this.walls), templateMaterial(art.roofs, art.walls, s.noise)), 900);
  }

  /** The walls of the maze are its limit, so nothing else closes it. */
  protected override special(s: Solid, pieces: PieceBins, m: THREE.Matrix4, rnd: number): boolean {
    return s.kind === Kind.Edge || super.special(s, pieces, m, rnd);
  }
}
