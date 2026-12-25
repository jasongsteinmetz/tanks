// Drives a tank without a person, through the same controls. For automated test matches.

import { Shell, SHELLS, SPECS } from '../shared/config.ts';
import { clamp, wrapAngle } from '../shared/math.ts';
import { Nav, type Point } from '../shared/nav.ts';
import type { Game } from './game.ts';
import type { Input } from './input.ts';

export class Autopilot {
  private readonly game: Game;
  private readonly input: Input;
  private readonly nav: Nav;
  private path: Point[] = [];
  private goal = -1;
  private planAt = 0;
  private slowSince = 0;
  private backUntil = 0;
  private turnSide = 1;
  shots = 0;

  constructor(game: Game, input: Input) {
    this.game = game;
    this.input = input;
    this.nav = new Nav(game.net.world);
  }

  /** Call about ten times a second. */
  step(now: number): void {
    const { game, input } = this;
    const { net, rig } = game;
    const own = net.own;
    for (const k of ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyE', 'KeyF', 'Fire', 'ShiftLeft', 'Space']) input.hold(k, false);
    if (!own || game.over || game.paused) return;
    const b = own.body;
    const eye = { x: b.x, y: b.y + 2.6, z: b.z };

    // The nearest enemy with a free line of fire.
    let foe: { x: number; y: number; z: number; d: number; cls: number; vx: number; vz: number } | null = null;
    for (const r of net.remotes.values()) {
      const v = r.now;
      if (v.team === net.team || v.cloak > 0.7) continue;
      const y = v.y + SPECS[v.cls]!.hullH * 0.75;
      const d = Math.hypot(v.x - b.x, v.z - b.z);
      if (d > 170 || (foe && d > foe.d)) continue;
      const len = Math.hypot(v.x - eye.x, y - eye.y, v.z - eye.z);
      if (net.world.raycast(eye.x, eye.y, eye.z, (v.x - eye.x) / len, (y - eye.y) / len, (v.z - eye.z) / len, len - 3)) continue;
      foe = { x: v.x, y, z: v.z, d, cls: v.cls, vx: Math.sin(v.yaw) * v.v, vz: Math.cos(v.yaw) * v.v };
    }
    const type = own.arms.ap > 0 ? Shell.Ap : Shell.He;
    input.he = type === Shell.He;
    if (foe) {
      const lead = foe.d / SHELLS[type]!.speed;
      const tx = foe.x + foe.vx * lead;
      const tz = foe.z + foe.vz * lead;
      const from = game.view.stage.camera.position;
      const flat = Math.hypot(tx - from.x, tz - from.z);
      rig.yaw = Math.atan2(tx - from.x, tz - from.z);
      rig.pitch = clamp(Math.atan2(foe.y - from.y, flat), -0.5, 0.4);
      const miss = Math.hypot(game.gunPoint.x - tx, game.gunPoint.z - tz);
      if (own.arms.reload <= 0 && miss < 2.6) {
        input.hold('Fire', true);
        this.shots++;
      } else if (foe.d < 45) input.hold('Space', true);
      if (own.hp < 380 && own.arms.smoke > 0 && Math.random() < 0.02) input.hold('KeyF', true);
    } else {
      rig.yaw += wrapAngle(b.yaw - rig.yaw) * 0.1;
      rig.pitch = -0.04;
      if (own.body.parts && Math.abs(b.v) < 0.4 && own.hp < 900) {
        input.hold('KeyE', true);
        return;
      }
    }

    // Drive to the nearest living command tank and stop to fight.
    const { exit } = net.world;
    const { hill, flags } = net.stage;
    const other = flags?.[net.team === 0 ? 1 : 0];
    const sites = exit ? [exit] : other ? [other.seat === net.start.you ? flags![net.team as 0 | 1]!.home : other] : hill ? [hill] : net.world.commandSites;
    let goal = -1;
    let best = Infinity;
    sites.forEach((s, i) => {
      const d = Math.hypot(s.x - b.x, s.z - b.z);
      if ((net.start.goal !== 0 || !net.sitesDown.includes(i)) && d < best) [best, goal] = [d, i];
    });
    if (goal < 0) return;
    if (goal !== this.goal || now > this.planAt) {
      this.goal = goal;
      this.planAt = now + 6000;
      this.nav.rebuild(b.x, b.z, 60);
      this.path = this.nav.path(b.x, b.z, sites[goal]!.x, sites[goal]!.z);
    }
    if (now < this.backUntil) {
      input.hold('KeyS', true);
      input.hold(this.turnSide > 0 ? 'KeyA' : 'KeyD', true);
      return;
    }
    const hold = foe && foe.d < 95 && own.arms.reload > 0.4;
    while (this.path.length > 1 && Math.hypot(this.path[0]!.x - b.x, this.path[0]!.z - b.z) < 7) this.path.shift();
    const p = this.path[0];
    if (!p || (best < 26 && foe)) return;
    const turn = wrapAngle(Math.atan2(p.x - b.x, p.z - b.z) - b.yaw);
    if (Math.abs(turn) > 0.1) input.hold(turn > 0 ? 'KeyA' : 'KeyD', true);
    if (Math.abs(turn) < 0.9 && !hold) {
      input.hold('KeyW', true);
      if (Math.abs(b.v) > 0.8) this.slowSince = now;
      else if (now - this.slowSince > 2200) {
        this.backUntil = now + 1500;
        this.slowSince = now + 1500;
        this.turnSide = Math.random() < 0.5 ? 1 : -1;
        this.planAt = 0;
      }
    } else this.slowSince = now;
  }
}
