// A fixed set of real lights is shared among all the lamps, fires and flashes in the
// city. The number of lights never changes, so shaders never have to be rebuilt.

import * as THREE from 'three/webgpu';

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
  readonly sources = new Set<LightSource>();
  readonly beams = new Set<BeamSource>();
  /** The player's own headlights, the only lamp that casts shadows. */
  readonly lead = new THREE.SpotLight(0xffe8c8, 0, 95, 0.5, 0.75, 1.5);
  private readonly points: THREE.PointLight[] = [];
  private readonly spots: THREE.SpotLight[] = [];
  private readonly flashes: Flash[] = [];
  private readonly ranked: { s: LightSource; score: number }[] = [];
  private active: number;
  private activeSpots: number;

  constructor(points: number, spots: number) {
    this.active = points;
    this.activeSpots = spots;
    this.lead.castShadow = true;
    this.lead.shadow.mapSize.set(1024, 1024);
    this.lead.shadow.camera.near = 0.5;
    this.lead.shadow.bias = -0.0008;
    this.lead.shadow.normalBias = 0.04;
    this.group.add(this.lead, this.lead.target);
    for (let i = 0; i < points; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 10, 1.8);
      this.points.push(l);
      this.group.add(l);
    }
    for (let i = 0; i < spots; i++) {
      const l = new THREE.SpotLight(0xffffff, 0, 10, 0.4, 0.6, 1.6);
      this.spots.push(l);
      this.group.add(l, l.target);
    }
  }

  /** Uses fewer lights on slower machines. */
  limit(points: number, spots: number): void {
    this.active = Math.min(points, this.points.length);
    this.activeSpots = Math.min(spots, this.spots.length);
  }

  /** Points the player's headlights. */
  aimLead(x: number, y: number, z: number, dx: number, dy: number, dz: number, power: number): void {
    this.lead.position.set(x, y, z);
    this.lead.target.position.set(x + dx * 10, y + dy * 10, z + dz * 10);
    this.lead.intensity = power;
    this.lead.shadow.autoUpdate = power > 0;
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
    this.assign(this.sources, this.points, this.active, camera, (l, s) => {
      l.position.set(s.x, s.y, s.z);
    });
    this.assign(this.beams, this.spots, this.activeSpots, camera, (l, s) => {
      l.position.set(s.x, s.y, s.z);
      l.target.position.set(s.x + s.dx * 10, s.y + s.dy * 10, s.z + s.dz * 10);
      l.angle = s.angle;
      l.penumbra = s.soft;
    });
  }

  private assign<S extends LightSource, L extends THREE.PointLight | THREE.SpotLight>(from: Set<S>, to: L[], active: number, camera: THREE.PerspectiveCamera, place: (l: L, s: S) => void): void {
    const eye = camera.position;
    const e = camera.matrixWorld.elements;
    const list = this.ranked;
    list.length = 0;
    for (const s of from) {
      if (s.power <= 0.01) continue;
      const dx = s.x - eye.x;
      const dy = s.y - eye.y;
      const dz = s.z - eye.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > 190) continue;
      // Lights behind the camera only matter when their reach comes into view.
      const ahead = -(dx * e[8]! + dy * e[9]! + dz * e[10]!);
      if (ahead < -s.range) continue;
      list.push({ s, score: (s.power * s.range) / (d * d + 60) });
    }
    list.sort((a, b) => b.score - a.score);
    const cut = list.length > active ? list[active]!.score : 0;
    for (let i = 0; i < to.length; i++) {
      const l = to[i]!;
      const r = i < active ? list[i] : undefined;
      if (!r) {
        l.intensity = 0;
        continue;
      }
      const s = r.s as S;
      place(l, s);
      l.color.copy(s.color);
      l.distance = s.range;
      // Fade out near the cut, so that lights do not pop as they change places.
      l.intensity = s.power * Math.min(1, (r.score - cut) / (cut * 0.6 + 1e-6));
    }
  }
}
