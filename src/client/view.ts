// The scene on screen: map, sky, lights and tanks. Menus and matches both use it.

import * as THREE from 'three/webgpu';
import { HILL, type Stage as Goings } from '../shared/goals.ts';
import { Flags } from './gfx/flags.ts';
import { MapId, TankClass, Team } from '../shared/config.ts';
import { type Sky as Air, sameSky } from '../shared/sky.ts';
import type { World } from '../shared/world.ts';
import { Desert } from './gfx/desert.ts';
import { env } from './gfx/env.ts';
import { repaint } from './gfx/lite.ts';
import { loadPhotos } from './gfx/photos.ts';
import { GridLighting } from './gfx/lightgrid.ts';
import { Lights } from './gfx/lights.ts';
import { Sky } from './gfx/sky.ts';
import { Place } from './gfx/place.ts';
import type { Scenery } from './gfx/scenery.ts';
import { Survivors } from './gfx/survivors.ts';
import { Spectacle } from './gfx/spectacle.ts';
import { type Quality, Stage, tierOf } from './gfx/stage.ts';
import { settings } from './settings.ts';
import { Effects } from './gfx/effects.ts';
import { Beams, beacon, markerMaterial, markerShape, Supply, supplyShapes } from './gfx/extras.ts';
import { Labyrinth } from './gfx/labyrinth.ts';
import { Rain } from './gfx/rain.ts';
import { TankMaterials, TankModel, wearEdges } from './gfx/tankmodel.ts';
import { makeSurfaces, type Surfaces } from './gfx/textures.ts';
import { Town } from './gfx/town.ts';
import { Village } from './gfx/village.ts';

/** What draws each map. */
const SCENES = { [MapId.Village]: Village, [MapId.Desert]: Desert, [MapId.Rothenburg]: Town, [MapId.Tampa]: Place, [MapId.Made]: Place, [MapId.Maze]: Labyrinth } as const;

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
  private sign: THREE.Group | null = null;
  flags: Flags | null = null;
  /** The map with everything on it. */
  city: Scenery | null = null;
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
    this.stage.repainted = () => {
      for (const list of this.parked.values()) for (const t of list) repaint(t.root);
    };
    this.setQuality(quality);
  }

  private fetches = false;

  /** Fetches what the chosen quality needs before the first map is shown. */
  async prepare(): Promise<void> {
    this.fetches = true;
    if (this.blind || !tierOf(this.stage.quality).photos) return;
    // A slow connection must not hold up the game. The photos then come in later.
    const done = loadPhotos().then((there) => {
      if (there) wearEdges();
      this.stage.usePhotos();
    });
    await Promise.race([done, new Promise((r) => setTimeout(r, 12000))]);
  }

  /** Time of day and weather of the map on screen. */
  private air: Air | null = null;

  /** Skips drawing, for automated players. */
  blind = false;

  /** True while there is nothing to draw with. */
  away = false;

  /** Shows the same scene on a new canvas after the graphics chip dropped the old one. */
  async restart(canvas: HTMLCanvasElement, quality: Quality, forceWebGL: boolean): Promise<void> {
    // Something that was just drawn may have been too much, so the new picture starts without it.
    this.effects.clear();
    await this.stage.restart(canvas, quality, forceWebGL);
    this.setQuality(quality);
    if (this.blind) return;
    this.shine();
    this.effects.reveal(true);
    try {
      await this.stage.compile();
    } catch (err) {
      console.warn('shaders could not be prepared', err);
    }
    this.effects.reveal(false);
  }

  /** Lets everything mirror the sky of the map on screen, where the quality allows it. */
  private shine(): void {
    if (this.stage.mirrorsSky && this.city && !this.blind) this.stage.reflectSky(this.sky.around(this.city.plan));
  }

  setQuality(q: Quality): void {
    const before = this.stage.mirrorsSky;
    this.stage.setQuality(q);
    if (this.fetches) void this.prepare();
    if (!before) this.shine();
    this.lights.grid.perCell = tierOf(q).lights;
    this.lights.lead.castShadow = q > 0;
    this.effects.amount = [0.25, 0.4, 0.7, 1, 1.25][q + 1]!;
    this.setPieces();
    this.rain.density([0.3, 0.45, 0.8, 1, 1.4][q + 1]!);
  }

  /** Loose pieces for the graphics quality and the player's own choice. */
  setPieces(): void {
    const share = [0, 0.4, 1][settings.debris] ?? 1;
    this.effects.setPieces(this.blind ? 0 : Math.round([0, 110, 240, 420, 700][this.stage.quality + 1]! * share));
  }

  /** Draws everything once that appears only later, so that its shaders are ready. */
  async warm(): Promise<void> {
    if (this.blind) return;
    const { camera } = this.stage;
    const shown: TankModel[] = [];
    const at = new THREE.Vector3(0, -1.4, -14).applyMatrix4(camera.matrixWorld);
    for (const [cls, team] of [[TankClass.Stalker, Team.Machines], [TankClass.Player, Team.B], [TankClass.Drifter, Team.Machines]] as const) {
      const t = this.tank(cls, team);
      t.root.position.copy(at);
      shown.push(t);
    }
    this.spectacle.reveal(true);
    this.effects.reveal(true);
    this.effects.splash(at.x, at.y, at.z, 0.2);
    this.update(0.016);
    try {
      await this.stage.compile();
    } catch (err) {
      console.warn('shaders could not be prepared', err);
    }
    this.render();
    // Once through the sight too, which has passes of its own.
    this.stage.sight.value = 1;
    this.render();
    this.stage.sight.value = 0;
    this.spectacle.reveal(false);
    this.effects.reveal(false);
    for (const t of shown) this.park(t);
  }

  async init(): Promise<void> {
    await this.stage.init();
  }

  /** Shows a map. The same one again only needs to be made whole. */
  load(world: World): Scenery {
    if (this.city?.seed === world.seed && this.city.plan === world.plan && this.air && sameSky(this.air, world.sky)) {
      this.city.renew(world);
      this.stage.wide?.again(0.1);
      this.effects.load(world);
      return this.city;
    }
    this.city?.dispose();
    // Let go of the old map first, so that two of them never have to fit into memory.
    this.city = null;
    this.survivors = null;
    this.lights.sources.clear();
    this.lights.beams.clear();
    this.air = world.sky;
    this.stage.setSky(world);
    this.rain.show(world.sky);
    this.city = new SCENES[world.map](world, this.surfaces, this.lights);
    this.sky.surround(world.plan);
    this.shine();
    this.stage.scene.add(this.city.group);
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
    if (world.exit) {
      const { x, z } = world.exit;
      const out = beacon(0x9a5cff, 9, 9);
      out.position.set(x, world.ground(x, z, 2), z);
      this.city.group.add(out);
      this.lights.add(x, out.position.y + 4, z, 0xb070ff, 420, 40);
    }
    return this.city;
  }

  /** Puts up what a match is about: a column of light on the hill to hold, or two flags. */
  mark(world: World, { hill: p, flags }: Goings): void {
    this.sign?.removeFromParent();
    this.sign = null;
    this.flags = flags && new Flags(world, flags);
    if (this.flags) this.city!.group.add((this.sign = this.flags.group));
    if (!p) return;
    const y = world.ground(p.x, p.z, 2);
    this.sign = new THREE.Group();
    // The ring reaches into the ground, which is not level everywhere.
    const ring = beacon(0xffc81e, HILL, 7);
    ring.position.y = -2.5;
    this.sign.add(beacon(0xffc81e, 2.5, 34), ring);
    this.sign.position.set(p.x, y, p.z);
    this.city!.group.add(this.sign);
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
    this.city?.grassy(this.blind ? 0 : tierOf(this.stage.quality).grass);
    this.city?.update(camera, this.stage.wide?.ready());
    this.survivors?.update(dt, camera);
    this.effects.shimmer(camera, this.stage.heat);
    this.lights.update(camera, dt);
    this.rain.update(camera, this.lights.sources);
    this.stage.aimSun(camera.position.x, camera.position.y, camera.position.z, env.sunDir.value);
  }

  render(): void {
    if (!this.blind && !this.away) this.stage.render();
    this.effects.marks.sent();
  }
}
