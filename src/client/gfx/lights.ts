// All the lamps, fires, flashes and headlights in the city. Every frame the ones that
// matter go into the light grid.

import * as THREE from 'three/webgpu';
import { LightGrid, MAX_LIGHTS } from './lightgrid.ts';

export interface LightSource {
  x: number;
  y: number;
  z: number;
  color: THREE.Color;
  /** Brightness now. 0 means off. */
  power: number;
  range: number;
}

export interface BeamSource extends LightSource {
  dx: number;
  dy: number;
  dz: number;
  angle: number;
  soft: number;
}

interface Flash {
  source: LightSource;
  age: number;
  life: number;
  peak: number;
}

export class Lights {
  readonly group = new THREE.Group();
  readonly grid = new LightGrid();
  readonly sources = new Set<LightSource>();
  readonly beams = new Set<BeamSource>();
  /** The player's own headlights, the only lamp that casts shadows. */
  readonly lead = new THREE.SpotLight(0xffe8c8, 0, 95, 0.5, 0.75, 1.5);
  private readonly flashes: Flash[] = [];
  private turn = true;
  private readonly ranked: { s: LightSource; beam: BeamSource | null; score: number }[] = [];
  private spare: { s: LightSource; beam: BeamSource | null; score: number }[] = [];

  constructor() {
    this.lead.castShadow = true;
    this.lead.shadow.mapSize.set(1024, 1024);
    this.lead.shadow.camera.near = 0.5;
    this.lead.shadow.bias = -0.0008;
    this.lead.shadow.normalBias = 0.04;
    this.group.add(this.lead, this.lead.target);
  }

  /** Points the player's headlights. */
  aimLead(x: number, y: number, z: number, dx: number, dy: number, dz: number, power: number): void {
    this.lead.position.set(x, y, z);
    this.lead.target.position.set(x + dx * 10, y + dy * 10, z + dz * 10);
    this.lead.intensity = power;
    // Takes turns with the shadows of the sun.
    this.lead.shadow.autoUpdate = false;
    if (power > 0 && (this.turn = !this.turn)) this.lead.shadow.needsUpdate = true;
  }

  add(x: number, y: number, z: number, color: number, power: number, range: number): LightSource {
    const s: LightSource = { x, y, z, color: new THREE.Color(color), power, range };
    this.sources.add(s);
    return s;
  }

  /** Short burst of light, for shots and explosions. */
  flash(x: number, y: number, z: number, color: number, power: number, range: number, life: number): void {
    const source = this.add(x, y, z, color, power, range);
    this.flashes.push({ source, age: 0, life, peak: power });
  }

  update(camera: THREE.PerspectiveCamera, dt: number): void {
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i]!;
      f.age += dt;
      f.source.power = f.peak * Math.max(0, 1 - f.age / f.life) ** 2;
      if (f.age >= f.life) {
        this.sources.delete(f.source);
        this.flashes.splice(i, 1);
      }
    }
    const { ranked } = this;
    this.spare.push(...ranked);
    ranked.length = 0;
    for (const s of this.sources) this.rank(s, null, camera);
    for (const s of this.beams) this.rank(s, s, camera);
    ranked.sort((a, b) => b.score - a.score);
    const { grid } = this;
    grid.begin(camera.position.x, camera.position.z);
    for (let i = 0; i < Math.min(ranked.length, MAX_LIGHTS); i++) {
      const { s, beam } = ranked[i]!;
      const k = s.power;
      grid.add({ x: s.x, y: s.y, z: s.z, r: s.color.r * k, g: s.color.g * k, b: s.color.b * k, range: s.range, decay: beam ? 1.6 : 1.8, cone: beam });
    }
    grid.end();
  }

  private rank(s: LightSource, beam: BeamSource | null, camera: THREE.PerspectiveCamera): void {
    if (s.power <= 0.01) return;
    const eye = camera.position;
    const e = camera.matrixWorld.elements;
    const dx = s.x - eye.x;
    const dy = s.y - eye.y;
    const dz = s.z - eye.z;
    const d = Math.hypot(dx, dy, dz);
    if (d > 230) return;
    // Lights behind the camera only matter when their reach comes into view.
    if (-(dx * e[8]! + dy * e[9]! + dz * e[10]!) < -s.range) return;
    const r = this.spare.pop() ?? { s, beam, score: 0 };
    r.s = s;
    r.beam = beam;
    r.score = (s.power * s.range) / (d * d + 60);
    this.ranked.push(r);
  }
}
