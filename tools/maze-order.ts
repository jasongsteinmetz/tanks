// Works out how hard each maze is and prints them from the easiest to the hardest, for ORDER in src/shared/maze.ts,
// with the times for three stars below, for THREE.
// Run with: node tools/maze-order.ts

import { hashInt, Rng } from '../src/shared/math.ts';
import { byId, type Maze, MAZES, steps, ways } from '../src/shared/maze.ts';

const RUNS = 400;

/**
 * Metres that somebody drives on average who half remembers the map. They rather take the right turn, and a turn
 * towards the exit light, do not enter a dead end they can see, and drive back to the nearest open turn when stuck.
 */
export function toil(m: Maze, runs = RUNS): number {
  const cells = m.n * m.n;
  const next = Array.from({ length: cells }, (_, c) => ways(m, c));
  const rng = new Rng(hashInt(m.id, 9176));
  const [ex, ey] = [m.exit % m.n, (m.exit / m.n) | 0];
  const off = (c: number): number => Math.hypot((c % m.n) - ex, ((c / m.n) | 0) - ey);
  // Steps left from every cell, for what is still remembered.
  const left = steps(m, m.exit);
  let sum = 0;
  for (let k = 0; k < runs; k++) {
    const seen = new Uint8Array(cells);
    const fresh = (c: number): number[] => next[c]!.filter((d) => !seen[d] && (next[d]!.length > 1 || d === m.exit));
    let at = m.start;
    seen[at] = 1;
    while (at !== m.exit) {
      let turns = fresh(at);
      if (!turns.length) {
        // Back through known cells to the nearest turn not taken yet.
        const far = new Map([[at, 0]]);
        for (const [c, d] of far) {
          if (fresh(c).length) {
            at = c;
            sum += d;
            break;
          }
          for (const e of next[c]!) if (seen[e] && !far.has(e)) far.set(e, d + 1);
        }
        turns = fresh(at);
      }
      const weight = turns.map((d) => (off(d) < off(at) ? 2 : 1) * (left[d]! < left[at]! ? 3 : 1));
      let roll = rng.next() * weight.reduce((a, b) => a + b, 0);
      at = turns[weight.findIndex((w) => (roll -= w) < 0)] ?? turns[0]!;
      seen[at] = 1;
      sum++;
    }
  }
  return (sum / runs) * m.cell;
}

export const order = (): number[] => {
  const hard = Array.from({ length: MAZES }, (_, i) => [i + 1, toil(byId(i + 1))] as const);
  return hard.sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(([id]) => id);
};

/**
 * Longest time in seconds for three stars. The slowest tanks need about way / 11.5 without a fight or a wrong turn, so
 * this leaves room for some of both, and for more of them in the harder mazes.
 */
export const three = (id: number, no: number): number => {
  const m = byId(id);
  return Math.ceil((((m.way.length - 1) * m.cell) / 10) * (1.25 + (0.35 * (no - 1)) / (MAZES - 1)) / 5) * 5;
};

if (process.argv[1]?.endsWith('maze-order.ts')) {
  const ids = order();
  console.log(ids.join(', '));
  console.log(ids.map((id, i) => three(id, i + 1)).join(', '));
  for (const i of [0, 9, 24, 49, 74, 99]) {
    const m = byId(ids[i]!);
    console.log(`${i + 1}: ${m.size} m, way ${Math.round((m.way.length - 1) * m.cell)} m, driven ${Math.round(toil(m))} m`);
  }
}
