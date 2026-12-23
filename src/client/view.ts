// The scene on screen: city, sky, lights and tanks. Menus and matches both use it.

import * as THREE from 'three/webgpu';
import type { TankClass, Team } from '../shared/config.ts';
import type { World } from '../shared/world.ts';
import { City } from './gfx/city.ts';
import { env } from './gfx/env.ts';
import { Lights } from './gfx/lights.ts';
import { Sky } from './gfx/sky.ts';
import { type Quality, Stage, TIERS } from './gfx/stage.ts';
import { Effects } from './gfx/effects.ts';
import { Rain } from './gfx/rain.ts';
import { TankMaterials, TankModel } from './gfx/tankmodel.ts';
import { makeSurfaces, type Surfaces } from './gfx/textures.ts';

export class View {
  readonly stage: Stage;
  readonly surfaces: Surfaces = makeSurfaces();
  readonly lights: Lights;
  readonly effects: Effects;
  readonly rain = new Rain();
  city: City | null = null;
  private readonly mats: TankMaterials;
  private readonly parked = new Map<string, TankModel[]>();
  private readonly sky: Sky;
  private readonly moon = new THREE.Vector3(-0.45, 0.8, 0.35).normalize();

  constructor(canvas: HTMLCanvasElement, quality: Quality, forceWebGL = false) {
    this.stage = new Stage(canvas, quality, forceWebGL);
    const top = TIERS[TIERS.length - 1]!;
    this.lights = new Lights(top.points, top.spots);
    this.lights.limit(TIERS[quality]!.points, TIERS[quality]!.spots);
    this.stage.scene.add(this.lights.group);
    this.sky = new Sky(this.stage.scene, this.surfaces);
    this.mats = new TankMaterials(this.surfaces);
    this.effects = new Effects(this.surfaces, this.lights);
    this.stage.scene.add(this.effects.group, this.rain.mesh);
  }

  async init(): Promise<void> {
    await this.stage.init();
  }

  load(world: World): City {
    this.city?.group.removeFromParent();
    this.lights.sources.clear();
    this.lights.beams.clear();
    this.city = new City(world, this.surfaces, this.lights);
    this.stage.scene.add(this.city.group);
    this.effects.load(world);
    return this.city;
  }

  /** Takes a tank model out of the garage, or builds one. */
  tank(cls: TankClass, team: Team): TankModel {
    const t = this.parked.get(`${cls}/${team}`)?.pop() ?? new TankModel(cls, team, this.mats);
    t.reset();
    this.stage.scene.add(t.root);
    return t;
  }

  park(t: TankModel): void {
    t.root.removeFromParent();
    const key = `${t.cls}/${t.team}`;
    const list = this.parked.get(key) ?? [];
    this.parked.set(key, list);
    list.push(t);
  }

  update(dt: number): void {
    const { camera } = this.stage;
    env.time.value += dt;
    env.camera.value.copy(camera.position);
    camera.updateMatrixWorld();
    this.sky.update(camera);
    this.city?.update(camera);
    this.lights.update(camera, dt);
    this.rain.update(camera, this.lights.sources);
    this.stage.aimSun(camera.position.x, camera.position.y, camera.position.z, this.moon);
  }

  render(): void {
    this.stage.render();
    this.effects.marks.sent();
  }
}
