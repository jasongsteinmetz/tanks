// The scene on screen: map, sky, lights and tanks. Menus and matches both use it.

import * as THREE from 'three/webgpu';
import { MapId, TankClass, Team } from '../shared/config.ts';
import { type Sky as Air, sameSky } from '../shared/sky.ts';
import type { World } from '../shared/world.ts';
import { City } from './gfx/city.ts';
import { Desert } from './gfx/desert.ts';
import { env } from './gfx/env.ts';
import { GridLighting } from './gfx/lightgrid.ts';
import { Lights } from './gfx/lights.ts';
import { Sky } from './gfx/sky.ts';
import { Signs } from './gfx/signs.ts';
import { Place } from './gfx/place.ts';
import type { Scenery } from './gfx/scenery.ts';
import { Survivors } from './gfx/survivors.ts';
import { Spectacle } from './gfx/spectacle.ts';
import { type Quality, Stage, TIERS } from './gfx/stage.ts';
import { Effects } from './gfx/effects.ts';
import { Beams, markerMaterial, markerShape, Supply, supplyShapes } from './gfx/extras.ts';
import { Rain } from './gfx/rain.ts';
import { TankMaterials, TankModel } from './gfx/tankmodel.ts';
import { makeSurfaces, type Surfaces } from './gfx/textures.ts';
import { Town } from './gfx/town.ts';
import { Village } from './gfx/village.ts';

/** What draws each map. */
const SCENES = { [MapId.City]: City, [MapId.Village]: Village, [MapId.Desert]: Desert, [MapId.Rothenburg]: Town, [MapId.Tampa]: Place, [MapId.Made]: Place } as const;

export class View {
  readonly stage: Stage;
  readonly surfaces: Surfaces = makeSurfaces();
  readonly lights: Lights;
  readonly effects: Effects;
  readonly rain = new Rain();
  readonly beams: Beams;
  readonly spectacle: Spectacle;
  supplies: Supply[] = [];
  private readonly crates = supplyShapes();
  private readonly column = markerShape();
  private readonly columnMats = [markerMaterial(0xffa030), markerMaterial(0x30e090)];
  /** The map with everything on it. */
  city: Scenery | null = null;
  signs: Signs | null = null;
  survivors: Survivors | null = null;
  private readonly mats: TankMaterials;
  private readonly parked = new Map<string, TankModel[]>();
  /** Tank models in the scene. */
  private readonly tanks = new Set<TankModel>();
  private readonly sky: Sky;

  constructor(canvas: HTMLCanvasElement, quality: Quality, forceWebGL = false) {
    this.stage = new Stage(canvas, quality, forceWebGL);
    this.lights = new Lights();
    this.stage.renderer.lighting = new GridLighting(this.lights.grid);
    this.stage.scene.add(this.lights.group);
    this.sky = new Sky(this.stage.scene, this.surfaces);
    this.mats = new TankMaterials(this.surfaces);
    this.beams = new Beams(this.surfaces);
    this.spectacle = new Spectacle(this.surfaces);
    this.effects = new Effects(this.surfaces, this.lights);
    this.stage.scene.add(this.effects.group, this.rain.group, this.spectacle.group);
    this.setQuality(quality);
  }

  /** Time of day and weather of the map on screen. */
  private air: Air | null = null;

  /** Skips drawing, for automated players. */
  blind = false;

  setQuality(q: Quality): void {
    this.stage.setQuality(q);
    this.lights.grid.perCell = TIERS[q]!.lights;
    this.lights.lead.castShadow = q > 0;
    this.effects.amount = [0.4, 0.7, 1, 1.25][q]!;
    this.rain.density([0.45, 0.8, 1, 1.4][q]!);
  }

  /** Draws everything once that appears only later, so that its shaders are ready. */
  async warm(): Promise<void> {
    if (this.blind) return;
    const { camera, scene } = this.stage;
    const shown: TankModel[] = [];
    const at = new THREE.Vector3(0, -1.4, -14).applyMatrix4(camera.matrixWorld);
    for (const [cls, team] of [[TankClass.Stalker, Team.Machines], [TankClass.Player, Team.B], [TankClass.Drifter, Team.Machines]] as const) {
      const t = this.tank(cls, team);
      t.root.position.copy(at);
      shown.push(t);
    }
    this.spectacle.reveal(true);
    this.effects.splash(at.x, at.y, at.z, 0.2);
    this.update(0.016);
    try {
      await this.stage.renderer.compileAsync(scene, camera);
    } catch (err) {
      console.warn('shaders could not be prepared', err);
    }
    this.render();
    this.spectacle.reveal(false);
    for (const t of shown) this.park(t);
  }

  async init(): Promise<void> {
    await this.stage.init();
  }

  /** Shows a map. The same one again only needs to be made whole. */
  load(world: World): Scenery {
    if (this.city?.seed === world.seed && this.city.map === world.map && this.air && sameSky(this.air, world.sky)) {
      this.city.renew(world);
      this.signs?.renew();
      this.effects.load(world);
      return this.city;
    }
    this.city?.dispose();
    // Let go of the old map first, so that two of them never have to fit into memory.
    this.city = null;
    this.signs = null;
    this.survivors = null;
    this.lights.sources.clear();
    this.lights.beams.clear();
    this.air = world.sky;
    this.stage.setSky(world);
    this.rain.show(world.sky);
    this.city = new SCENES[world.map](world, this.surfaces, this.lights);
    this.sky.surround(world.map);
    this.stage.scene.add(this.city.group);
    // Neon signs and people on flat roofs belong to the city.
    this.signs = world.map === MapId.City ? new Signs(world, this.surfaces, this.lights) : null;
    if (this.signs) this.city.group.add(this.signs.mesh);
    this.survivors = new Survivors(world, this.mats.armour, this.beams, this.lights);
    this.city.group.add(this.survivors.group);
    this.effects.load(world);
    this.supplies = world.supplies.map((spot) => {
      const s = new Supply(spot.type, this.crates[spot.type]!, this.mats.armour, this.columnMats[spot.type]!, this.column);
      s.group.position.set(spot.x, world.ground(spot.x, spot.z, 2), spot.z);
      this.city!.group.add(s.group);
      this.lights.add(spot.x, s.group.position.y + 1.8, spot.z, spot.type ? 0x30e090 : 0xffa030, 60, 14);
      return s;
    });
    return this.city;
  }

  /** Takes a tank model out of the garage, or builds one. */
  tank(cls: TankClass, team: Team): TankModel {
    const t = this.parked.get(`${cls}/${team}`)?.pop() ?? new TankModel(cls, team, this.mats);
    t.reset();
    this.tanks.add(t);
    this.stage.scene.add(t.root);
    return t;
  }

  park(t: TankModel): void {
    t.root.removeFromParent();
    this.tanks.delete(t);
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
    const zoom = Math.tan((camera.fov * Math.PI) / 360) / 0.6;
    for (const t of this.tanks) t.detail(t.root.position.distanceTo(camera.position) * zoom);
    this.sky.update(camera);
    this.city?.update(camera);
    this.signs?.update();
    this.survivors?.update(dt, camera);
    this.effects.shimmer(camera, this.stage.heat);
    this.lights.update(camera, dt);
    this.rain.update(camera, this.lights.sources);
    this.stage.aimSun(camera.position.x, camera.position.y, camera.position.z, env.sunDir.value);
  }

  render(): void {
    if (!this.blind) this.stage.render();
    this.effects.marks.sent();
  }
}
