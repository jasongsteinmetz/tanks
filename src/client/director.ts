// Storm, war in the distance and people running for their lives. Everything follows from
// the seed and the match clock, so all players see it at the same moment without any messages.

import * as THREE from 'three/webgpu';
import { MapId } from '../shared/config.ts';
import { hashInt, lerp, Rng, saturate } from '../shared/math.ts';
import type { Path, Road, World } from '../shared/world.ts';
import type { Sound } from './audio.ts';
import { Fleeing } from './fleeing.ts';
import { env } from './gfx/env.ts';
import type { Rig } from './rig.ts';
import { settings } from './settings.ts';
import type { View } from './view.ts';

/** Distance at which things beyond the map are drawn. */
const FAR = 560;

interface Pulse {
  at: number;
  life: number;
  power: number;
  color: readonly [number, number, number];
  angle: number;
}

export type Show = 'lightning' | 'giant' | 'nuke' | 'rockets' | 'blast' | 'flee' | 'birds';

export class Director {
  private readonly view: View;
  private readonly sound: Sound;
  private readonly rig: Rig | null;
  private readonly world: World;
  private readonly onBlast: () => void;
  /** Tells whether a tank stands close to a place. */
  private readonly blocked: (x: number, z: number) => boolean;
  private last: number | null = null;
  private readonly pulses: Pulse[] = [];
  private readonly later: { at: number; run: () => void }[] = [];
  private shockUntil = 0;
  private fleeing: Fleeing | null = null;
  private now = 0;

  constructor(view: View, sound: Sound, rig: Rig | null, world: World, onBlast: () => void, blocked: (x: number, z: number) => boolean = () => false) {
    this.view = view;
    this.sound = sound;
    this.rig = rig;
    this.world = world;
    this.onBlast = onBlast;
    this.blocked = blocked;
    view.spectacle.clear();
    env.flash.value = 0;
  }

  /** Calls `run` for each event of a kind whose moment has just come. */
  private due(kind: number, period: number, spread: number, run: (n: number, r: Rng) => void): void {
    const from = this.last!;
    for (let n = Math.max(0, Math.floor((from - spread) / period)); n * period <= this.now; n++) {
      const r = new Rng(hashInt(this.world.seed + kind * 7919, n));
      const at = n * period + r.range(0, spread) + 4;
      if (at > from && at <= this.now) run(n, r);
    }
  }

  update(time: number, dt: number, camera: THREE.PerspectiveCamera, ruin: number): void {
    this.now = time;
    // After a long gap the missed events are left out.
    if (this.last === null || time - this.last > 3 || time < this.last - 1) this.last = time;
    if (time > this.last) {
      this.due(1, 11, 9, (n, r) => this.lightning(r, n % 3 === 1));
      this.due(2, 10, 5, (_, r) => this.farBlast(r));
      this.due(3, 90, 12, (n, r) => n > 0 && this.nuke(r));
      this.due(4, 29, 14, (_, r) => this.rockets(r));
      this.due(5, 47, 22, (n, r) => this.flee(n, r));
      this.due(6, 37, 24, () => this.birds(camera));
      this.last = time;
    }
    for (let i = this.later.length - 1; i >= 0; i--) {
      if (this.later[i]!.at > env.time.value) continue;
      const [l] = this.later.splice(i, 1);
      l!.run();
    }

    // Light from the sky.
    let power = 0;
    let best = 0;
    for (let i = this.pulses.length - 1; i >= 0; i--) {
      const p = this.pulses[i]!;
      const k = (env.time.value - p.at) / p.life;
      if (k > 1) {
        this.pulses.splice(i, 1);
        continue;
      }
      if (k < 0) continue;
      const v = p.power * Math.min(1, k * 12) * (1 - k) ** 2;
      power += v;
      if (v > best) {
        best = v;
        env.flashColor.value.setRGB(...p.color);
        env.flashDir.value.set(Math.sin(p.angle), 0.35, Math.cos(p.angle)).normalize();
      }
    }
    env.flash.value = settings.calmFlashes ? Math.min(power * 0.3, 0.5) : power;

    // Wind comes in gusts, and in one great push after a blast.
    const shock = saturate((this.shockUntil - env.time.value) / 4);
    const t = env.time.value;
    env.gust.value = 0.5 + 0.3 * Math.sin(t * 0.31) + 0.2 * Math.sin(t * 0.83) + shock * 3;
    if (shock > 0 && this.rig) this.rig.shake(dt * 1.7 * shock);
    env.dark.value = lerp(env.dark.value, ruin, Math.min(1, dt * 0.5));
    if (this.fleeing && !this.fleeing.update(dt, this.blocked)) this.fleeing = null;
    this.view.spectacle.update();
  }

  /** Starts something at once, for the test page. */
  show(what: Show, camera: THREE.PerspectiveCamera): void {
    const r = new Rng((Math.random() * 1e9) | 0);
    // Put it where the camera looks, so that it is seen.
    const e = camera.matrixWorld.elements;
    const angle = Math.atan2(-e[8]!, -e[10]!);
    if (what === 'lightning') this.lightning(r, false, angle);
    else if (what === 'giant') this.lightning(r, true, angle);
    else if (what === 'nuke') this.nuke(r, angle);
    else if (what === 'rockets') this.rockets(r, angle);
    else if (what === 'blast') this.farBlast(r, angle);
    else if (what === 'flee') this.flee(r.int(2), r, camera);
    else this.birds(camera);
  }

  private wait(seconds: number, run: () => void): void {
    this.later.push({ at: env.time.value + seconds, run });
  }

  private pulse(power: number, life: number, angle: number, color: readonly [number, number, number], wait = 0): void {
    this.pulses.push({ at: env.time.value + wait, life, power, angle, color });
  }

  private place(angle: number, d = FAR): [number, number] {
    return [Math.sin(angle) * d, Math.cos(angle) * d];
  }

  private lightning(r: Rng, giant: boolean, angle = r.range(0, 6.28)): void {
    const far = r.range(250, 2300);
    const power = lerp(1.5, 0.7, far / 2300);
    const blue = [0.72, 0.84, 1] as const;
    const [x, z] = this.place(angle);
    this.pulse(power, 0.22, angle, blue);
    if (!settings.calmFlashes) {
      this.pulse(power * 0.8, 0.16, angle, blue, r.range(0.1, 0.18));
      this.pulse(power * 1.1, 0.55, angle, blue, r.range(0.26, 0.4));
    }
    if (r.chance(0.65)) this.view.spectacle.strike(x, z, r);
    if (giant) {
      const a = angle + r.range(-0.3, 0.3);
      const [gx, gz] = this.place(a, FAR - 40);
      this.view.spectacle.showGiant(gx, gz, a + Math.PI + r.range(-0.7, 0.7), 1.2);
    }
    const near = far < 900;
    this.sound.distant(near ? 'thunder' : 'thunderfar', angle, lerp(1.15, 0.45, far / 2300), Math.min(far / 340, 6), r.range(0.85, 1.1));
    if (near && this.rig) this.wait(far / 340, () => this.rig!.shake(0.18));
  }

  private farBlast(r: Rng, angle = r.range(0, 6.28)): void {
    const far = r.range(700, 2400);
    const [x, z] = this.place(angle);
    const size = r.range(45, 120);
    this.view.spectacle.glow(x, r.range(2, 26), z, size, r.range(1, 2.4), [3.4, 1.35, 0.4]);
    this.pulse(0.16 * (size / 80), 0.7, angle, [1, 0.55, 0.25]);
    this.sound.distant('blastfar', angle, lerp(0.85, 0.3, far / 2400), far / 340, r.range(0.75, 1.15));
  }

  /** The greatest thing that happens beyond the map: a nuclear blast, or bombers over the next town. */
  private nuke(r: Rng, angle = r.range(0, 6.28)): void {
    if (this.world.map === MapId.Village) return this.bombing(r, angle);
    const [x, z] = this.place(angle, FAR + 40);
    const delay = 6.5;
    this.view.spectacle.mushroom(x, z);
    this.view.spectacle.glow(x, 40, z, 420, 6, [9, 6.6, 4.2], 0.8);
    this.pulse(4.6, 3.4, angle, [1, 0.9, 0.74]);
    this.pulse(1.1, 14, angle, [1, 0.5, 0.22]);
    this.onBlast();
    this.wait(delay, () => {
      this.shockUntil = env.time.value + 4;
      this.rig?.shake(0.8);
      this.onBlast();
      // A wall of dust and water runs through the streets.
      const eye = env.camera.value;
      this.view.effects.shockFront(eye.x, eye.z, -Math.sin(angle), -Math.cos(angle));
    });
    this.sound.distant('nuke', angle, 1.5, delay - 0.05);
  }

  /** Rows of bombs walk along the horizon and light the clouds from below. */
  private bombing(r: Rng, angle: number): void {
    const way = r.chance(0.5) ? 1 : -1;
    const n = 26;
    for (let i = 0; i < n; i++) {
      this.wait(i * 0.24 + r.range(0, 0.2), () => {
        const a = angle + way * (i / n - 0.5) * 0.9 + r.range(-0.03, 0.03);
        const [x, z] = this.place(a, FAR + r.range(-20, 60));
        const size = r.range(60, 130);
        this.view.spectacle.glow(x, r.range(4, 18), z, size, r.range(1.4, 3), [3.8, 1.7, 0.55]);
        this.pulse(0.3 * (size / 90), 0.5, a, [1, 0.62, 0.3]);
        if (i % 3 === 0) this.sound.distant('blastfar', a, r.range(0.8, 1.15), 2.6, r.range(0.7, 1));
        if (i % 4 === 0) this.wait(2.6, () => this.rig?.shake(0.16));
      });
    }
    this.sound.distant('bombers', angle, 0.55, 0);
    // The town burns on for a while.
    this.wait(5, () => {
      const [x, z] = this.place(angle, FAR + 40);
      this.view.spectacle.glow(x, 14, z, 210, 24, [1.5, 0.52, 0.13], 0.9);
      this.pulse(0.22, 20, angle, [1, 0.45, 0.18]);
    });
  }

  private rockets(r: Rng, from = r.range(0, 6.28)): void {
    const to = from + r.range(1.1, 2.3) * (r.chance(0.5) ? 1 : -1);
    const n = 3 + r.int(4);
    const life = r.range(5, 7);
    for (let i = 0; i < n; i++) {
      this.wait(i * r.range(0.35, 0.7), () => {
        const [ax, az] = this.place(from + r.range(-0.05, 0.05), 430);
        const [bx, bz] = this.place(to + r.range(-0.12, 0.12), 470);
        const sag = 5.5;
        const v = new THREE.Vector3((bx - ax) / life, sag * life, (bz - az) / life);
        this.view.spectacle.rocket(new THREE.Vector3(ax, 6, az), v, sag, life);
        this.view.spectacle.glow(ax, 8, az, 34, 0.9, [3, 1.8, 0.8]);
        this.sound.distant('rocket', from, 0.35, 1);
        this.wait(life, () => {
          this.view.spectacle.glow(bx, 10, bz, 90, 1.6, [3.6, 1.5, 0.45]);
          this.pulse(0.14, 0.6, to, [1, 0.6, 0.3]);
          this.sound.distant('blastfar', to, 0.6, 1.3, 1.1);
        });
      });
    }
  }

  private flee(n: number, r: Rng, camera?: THREE.PerspectiveCamera): void {
    this.fleeing?.end();
    const at = camera?.position;
    let ways: (Road | Path)[];
    if (this.world.map === MapId.Village) {
      ways = this.world.paths.filter((p) => p.surface === 'cobble');
      if (at) ways = ways.filter((p) => 'points' in p && p.points.some(([x, z]) => Math.hypot(x - at.x, z - at.z) < 25));
    } else {
      ways = this.world.roads.filter((o) => o.half >= 7);
      if (at) ways = ways.filter((o) => 'at' in o && Math.abs((o.vertical ? at.x : at.z) - o.at) < 25);
    }
    const way = ways[r.int(Math.max(1, ways.length))];
    const [even, odd] = this.world.map === MapId.Village ? (['oldcar', 'lorry'] as const) : (['car', 'police'] as const);
    if (way) this.fleeing = new Fleeing(this.view, this.sound, this.world, way, n % 2 === 0 ? even : odd, r, at);
  }

  private birds(camera: THREE.PerspectiveCamera): void {
    const { x, y, z } = camera.position;
    // They cross the part of the sky that the player looks at.
    const e = camera.matrixWorld.elements;
    const a = Math.atan2(-e[8]!, -e[10]!) + (Math.random() - 0.5) * 1.3;
    const d = 32 + Math.random() * 25;
    const go = a + (Math.random() < 0.5 ? 1 : -1) * (1.7 + Math.random() * 0.6);
    this.view.spectacle.flock(x + Math.sin(a) * d, y + 5 + Math.random() * 8, z + Math.cos(a) * d, Math.sin(go) * 10, Math.cos(go) * 10, 12 + ((Math.random() * 12) | 0));
  }

  /** Birds nearby take off when a gun fires. */
  startle(x: number, y: number, z: number): void {
    if (Math.random() > 0.3) return;
    const a = Math.random() * 6.28;
    this.view.spectacle.flock(x + Math.sin(a) * 22, y + 7, z + Math.cos(a) * 22, Math.sin(a) * 11, Math.cos(a) * 11, 8 + ((Math.random() * 8) | 0));
  }

  close(): void {
    this.fleeing?.end();
    this.fleeing = null;
    this.view.spectacle.clear();
    env.flash.value = 0;
  }
}

