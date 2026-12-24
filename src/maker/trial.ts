// Lets computer drivers fight on a new map before anybody else does. The limits are well below what
// they reach on the maps that were made by hand.

import { Mode, type Team, teamSize, TICK_RATE } from '../shared/config.ts';
import { Match } from '../shared/match.ts';
import type { Plan } from '../shared/layout.ts';

export interface Trial {
  hits: number;
  kills: number;
  /** Seconds until the first hit. */
  first: number;
  /** Metres that the laziest driver covered. */
  least: number;
  /** Share of the time that tanks stood still. */
  still: number;
}

const SECONDS = 180;

export function trial(plan: Plan, seed: number, seconds = SECONDS): Trial {
  const m = new Match({ seed, map: plan, mode: Mode.Versus });
  const drivers = teamSize(plan.half) * 2;
  for (let i = 0; i < drivers; i++) m.addSeat(i + 1, `Driver ${i + 1}`, (i % 2) as Team, false);
  const way = new Map(m.seats.map((s) => [s.id, 0]));
  const last = new Map<number, { x: number; z: number }>();
  const out: Trial = { hits: 0, kills: 0, first: Infinity, least: 0, still: 0 };
  let [looks, stood] = [0, 0];
  while (!m.over && m.tick < TICK_RATE * seconds) {
    m.step();
    for (const e of m.events.splice(0)) {
      if (e.k === 'kill') out.kills++;
      if (e.k !== 'hit') continue;
      out.hits++;
      out.first = Math.min(out.first, m.time);
    }
    if (m.tick % TICK_RATE) continue;
    for (const s of m.seats) {
      const p = last.get(s.id);
      const b = s.tank?.body;
      if (b && p) {
        const d = Math.hypot(b.x - p.x, b.z - p.z);
        way.set(s.id, way.get(s.id)! + d);
        looks++;
        if (d < 0.3) stood++;
      }
      if (b) last.set(s.id, { x: b.x, z: b.z });
      else last.delete(s.id);
    }
  }
  out.least = Math.min(...way.values());
  out.still = looks ? stood / looks : 1;
  return out;
}

/** What is wrong with a map after its trial. Empty for a good one. */
export function judge(t: Trial): string[] {
  const bad: string[] = [];
  if (t.hits < 40 || t.kills < 6) bad.push(`hardly any fighting (${t.hits} hits, ${t.kills} tanks destroyed)`);
  if (t.first > 90) bad.push(`the teams do not find each other for ${Math.round(t.first)} s`);
  if (t.least < 150) bad.push(`a driver got only ${Math.round(t.least)} m far`);
  if (t.still > 0.5) bad.push(`tanks stand still ${Math.round(t.still * 100)} % of the time`);
  return bad;
}
