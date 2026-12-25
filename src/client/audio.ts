// Plays the sounds: shots and blasts in space, engines, weather, the inside of the tank and music.

import type * as THREE from 'three/webgpu';
import { Outcome } from '../shared/ballistics.ts';
import { MapId, modern, Part, Shell, SPECS, TankClass, Team } from '../shared/config.ts';
import { clamp, lerp, saturate } from '../shared/math.ts';
import { Flag } from '../shared/protocol.ts';
import { rainIn, Weather } from '../shared/sky.ts';
import { Kind, type World } from '../shared/world.ts';
import type { Actor } from './actors.ts';
import type { Game } from './game.ts';
import { onChange, settings } from './settings.ts';
import { RATE, type Wave } from './synth.ts';

/** Clips made from recordings by tools/sounds.mjs. A number at the end marks another take of the same sound. */
const CLIPS = import.meta.glob<string>('./sounds/*.mp3', { eager: true, query: '?url', import: 'default' });
/** Engine speeds, in turns per minute, at which the two engine clips were built. */
const IDLE = 620;
const HIGH = 1500;

const MAX_VOICES = 44;
const SPEED_OF_SOUND = 340;

interface Loop {
  src: AudioBufferSourceNode;
  gain: GainNode;
  cut: BiquadFilterNode;
  pan: PannerNode | null;
}

interface TankVoice {
  engine: Loop;
  tracks: Loop;
  whine: Loop | null;
  nextTalk: number;
  heard: number;
}

/** How loud the wind is. The desert is never quiet. */
const gusty = ({ map, sky }: World): number => (sky.weather === Weather.Dust ? 3.2 : map === MapId.Desert ? 1.9 : sky.weather === Weather.Fog ? 0.5 : 1);

export class Sound {
  private ctx: AudioContext | null = null;
  private readonly waves = new Map<string, Wave>();
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly takes = new Map<string, AudioBuffer[]>();
  private readonly last = new Map<string, number>();
  /** Recorded clips that are not ready yet, for automated checks. */
  waiting = Object.keys(CLIPS).length;
  private master!: GainNode;
  /** The last step before the speakers. */
  out!: AudioNode;
  /** Sounds from outside, which the hull muffles while the player looks through the sight. */
  private world!: GainNode;
  private hull!: BiquadFilterNode;
  private inside!: GainNode;
  private score!: GainNode;
  private readonly loops = new Map<string, Loop>();
  private readonly tanks = new Map<number, TankVoice>();
  private readonly stems = new Map<string, GainNode>();
  private voices = 0;
  private tension = 0;
  private spike = 0;
  private nextBeat = 0;
  private nextWarn = 0;
  private nextCreak = 0;
  private readonly alarms: { loop: Loop; until: number }[] = [];
  /** Only modern cities have car alarms and air-raid sirens. */
  private map: MapId = MapId.Village;
  private x = 0;
  private y = 0;
  private z = 0;
  /** Counts the sounds played, for automated checks. */
  readonly played: Record<string, number> = {};

  constructor(silent = false) {
    if (silent) return;
    const worker = new Worker(new URL('./synth.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ name: string; wave: Wave | null }>) => {
      if (!e.data.wave) worker.terminate();
      else this.waves.set(e.data.name, e.data.wave);
    };
    const start = (): void => this.open();
    addEventListener('pointerdown', start);
    // For a finger, the browser counts only the end of a touch.
    addEventListener('pointerup', start);
    addEventListener('keydown', start);
    onChange(() => this.volumes());
  }

  /** Browsers allow sound only after the player has clicked or pressed something. */
  private open(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
    } catch {
      return;
    }
    const c = this.ctx;
    const press = c.createDynamicsCompressor();
    press.threshold.value = -9;
    press.ratio.value = 3;
    press.attack.value = 0.002;
    press.release.value = 0.22;
    this.master = c.createGain();
    this.world = c.createGain();
    this.inside = c.createGain();
    this.score = c.createGain();
    this.hull = c.createBiquadFilter();
    this.hull.type = 'lowpass';
    this.hull.frequency.value = 20000;
    this.world.connect(this.hull).connect(this.master);
    this.inside.connect(this.master);
    this.score.connect(this.master);
    // Loud moments bend towards a ceiling. Without it they would be cut off and crackle.
    const half = c.createGain();
    half.gain.value = 0.5;
    const ceiling = c.createWaveShaper();
    const curve = new Float32Array(2049);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / 1024 - 1) * 2;
      const over = Math.max(0, Math.abs(x) - 0.6);
      curve[i] = Math.sign(x) * (Math.min(Math.abs(x), 0.6) + 0.36 * Math.tanh(over / 0.36));
    }
    ceiling.curve = curve;
    ceiling.oversample = '2x';
    this.master.connect(press).connect(half).connect(ceiling).connect(c.destination);
    this.out = ceiling;
    this.volumes();
    for (const [path, url] of Object.entries(CLIPS)) void this.load(/(\w+?)\d*\.mp3$/.exec(path)![1]!, url);
  }

  private async load(name: string, url: string): Promise<void> {
    try {
      const file = await (await fetch(url)).arrayBuffer();
      const b = await this.ctx!.decodeAudioData(file);
      this.takes.set(name, [...(this.takes.get(name) ?? []), b]);
      this.waiting--;
    } catch (e) {
      console.warn(`Sound ${name} did not load`, e);
    }
  }

  private volumes(): void {
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(settings.volume, this.ctx.currentTime, 0.05);
    this.score.gain.setTargetAtTime(settings.music * 0.55, this.ctx.currentTime, 0.05);
  }

  private buffer(name: string): AudioBuffer | null {
    const takes = this.takes.get(name);
    if (takes) {
      // Never the same take twice in a row.
      let i = Math.floor(Math.random() * takes.length);
      if (i === this.last.get(name)) i = (i + 1) % takes.length;
      this.last.set(name, i);
      return takes[i]!;
    }
    let b = this.buffers.get(name);
    if (b) return b;
    const w = this.waves.get(name);
    if (!w || !this.ctx) return null;
    b = this.ctx.createBuffer(1, w.length, RATE);
    b.copyToChannel(w as Float32Array<ArrayBuffer>, 0);
    this.buffers.set(name, b);
    this.waves.delete(name);
    return b;
  }

  private panner(x: number, y: number, z: number): PannerNode {
    const p = this.ctx!.createPanner();
    p.panningModel = 'equalpower';
    p.distanceModel = 'linear';
    // Distance is handled below, so the panner only turns the sound towards its place.
    p.rolloffFactor = 0;
    p.positionX.value = x;
    p.positionY.value = y;
    p.positionZ.value = z;
    return p;
  }

  /** Plays a sound at a place. Far sounds arrive later, quieter and duller. */
  play(name: string, x: number, y: number, z: number, gain = 1, rate = 1, wait = 0): void {
    this.played[name] = (this.played[name] ?? 0) + 1;
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const d = Math.hypot(x - this.x, y - this.y, z - this.z);
    const loud = gain / (1 + (d / 26) ** 1.35);
    if (loud < 0.012 || (this.voices > MAX_VOICES && loud < 0.4)) return;
    const b = this.buffer(name);
    if (!b) return;
    const s = c.createBufferSource();
    s.buffer = b;
    s.playbackRate.value = rate * (0.95 + Math.random() * 0.1);
    const g = c.createGain();
    g.gain.value = loud;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = clamp(19000 / (1 + d / 34), 240, 19000);
    s.connect(f).connect(g).connect(this.panner(x, y, z)).connect(this.world);
    this.voices++;
    s.onended = () => {
      this.voices--;
      g.disconnect();
    };
    s.start(c.currentTime + wait + Math.min(d / SPEED_OF_SOUND, 2.5));
  }

  /** Plays a sound inside the tank or in the menus. */
  ui(name: string, gain = 0.6, wait = 0, rate = 1): void {
    this.played[name] = (this.played[name] ?? 0) + 1;
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const b = this.buffer(name);
    if (!b) return;
    const s = c.createBufferSource();
    s.buffer = b;
    s.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = gain;
    s.connect(g).connect(this.inside);
    s.onended = () => g.disconnect();
    s.start(c.currentTime + wait);
  }

  private startLoop(name: string, to: AudioNode, at: readonly [number, number, number] | null): Loop | null {
    const c = this.ctx;
    const b = this.buffer(name);
    if (!c || !b) return null;
    const src = c.createBufferSource();
    src.buffer = b;
    src.loop = true;
    const gain = c.createGain();
    gain.gain.value = 0;
    const cut = c.createBiquadFilter();
    cut.type = 'lowpass';
    cut.frequency.value = 18000;
    const pan = at ? this.panner(...at) : null;
    src.connect(cut).connect(gain);
    if (pan) gain.connect(pan).connect(to);
    else gain.connect(to);
    src.start(0, Math.random() * b.duration);
    return { src, gain, cut, pan };
  }

  private stop(l: Loop | null): void {
    if (!l || !this.ctx) return;
    const t = this.ctx.currentTime;
    l.gain.gain.setTargetAtTime(0, t, 0.08);
    l.src.stop(t + 0.5);
    l.src.onended = () => (l.pan ?? l.gain).disconnect();
  }

  /** Keeps a named loop running at a loudness, speed and dullness. */
  private hold(name: string, sample: string, to: AudioNode, gain: number, rate = 1, cut = 18000, at: readonly [number, number, number] | null = null): void {
    let l = this.loops.get(name);
    if (!l) {
      if (gain < 0.004) return;
      const made = this.startLoop(sample, to, at);
      if (!made) return;
      this.loops.set(name, (l = made));
    }
    this.tune(l, gain, rate, cut, at);
  }

  private tune(l: Loop, gain: number, rate: number, cut: number, at: readonly [number, number, number] | null): void {
    const t = this.ctx!.currentTime;
    l.gain.gain.setTargetAtTime(gain, t, 0.06);
    l.src.playbackRate.setTargetAtTime(rate, t, 0.07);
    l.cut.frequency.setTargetAtTime(cut, t, 0.08);
    if (l.pan && at) {
      l.pan.positionX.setTargetAtTime(at[0], t, 0.03);
      l.pan.positionY.setTargetAtTime(at[1], t, 0.03);
      l.pan.positionZ.setTargetAtTime(at[2], t, 0.03);
    }
  }

  // ---- weapons and destruction ----

  gun(cls: number, x: number, y: number, z: number): void {
    const near = Math.hypot(x - this.x, y - this.y, z - this.z) < 110;
    const name = cls === TankClass.Hound ? 'gunsmall' : cls === TankClass.Command || cls === TankClass.Sleeper ? 'gunbig' : 'gun';
    this.play(near ? name : 'gunfar', x, y, z, near ? 1.5 : 2.6);
    this.spike = Math.min(1, this.spike + 0.35);
  }

  ownGun(inSight: boolean): void {
    this.ui('gun', inSight ? 0.8 : 1.15);
    if (inSight) this.ui('breech', 0.55, 0.05);
    this.spike = 1;
  }

  /** The loader's work, stretched to the time the gun really needs. */
  reload(seconds: number, type: Shell): void {
    this.ui('reload', 0.5, Math.max(0, seconds - 2.75), type === Shell.He ? 0.94 : 1);
  }

  armour(outcome: Outcome, x: number, y: number, z: number, own: boolean): void {
    const name = outcome === Outcome.Ricochet ? 'ricochet' : outcome === Outcome.NoPen ? 'nopen' : outcome === Outcome.Splash ? 'clang' : 'pen';
    if (own) this.ui(name, outcome === Outcome.Splash ? 0.5 : 1);
    else this.play(name, x, y, z, 1.3);
    if (own) this.spike = 1;
  }

  blast(size: number, x: number, y: number, z: number): void {
    const d = Math.hypot(x - this.x, y - this.y, z - this.z);
    this.play(d > 130 ? 'blastfar' : size > 1.4 ? 'blastbig' : size > 0.7 ? 'blast' : 'blastsmall', x, y, z, 1.2 + size * 0.5);
  }

  mg(own: boolean, x: number, y: number, z: number): void {
    if (own) this.ui('mg', 0.34, 0, 0.96 + Math.random() * 0.08);
    else this.play('mg', x, y, z, 0.7);
  }

  broke(kind: number, x: number, y: number, z: number): void {
    const desert = this.map === MapId.Desert;
    if (desert && kind === Kind.Fence) {
      // Barbed wire snaps and rattles.
      this.play('clatter', x, y, z, 0.5, 1.5);
      this.play('ricochet', x, y, z, 0.2, 0.7, 0.05);
      return;
    }
    if (this.map === MapId.Rothenburg && kind === Kind.Container) {
      // The town wall comes down as loose stone.
      this.play('brick', x, y, z, 1.2, 0.8);
      return;
    }
    if (!modern(this.map) && !(desert && (kind === Kind.Barrier || kind === Kind.Sign)) && this.brokeRural(kind, x, y, z)) return;
    const name = kind === Kind.Glass || kind === Kind.Shelter ? 'glass'
      : kind === Kind.Brick || kind === Kind.Column || kind === Kind.Barrier ? 'brick'
      : kind === Kind.Tree || kind === Kind.Fence ? 'wood'
      : kind === Kind.Car || kind === Kind.Van || kind === Kind.Humvee || kind === Kind.Bus || kind === Kind.Tram ? 'car' : 'metal';
    this.play(name, x, y, z, 0.9);
    if ((kind === Kind.Car || kind === Kind.Van) && !desert && Math.random() < 0.3 && this.alarms.length < 3 && this.ctx) {
      const loop = this.startLoop('alarm', this.world, [x, y, z]);
      if (loop) this.alarms.push({ loop, until: this.ctx.currentTime + 5 + Math.random() * 5 });
    }
  }

  /** Wheels of a streetcar on its rails. */
  tram(i: number, x: number, y: number, z: number, v: number): void {
    if (!this.ctx) return;
    const d = Math.hypot(x - this.x, y - this.y, z - this.z);
    this.hold(`tram${i}`, 'clatter', this.world, v > 0.1 && d < 160 ? (0.25 + v * 0.07) / (1 + (d / 18) ** 1.35) : 0, 0.35 + v * 0.05, 1500, [x, y, z]);
  }

  /** The foot gong of a streetcar. */
  gong(x: number, y: number, z: number, strokes: number): void {
    for (let i = 0; i < strokes; i++) this.play('bell', x, y, z, 0.7, 4.2, i * 0.28);
  }

  /** Things of the village are made of wood, straw and sand. Returns false for all others. */
  private brokeRural(kind: number, x: number, y: number, z: number): boolean {
    const v = 0.93 + Math.random() * 0.14;
    switch (kind) {
      case Kind.Plank:
        this.play('wood', x, y, z, 1, 0.85 * v);
        this.play('creak', x, y, z, 0.35, 1.3 * v);
        return true;
      case Kind.Cart:
        this.play('wood', x, y, z, 0.9, 1.1 * v);
        this.play('clatter', x, y, z, 0.35, 0.9 * v, 0.12);
        return true;
      case Kind.Shelter:
      case Kind.Barrier:
      case Kind.Fence:
        this.play('wood', x, y, z, 0.8, 1.2 * v);
        return true;
      case Kind.Signal:
        // A telegraph pole snaps, and its wires whip away.
        this.play('wood', x, y, z, 1, 0.75 * v);
        this.play('ricochet', x, y + 5, z, 0.25, 0.6 * v, 0.1);
        return true;
      case Kind.Hay:
        this.play('smoke', x, y, z, 0.4, 0.8 * v);
        return true;
      case Kind.Sandbag:
        this.play('impact', x, y, z, 0.7, 0.7 * v);
        return true;
      case Kind.Hedgehog:
        this.play('clang', x, y, z, 1, 0.8 * v);
        return true;
      case Kind.Pump:
        this.play('metal', x, y, z, 0.8, 1.3 * v);
        this.play('clang', x, y, z, 0.4, 1.4 * v, 0.15);
        return true;
      case Kind.Car:
      case Kind.Van:
        this.play('car', x, y, z, 0.9, 0.85 * v);
        return true;
      default:
        return false;
    }
  }

  /** The tower comes down, and its bells ring for the last time. */
  steeple(x: number, y: number, z: number): void {
    for (const [wait, rate, gain] of [[0.1, 1, 2], [0.6, 1.33, 1.5], [1, 0.8, 2], [1.9, 1.12, 1.8], [3.4, 0.74, 2.6], [3.7, 1.4, 2]] as const) this.play('bell', x, y, z, gain, rate, wait);
    this.play('collapse', x, y * 0.4, z, 1.6, 0.85, 3.3);
  }

  // ---- far away ----

  /** Something loud beyond the city, heard after a delay. `angle` is its direction. */
  distant(name: string, angle: number, gain: number, wait: number, rate = 1): void {
    this.played[name] = (this.played[name] ?? 0) + 1;
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const b = this.buffer(name);
    if (!b) return;
    const s = c.createBufferSource();
    s.buffer = b;
    s.playbackRate.value = rate;
    const g = c.createGain();
    g.gain.value = gain;
    s.connect(g).connect(this.panner(this.x + Math.sin(angle) * 60, this.y + 15, this.z + Math.cos(angle) * 60)).connect(this.world);
    s.onended = () => g.disconnect();
    s.start(c.currentTime + wait);
  }

  /** The cannon of the plane, or the guns in its wings, heard once its sound has come all the way. */
  cannon(angle: number, dist: number, wing = false): void {
    this.distant(wing ? 'fifties' : 'gatling', angle, 1.5, Math.min(dist / SPEED_OF_SOUND, 2.2));
    this.spike = 1;
  }

  /** The plane passes: its place, and how fast it moves along the ground. */
  plane(x: number, y: number, z: number, vx: number, vz: number, propeller = false): void {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const d = Math.hypot(x - this.x, y - this.y, z - this.z) || 1;
    // It is heard where it was a moment ago, higher while it comes and lower once it leaves.
    const late = Math.min(d / SPEED_OF_SOUND, 2);
    const [hx, hz] = [x - vx * late, z - vz * late];
    const far = Math.hypot(hx - this.x, y - this.y, hz - this.z) || 1;
    const leaving = ((hx - this.x) * vx + (hz - this.z) * vz) / far;
    const rate = clamp(1 / (1 + leaving / SPEED_OF_SOUND), 0.65, 1.9);
    this.hold('plane', propeller ? 'radial' : 'turbofan', this.world, 1.5 / (1 + (far / 95) ** 1.6), rate, clamp(16000 / (1 + far / 120), 500, 16000), [hx, y, hz]);
  }

  planeGone(): void {
    this.stop(this.loops.get('plane') ?? null);
    this.loops.delete('plane');
  }

  // ---- every frame ----

  frame(dt: number, camera: THREE.PerspectiveCamera, g: Game, own: Actor | null): void {
    this.map = g.net.world.map;
    const c = this.ctx;
    ({ x: this.x, y: this.y, z: this.z } = camera.position);
    if (!c || c.state !== 'running') return;
    const now = c.currentTime;
    this.listen(camera);
    const { rig, net } = g;
    const deep = rig.blend;
    this.hull.frequency.setTargetAtTime(lerp(20000, 750, deep), now, 0.05);
    this.world.gain.setTargetAtTime(lerp(1, 0.62, deep), now, 0.05);

    const open = g.view.rain.open.value;
    const rain = rainIn(g.net.world.sky);
    this.hold('rain', 'rain', this.world, 0.42 * rain * (0.35 + 0.65 * open));
    this.hold('patter', 'rain', this.inside, own ? 0.35 * rain * deep : 0, 0.7, 1300);
    this.hold('wind', 'wind', this.world, (0.06 + 0.08 * open) * gusty(g.net.world));
    const sirenAt = now * 0.05;
    this.hold('siren', 'siren', this.world, !modern(this.map) ? 0 : 0.05 + 0.05 * Math.sin(now * 0.21), 1, 700, [this.x + Math.sin(sirenAt) * 50, this.y + 8, this.z + Math.cos(sirenAt) * 50]);
    const fire = g.view.effects.nearestFire(this.x, this.y, this.z);
    this.hold('fire', 'fire', this.world, fire ? 0.75 / (1 + (fire.d / 9) ** 1.5) : 0, 1, 9000, fire ? [fire.x, fire.y, fire.z] : [0, 0, 0]);

    this.ownTank(now, g, own, deep);
    this.others(now, g);
    for (let i = this.alarms.length - 1; i >= 0; i--) {
      const a = this.alarms[i]!;
      const p = a.loop.pan!;
      const d = Math.hypot(p.positionX.value - this.x, p.positionZ.value - this.z);
      a.loop.gain.gain.setTargetAtTime(0.3 / (1 + (d / 18) ** 1.4), now, 0.05);
      if (now < a.until) continue;
      this.stop(a.loop);
      this.alarms.splice(i, 1);
    }

    // Music follows the danger.
    this.spike = Math.max(0, this.spike - dt * 0.09);
    let threat = 0;
    for (const r of net.remotes.values()) {
      if (r.now.team === net.team || r.now.flags & Flag.Dormant || r.now.cloak > 0.6) continue;
      const d = Math.hypot(r.now.x - g.drawn.x, r.now.z - g.drawn.z);
      threat = Math.max(threat, saturate(1.25 - d / 150) * (r.now.cls === TankClass.Command ? 1 : 0.75));
    }
    const goal = saturate(Math.max(threat * 0.75, this.spike) + net.destroyed * 0.05);
    this.tension = lerp(this.tension, g.over ? 0.1 : goal, Math.min(1, dt * (goal > this.tension ? 0.9 : 0.16)));
    this.music(this.tension);
  }

  /** Quiet city and slow chords behind the menus. */
  menu(camera: THREE.PerspectiveCamera, world: World): void {
    const { map } = world;
    this.map = map;
    const c = this.ctx;
    ({ x: this.x, y: this.y, z: this.z } = camera.position);
    if (!c || c.state !== 'running') return;
    this.listen(camera);
    this.hull.frequency.setTargetAtTime(20000, c.currentTime, 0.1);
    this.world.gain.setTargetAtTime(0.75, c.currentTime, 0.1);
    this.hold('rain', 'rain', this.world, 0.42 * rainIn(world.sky));
    this.hold('wind', 'wind', this.world, 0.12 * gusty(world));
    this.hold('siren', 'siren', this.world, !modern(map) ? 0 : 0.05, 1, 700, [this.x + 40, this.y, this.z + 30]);
    this.music(0.12);
  }

  private listen(camera: THREE.PerspectiveCamera): void {
    const l = this.ctx!.listener;
    const e = camera.matrixWorld.elements;
    if (l.positionX) {
      l.positionX.value = this.x;
      l.positionY.value = this.y;
      l.positionZ.value = this.z;
      l.forwardX.value = -e[8]!;
      l.forwardY.value = -e[9]!;
      l.forwardZ.value = -e[10]!;
      l.upX.value = e[4]!;
      l.upY.value = e[5]!;
      l.upZ.value = e[6]!;
    } else {
      // Firefox only has the older functions.
      l.setPosition(this.x, this.y, this.z);
      l.setOrientation(-e[8]!, -e[9]!, -e[10]!, e[4]!, e[5]!, e[6]!);
    }
  }

  private ownTank(now: number, g: Game, own: Actor | null, deep: number): void {
    const o = g.net.own;
    const on = own && o ? 1 : 0;
    const v = Math.abs(o?.body.v ?? 0);
    const w = Math.abs(own?.w ?? 0);
    const load = own?.load ?? 0;
    const sick = o && o.body.parts & Part.Engine ? 0.8 + 0.12 * Math.sin(now * 17) : 1;
    const hot = o?.body.hot ? 0.9 : 1;
    // The two engine clips share one speed, so one can take over from the other without a step.
    const work = saturate(0.1 * load + saturate(v / 14) * 0.75 + w * 0.15 + load * 0.15);
    const rpm = lerp(IDLE, 2000, work) * sick * hot;
    const high = saturate((rpm - 800) / 700);
    const loud = on * lerp(0.36, 0.62, load) * lerp(1, 0.75, deep);
    const dull = lerp(900 + load * 3200, 480, deep);
    this.hold('engine', 'engine', this.inside, loud * Math.sqrt(1 - high), rpm / IDLE, dull);
    this.hold('enginehigh', 'enginehigh', this.inside, loud * 0.85 * Math.sqrt(high), rpm / HIGH, dull);
    const run = saturate((v + w * 1.8) / 9);
    const soft = own ? g.view.city?.ground.softness(g.drawn.x, g.drawn.z) ?? 0 : 0;
    const rubble = own ? g.view.city?.ground.rubble(g.drawn.x, g.drawn.z) ?? 0 : 0;
    this.hold('tracks', 'clatter', this.inside, on * run ** 0.7 * (0.42 + rubble * 0.3) * lerp(1, 0.6, deep), 0.45 + run * 0.75, lerp(lerp(5200, 1000, soft), 600, deep));
    const turn = Math.abs(o?.body.turretV ?? 0);
    this.hold('traverse', 'traverse', this.inside, on * saturate(turn * 2.6) * lerp(0.16, 0.4, deep), 0.72 + turn * 0.6, 2600);
    if (deep > 0.5 && now > this.nextCreak) {
      this.nextCreak = now + 3 + Math.random() * 6;
      this.ui('creak', 0.12, 0, 0.7 + Math.random() * 0.6);
    }
    const hp = o ? o.hp / SPECS[o.body.cls]!.hp : 1;
    if (o && hp < 0.3 && !g.over) {
      if (now > this.nextBeat) {
        this.nextBeat = now + lerp(0.62, 0.95, hp / 0.3);
        this.ui('heartbeat', 0.8);
      }
      if (now > this.nextWarn) {
        this.nextWarn = now + 5;
        this.ui('warn', 0.16);
      }
    }
  }

  /** Engines, tracks, turrets and radios of the tanks around. */
  private others(now: number, g: Game): void {
    const near = [...g.net.remotes.values()].map((r) => ({ r, d: Math.hypot(r.now.x - this.x, r.now.y - this.y, r.now.z - this.z) })).filter((o) => o.d < 170).sort((a, b) => a.d - b.d).slice(0, 7);
    for (const { r, d } of near) {
      const t = r.now;
      const a = g.actor(r.id);
      const at = [t.x, t.y + 1.2, t.z] as const;
      let v = this.tanks.get(r.id);
      if (!v) {
        const engine = this.startLoop('engine', this.world, at);
        const tracks = this.startLoop('clatter', this.world, at);
        if (!engine || !tracks) return;
        v = { engine, tracks, whine: null, nextTalk: now + 2 + Math.random() * 8, heard: now };
        this.tanks.set(r.id, v);
      }
      v.heard = now;
      const quiet = t.flags & (Flag.Quiet | Flag.Dormant) ? 0 : 1;
      const fall = 1 / (1 + (d / 20) ** 1.45);
      const size = t.cls === TankClass.Hound ? 1.45 : t.cls === TankClass.Command || t.cls === TankClass.Sleeper ? 0.76 : t.cls === TankClass.Stalker ? 1.7 : 1;
      const load = a?.load ?? 0;
      const cut = clamp(9000 / (1 + d / 24), 260, 9000);
      const soft = t.cls === TankClass.Stalker && t.cloak > 0.5 ? 0.45 : 1;
      this.tune(v.engine, quiet * fall * (1 + load * 0.8) * soft, (0.95 + saturate(Math.abs(t.v) / 14) * 0.9 + load * 0.2) * size, Math.min(cut, 900 + load * 2600), at);
      const run = saturate((Math.abs(t.v) + Math.abs(a?.w ?? 0) * 1.6) / 9);
      this.tune(v.tracks, fall * run ** 0.7 * 1.3 * soft, 0.45 + run * 0.75, cut, at);
      const turn = Math.abs(a?.turretV ?? 0);
      if (d < 75 && turn > 0.06) {
        v.whine ??= this.startLoop('traverse', this.world, at);
        if (v.whine) this.tune(v.whine, fall * saturate(turn * 3) * 0.8, 0.8 + turn * 0.6, cut, at);
      } else if (v.whine) this.tune(v.whine, 0, 0.8, cut, at);
      if (t.team === Team.Machines && now > v.nextTalk) {
        v.nextTalk = now + 7 + Math.random() * 12;
        if (d < 85 && !(t.flags & Flag.Dormant)) this.play(`chatter${1 + Math.floor(Math.random() * 3)}`, t.x, t.y + 2.4, t.z, 0.75, 0.85 + Math.random() * 0.2);
      }
    }
    for (const [id, v] of this.tanks) if (now - v.heard > 0.4) this.drop(id);
  }

  private music(k: number): void {
    const c = this.ctx!;
    if (!this.stems.size) {
      if (!['drone', 'pulse', 'drums', 'strings'].every((n) => this.buffer(n))) return;
      const at = c.currentTime + 0.05;
      for (const n of ['drone', 'pulse', 'drums', 'strings']) {
        const s = c.createBufferSource();
        s.buffer = this.buffer(n);
        s.loop = true;
        const g = c.createGain();
        g.gain.value = 0;
        s.connect(g).connect(this.score);
        s.start(at);
        this.stems.set(n, g);
      }
    }
    const set = (n: string, v: number): void => void this.stems.get(n)!.gain.setTargetAtTime(v, c.currentTime, 0.7);
    set('drone', 0.42);
    set('strings', saturate(k * 2.2 - 0.25) * 0.26);
    set('pulse', saturate(k * 2.4 - 0.75) * 0.42);
    set('drums', saturate(k * 2.6 - 1.35) * 0.62);
  }

  /** Forgets a tank that is gone. */
  drop(id: number): void {
    const v = this.tanks.get(id);
    if (!v) return;
    this.stop(v.engine);
    this.stop(v.tracks);
    this.stop(v.whine);
    this.tanks.delete(id);
  }

  /** Stops everything that belongs to a match. */
  quiet(): void {
    for (const id of [...this.tanks.keys()]) this.drop(id);
    for (const [name, l] of this.loops) {
      if (name === 'rain' || name === 'wind') continue;
      this.stop(l);
      this.loops.delete(name);
    }
    for (const a of this.alarms.splice(0)) this.stop(a.loop);
    this.tension = this.spike = 0;
  }

  /** Holds all sound while a single-player match is paused. */
  pause(on: boolean): void {
    if (!this.ctx) return;
    if (on) void this.ctx.suspend();
    else void this.ctx.resume();
  }
}

