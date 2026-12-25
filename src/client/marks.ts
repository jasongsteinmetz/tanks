// Everything that moves or matters on a map: tanks, spotted enemies, command tanks, supplies and
// marked places. The map in the corner and the large one share it, so both know the same.

import { AIR_LONG, AIR_WIDE } from '../shared/airstrike.ts';
import { HILL } from '../shared/goals.ts';
import type { Game } from './game.ts';
import { env } from './gfx/env.ts';
import { TEAM_CSS } from './hud.ts';

/** Color of the way out of a maze, unlike that of anything else on the map. */
export const EXIT_CSS = '#c9a2ff';
/** Color of the hill to hold. */
export const HILL_CSS = '#ffe14a';

/** Metres from the player to the edge of the map in the corner. Enemies further away are on neither map. */
export const MINIMAP = 125;

export interface Frame {
  /** Pixels for each metre. */
  k: number;
  /** Turns the drawing back, so that marks stand upright and are measured in pixels. */
  upright: () => void;
  /** Where to draw something that may lie outside the picture. */
  rim: (x: number, z: number) => readonly [number, number];
}

/** Draws in world metres. The caller has set up the picture. */
export function drawMarks(c: CanvasRenderingContext2D, g: Game, { k, upright, rim }: Frame): void {
  const { net } = g;
  const at = (x: number, z: number, draw: () => void): void => {
    c.save();
    c.translate(x, z);
    upright();
    draw();
    c.restore();
  };
  net.world.supplies.forEach((s, i) => {
    if (!net.supplies[i] || !g.hud.known(s.x, s.z)) return;
    at(s.x, s.z, () => {
      c.fillStyle = s.type ? '#30e090' : '#ffa030';
      c.fillRect(-7, -7, 14, 14);
      c.strokeStyle = '#0a0d10';
      c.lineWidth = 1.5;
      c.strokeRect(-7, -7, 14, 14);
      c.fillStyle = '#0a0d10';
      c.font = '700 12px sans-serif';
      c.textAlign = 'center';
      c.fillText(s.type ? '+' : 'A', 0, 4);
    });
  });
  net.world.commandSites.forEach((s, i) => {
    if (net.sitesDown.includes(i)) return;
    const [x, z] = rim(s.x, s.z);
    at(x, z, () => {
      c.fillStyle = '#0a0d10';
      c.fillRect(-10, -10, 20, 20);
      c.fillStyle = TEAM_CSS[2]!;
      c.fillRect(-8, -8, 16, 16);
      c.fillStyle = '#0a0d10';
      c.fillRect(-3, -3, 6, 6);
    });
  });
  const { hill, last, flags } = net.stage;
  flags?.forEach((f, i) => {
    const [hx, hz] = rim(f.home.x, f.home.z);
    // An empty ring where the flag is missing.
    if (f.by >= 0 || f.lost) at(hx, hz, () => {
      c.beginPath();
      c.arc(0, 0, 7, 0, 7);
      c.lineWidth = 3;
      c.strokeStyle = TEAM_CSS[i]!;
      c.stroke();
    });
    at(...rim(f.x, f.z), () => {
      c.beginPath();
      c.rect(-6, -13, 3, 24);
      c.rect(-3, -13, 15, 11);
      c.lineWidth = 3.5;
      c.strokeStyle = '#0a0d10';
      c.stroke();
      c.fillStyle = TEAM_CSS[i]!;
      c.fill();
    });
  });
  for (const p of last) {
    const [x, z] = rim(p.x, p.z);
    if (x !== p.x || z !== p.z || Math.hypot(x - g.drawn.x, z - g.drawn.z) > MINIMAP) at(x, z, () => {
      c.fillStyle = '#0a0d10';
      c.fillRect(-8, -8, 16, 16);
      c.fillStyle = TEAM_CSS[2]!;
      c.fillRect(-6, -6, 12, 12);
    });
  }
  if (hill) {
    at(hill.x, hill.z, () => {
      c.beginPath();
      c.arc(0, 0, Math.max(7, HILL * k), 0, 7);
      c.fillStyle = 'rgba(255,225,74,.28)';
      c.fill();
      c.lineWidth = 2.5;
      c.strokeStyle = HILL_CSS;
      c.stroke();
    });
    const [x, z] = rim(hill.x, hill.z);
    if (x !== hill.x || z !== hill.z) at(x, z, () => {
      c.fillStyle = '#0a0d10';
      c.fillRect(-9, -9, 18, 18);
      c.fillStyle = HILL_CSS;
      c.fillRect(-7, -7, 14, 14);
    });
  }
  const { exit } = net.world;
  const inner = (x: number, z: number): [number, number] => {
    const m = net.world.half - 26 / k;
    return [Math.max(-m, Math.min(m, x)), Math.max(-m, Math.min(m, z))];
  };
  const sign = (x: number, z: number, text: string, color: string): void => at(...inner(x, z), () => {
    c.font = '800 13px sans-serif';
    c.textAlign = 'center';
    const wide = c.measureText(text).width / 2 + 7;
    c.fillStyle = '#0a0d10';
    c.fillRect(-wide - 2, -13, wide * 2 + 4, 26);
    c.fillStyle = color;
    c.fillRect(-wide, -11, wide * 2, 22);
    c.fillStyle = '#0a0d10';
    c.fillText(text, 0, 5);
  });
  if (exit && g.hud.known(exit.x, exit.z)) sign(exit.x, exit.z, 'EXIT', EXIT_CSS);
  if (exit && g.preview > 0) sign(net.world.spawns[0][0]!.x, net.world.spawns[0][0]!.z, 'YOU', '#f4efe2');
  for (const o of net.contacts) {
    if (Math.hypot(o.x - g.drawn.x, o.z - g.drawn.z) > MINIMAP) continue;
    at(o.x, o.z, () => {
      c.globalAlpha = o.seen ? 1 : 0.55;
      c.fillStyle = TEAM_CSS[o.team]!;
      c.beginPath();
      c.arc(0, 0, o.seen ? 7 : 12, 0, 7);
      c.strokeStyle = '#0a0d10';
      c.lineWidth = o.seen ? 3 : 5.5;
      c.stroke();
      if (o.seen) c.fill();
      else {
        c.strokeStyle = TEAM_CSS[o.team]!;
        c.lineWidth = 3;
        c.stroke();
      }
    });
  }
  for (const p of g.pings) {
    const [x, z] = rim(p.x, p.z);
    at(x, z, () => {
      c.strokeStyle = '#ffe14a';
      c.lineWidth = 3;
      c.beginPath();
      c.arc(0, 0, 6 + ((env.time.value * 16) % 16), 0, 7);
      c.stroke();
    });
  }
  // The strip that a plane is about to shoot at, or would shoot at.
  const strip = (x: number, z: number, dx: number, dz: number, color: string): void => {
    c.save();
    c.translate(x, z);
    c.rotate(-Math.atan2(dx, dz));
    c.fillStyle = c.strokeStyle = color;
    c.lineWidth = 2 / k;
    c.globalAlpha = 0.35;
    c.fillRect(-AIR_WIDE - 2, -AIR_LONG, AIR_WIDE * 2 + 4, AIR_LONG * 2);
    c.globalAlpha = 1;
    c.strokeRect(-AIR_WIDE - 2, -AIR_LONG, AIR_WIDE * 2 + 4, AIR_LONG * 2);
    c.restore();
  };
  for (const o of g.planes) if (o.t < 2 && (o.team === net.team || Math.hypot(o.x - g.drawn.x, o.z - g.drawn.z) < 60)) strip(o.x, o.z, o.dx, o.dz, '#ff4a2e');
  if (g.airUntil > env.time.value && g.airClear) {
    const [ax, az] = [g.rig.look.x - g.drawn.x, g.rig.look.z - g.drawn.z];
    const far = Math.hypot(ax, az) || 1;
    strip(g.rig.look.x, g.rig.look.z, ax / far, az / far, '#ffe14a');
  }
  /** A tank from above, with its gun where it points. */
  const tank = (x: number, z: number, yaw: number, turret: number, color: string, big: boolean): void => {
    c.save();
    c.translate(x, z);
    c.rotate(-yaw);
    const s = (big ? 1.25 : 1) / k;
    c.scale(s, s);
    c.fillStyle = '#0a0d10';
    c.fillRect(-7.5, -10, 15, 20);
    c.fillStyle = color;
    c.fillRect(-5.5, -8, 11, 16);
    c.fillStyle = 'rgba(10,13,16,.45)';
    c.fillRect(-5.5, -8, 2, 16);
    c.fillRect(3.5, -8, 2, 16);
    c.rotate(-turret);
    c.fillStyle = '#0a0d10';
    c.fillRect(-2.5, 0, 5, 19);
    c.beginPath();
    c.arc(0, 0, 5.2, 0, 7);
    c.fill();
    c.fillStyle = color;
    c.fillRect(-1, 0, 2, 17.5);
    c.beginPath();
    c.arc(0, 0, 3.7, 0, 7);
    c.fill();
    c.restore();
  };
  for (const r of net.remotes.values()) {
    if (r.now.team !== net.team) continue;
    const [x, z] = rim(r.now.x, r.now.z);
    tank(x, z, r.now.yaw, r.now.turret, TEAM_CSS[net.team], false);
  }
  if (net.own && g.preview <= 0) tank(g.drawn.x, g.drawn.z, g.drawn.yaw, g.drawn.turret, '#f4efe2', true);
}
