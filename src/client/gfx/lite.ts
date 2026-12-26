// The lightest graphics, for tablets with small graphics chips: plain shading instead of shiny surfaces,
// smaller pictures, and simple shapes far away. Nothing that stops a shell is ever left out, so that
// a player with such a tablet sees the same cover as everybody else.

import * as THREE from 'three/webgpu';
import { float, normalWorldGeometry, vec3 } from 'three/tsl';
import { MapId } from '../../shared/config.ts';
import { isMaze } from '../../shared/maze.ts';
import { hashInt } from '../../shared/math.ts';
import { Kind, type Solid, Style, type World } from '../../shared/world.ts';
import { snowed } from './cover.ts';
import { photos } from './photos.ts';

/** `on` is the plain shading. `far` only makes simple what is far away, and is for phones too. */
export const lite = { on: false, far: false };

/** From here on walls are drawn as simple shapes, in metres as seen without a sight. Narrow streets hide more. */
const nearOf = (world: World): number => (world.map === MapId.Rothenburg ? 110 : 190);

/** How far away something looks: a sight brings everything closer. */
export const closer = (camera: THREE.Camera): number => Math.min(1, Math.tan((((camera as THREE.PerspectiveCamera).fov ?? 62) * Math.PI) / 360) / 0.6);

/** Up to where a mesh is drawn that is normally seen for `far` metres. `out` is true beyond the edge of the map. */
export const reach = (world: World, far: number, out: boolean): number => (far >= 1000 ? far : far >= 400 ? (nearOf(world) + (world.map === MapId.Maze ? 60 : 0)) * (out ? 1.7 : 1) : far * 0.55);

// Every surface asks its material how it answers to light. The plain way costs a fraction of the shiny one.
const own = THREE.MeshStandardNodeMaterial.prototype as unknown as { setupLightingModel(b: unknown): unknown; customProgramCacheKey(): string };
const [shiny, keyOf] = [own.setupLightingModel, own.customProgramCacheKey];
own.setupLightingModel = function (b) {
  return lite.on ? new THREE.PhongLightingModel(false) : shiny.call(this, b);
};
own.customProgramCacheKey = function () {
  return `${keyOf.call(this)}${lite.on ? 'plain' : ''}${photos.on ? (photos.fine ? 'photo' : 'far') : ''}`;
};

/** Makes everything in a scene ask again. */
export function repaint(scene: THREE.Object3D): void {
  scene.traverse((o) => {
    const { material } = o as THREE.Mesh;
    for (const m of Array.isArray(material) ? material : material ? [material] : []) m.needsUpdate = true;
  });
}

const PLASTER = [0xc9bda4, 0xb8a88c, 0xd2c8b4, 0xa89a84];
const BRICK = [0x8c6552, 0x9a8874, 0x7d6a5c, 0xa89c8a];
const CITY = [0xa39c90, 0x8f8a82, 0xb5ab9a, 0x8a7668];
const SAND = [0xc0a67c, 0xb39a72, 0xa99a80];
const wallsOf = (s: Style): number[] => (s >= Style.Adobe ? SAND : s === Style.Barn || s === Style.Mill || s === Style.Halt ? BRICK : s >= Style.Cottage ? PLASTER : CITY);

/** Boxes and gable roofs that stand in for walls far away. */
export class Faraway {
  readonly group = new THREE.Group();
  private readonly world: World;
  private readonly near: number;
  private readonly list: { x: number; z: number; building: number; solid: number; boxes: THREE.Matrix4[]; roof: THREE.Matrix4 | null; wall: THREE.Color; tiles: THREE.Color }[] = [];
  private readonly walls: THREE.InstancedMesh;
  private readonly roofs: THREE.InstancedMesh;
  private x = 1e9;
  private z = 0;
  private k = 0;
  private wait = 0;

  constructor(world: World, snow: boolean) {
    this.world = world;
    this.near = nearOf(world);
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const box = (x: number, y0: number, z: number, hx: number, h: number, hz: number, yaw: number): THREE.Matrix4 => new THREE.Matrix4().compose(new THREE.Vector3(x, y0, z), q.setFromAxisAngle(up, yaw), new THREE.Vector3(hx * 1.94, h, hz * 1.94));
    const tall = (s: Solid): boolean => s.y1 - s.y0 > 2;
    const pale = new THREE.Color(0xdfe4ea);
    for (const b of world.buildings) {
      const parts = world.solids.slice(b.first, b.first + b.count).filter(tall);
      const pitched = !b.hollow && b.style >= Style.Cottage && b.style <= Style.Halt && b.h > b.eaves + 1;
      const whole = parts.length < 2 && !b.hollow;
      const boxes = whole ? [box(b.x, b.y - 1, b.z, b.hx, (pitched ? b.eaves : b.h) + 1, b.hz, b.yaw)] : parts.map((s) => box(s.x, s.y0, s.z, s.hx, (pitched ? Math.min(s.y1, b.y + b.eaves) : s.y1) - s.y0, s.hz, s.yaw));
      if (!boxes.length) continue;
      // The ridge runs along the longer side.
      const long = b.hx > b.hz;
      const roof = pitched ? box(b.x, b.y + b.eaves - 0.1, b.z, (long ? b.hz : b.hx) * 1.04, b.h - b.eaves, long ? b.hx : b.hz, b.yaw + (long ? Math.PI / 2 : 0)) : null;
      const r = hashInt(b.id, 41);
      const wall = wallsOf(b.style);
      const tiles = new THREE.Color(b.style === Style.Steeple || b.style === Style.Church ? 0x5a5f66 : [0x8a4a34, 0x7a4030, 0x94563c][r % 3]!);
      if (snow) tiles.lerp(pale, 0.8);
      this.list.push({ x: b.x, z: b.z, building: b.id, solid: -1, boxes, roof, wall: new THREE.Color(wall[(r >>> 3) % wall.length]!), tiles });
    }
    const tone = new THREE.Color(isMaze(world.plan) ? world.plan.maze.look.tone : 0x9a8f7e);
    for (const s of world.solids) {
      if (s.building >= 0 || !tall(s) || (s.kind !== Kind.Mass && s.kind !== Kind.Collapse && s.kind !== Kind.Brick && s.kind !== Kind.Container)) continue;
      this.list.push({ x: s.x, z: s.z, building: -1, solid: s.id, boxes: [box(s.x, s.y0, s.z, s.hx, s.y1 - s.y0, s.hz, s.yaw)], roof: null, wall: tone, tiles: pale });
    }
    const cube = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const gable = new THREE.BufferGeometry();
    const [a, b, c, d, e, f] = [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0, 1, 0.5], [-0.5, 0, -0.5], [0.5, 0, -0.5], [0, 1, -0.5]] as const;
    gable.setAttribute('position', new THREE.Float32BufferAttribute([a, b, c, e, d, f, b, e, f, b, f, c, d, a, c, d, c, f].flat(), 3));
    gable.computeVertexNormals();
    const mat = new THREE.MeshStandardNodeMaterial();
    mat.colorNode = vec3(1);
    mat.roughnessNode = float(0.9);
    if (snow) snowed(mat, normalWorldGeometry.y as never, vec3(0.5).x as never, 0.5);
    this.walls = new THREE.InstancedMesh(cube, mat, Math.max(1, this.list.reduce((n, o) => n + o.boxes.length, 0)));
    this.roofs = new THREE.InstancedMesh(gable, mat, Math.max(1, this.list.length));
    for (const m of [this.walls, this.roofs]) {
      m.frustumCulled = false;
      m.setColorAt(0, pale);
      this.group.add(m);
    }
  }

  /** Shows the simple shape of everything that is too far away for the real one. */
  update(camera: THREE.Camera): void {
    const { x, z } = camera.position;
    const k = closer(camera);
    if (--this.wait > 0 && Math.hypot(x - this.x, z - this.z) < 6 && Math.abs(k - this.k) < 0.02) return;
    [this.x, this.z, this.k, this.wait] = [x, z, k, 20];
    const { walls, roofs, world } = this;
    let [n, m] = [0, 0];
    for (const o of this.list) {
      // The real one is still drawn a few metres further, and hides this one inside it.
      if (Math.hypot(o.x - x, o.z - z) * k < this.near - 12) continue;
      if (o.building >= 0 ? world.buildingState[o.building]! > 2 : world.state[o.solid]) continue;
      for (const b of o.boxes) {
        walls.setMatrixAt(n, b);
        walls.setColorAt(n++, o.wall);
      }
      if (o.roof) {
        roofs.setMatrixAt(m, o.roof);
        roofs.setColorAt(m++, o.tiles);
      }
    }
    walls.count = n;
    roofs.count = m;
    for (const mesh of [walls, roofs]) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const m of [this.walls, this.roofs]) {
      m.geometry.dispose();
      m.dispose();
    }
  }
}
