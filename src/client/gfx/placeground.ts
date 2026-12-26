// Ground of a real place: its streets, lawns, car parks, river and bridges, drawn from the map data.

import * as THREE from 'three/webgpu';
import { attribute, float, normalWorldGeometry, positionWorld, smoothstep, texture, varying, vec3 } from 'three/tsl';
import { type Land, type P, type PlacePlan, points, QUAY } from '../../shared/place.ts';
import type { World } from '../../shared/world.ts';
import { streetMaterial, waterMaterial } from './cityground.ts';
import { snowed } from './cover.ts';
import { Ground } from './ground.ts';
import { overlay } from './overlay.ts';
import type { Surfaces } from './textures.ts';
import type { Growth } from './turf.ts';

const WHITE = [0.34, 0.33, 0.3] as const;
const YELLOW = [0.42, 0.27, 0.05] as const;

/** Direction of a line at one of its points. */
export function along(line: readonly P[], i: number): P {
  const [a, b] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
}

export class PlaceGround extends Ground {
  private readonly land: Land;

  constructor(world: World, s: Surfaces) {
    const land = (world.plan as PlacePlan).land();
    super(world, land.reach * 2);
    this.land = land;
    const mat = streetMaterial(this.mask(), this.size, s, land.data.snow ? 0.6 : 1, land.data.dry);
    this.lay(mat);
    this.group.add(this.paint(s), this.kerbs(s));
    for (const mesh of this.decks(mat)) this.group.add(mesh);
    if (land.data.waters.length) {
      const g = new THREE.PlaneGeometry(land.reach * 2 + 900, land.reach * 2 + 900);
      g.rotateX(-Math.PI / 2);
      const water = new THREE.Mesh(g, waterMaterial(0.3, vec3(0.008, 0.02, 0.02)));
      water.position.y = land.water;
      this.group.add(water);
    }
  }

  // Far away the ground may be coarser.
  protected override cell(x: number, z: number): number {
    return Math.max(Math.abs(x), Math.abs(z)) > this.world.half + 40 ? 37 / 6 : 2;
  }

  // Bridges are open below, so the river goes on under them.
  protected override level(x: number, z: number): number {
    const { plan } = this.world;
    const open = (plan as PlacePlan).land().under(x, z);
    return plan.height(x, z) > open + 0.05 ? open : this.world.terrain(x, z);
  }

  override get lawn(): number | null {
    const { data } = this.land;
    return data.dry ? null : data.snow ? 0.6 : 1;
  }

  override grows(x: number, z: number): Growth | null {
    if (this.at(x, z, 0) > 0.25 || this.at(x, z, 1) > 0.25 || this.at(x, z, 2) > 0.3 || this.land.afloat(x, z) || this.land.railGap(x, z) < 1.4) return null;
    return [this.land.data.snow ? 0.2 : 0.13, 0];
  }

  /** Street in the first channel, paving in the second and rubble in the third. */
  private mask(): THREE.DataTexture {
    const { land, pixels: n, size } = this;
    const { data } = land;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = n;
    const c = canvas.getContext('2d', { willReadFrequently: true })!;
    c.fillStyle = '#000';
    c.fillRect(0, 0, n, n);
    c.scale(n / size, n / size);
    c.translate(size / 2, size / 2);
    c.lineJoin = c.lineCap = 'round';
    const trace = (line: readonly P[], close = false): void => {
      c.beginPath();
      line.forEach(([x, z], i) => (i ? c.lineTo(x, z) : c.moveTo(x, z)));
      if (close) c.closePath();
    };
    const fill = (lines: readonly (readonly number[])[], color: string, wide = 0): void => {
      c.fillStyle = c.strokeStyle = color;
      c.lineWidth = wide;
      for (const l of lines) {
        trace(points(l), true);
        c.fill();
        if (wide) c.stroke();
      }
    };
    const stroke = (lines: Iterable<readonly [readonly P[], number]>, color: string): void => {
      c.strokeStyle = color;
      for (const [line, wide] of lines) {
        c.lineWidth = wide;
        trace(line);
        c.stroke();
      }
    };
    const [paved, road, grass] = ['rgb(0,200,0)', 'rgb(255,0,0)', '#000'];
    // Nobody maps every pavement: near streets and large buildings the ground is taken to be paved.
    stroke(land.lines.flatMap((l, i) => (data.streets[i]!.rank ? [[l.points, l.half * 2 + 9] as const] : [])), paved);
    fill(data.houses.filter((h) => h.tall > 90).map((h) => h.outline), paved, 15);
    fill(data.plazas, paved);
    fill(data.lawns, grass);
    if (data.airfield) {
      const { strips, aprons } = data.airfield;
      fill(aprons, paved);
      stroke(strips.filter((l) => !l.runway).map((l) => [points(l.at), l.half / 5] as const), road);
      // Runways end square.
      c.lineCap = 'butt';
      stroke(strips.filter((l) => l.runway).map((l) => [points(l.at), l.half / 5] as const), road);
      c.lineCap = 'round';
    }
    stroke(data.waters.map((w) => [[...points(w), points(w)[0]!], QUAY * 2 + 1] as const), paved);
    stroke(data.parking.map((p) => [points(p), 17] as const), road);
    stroke(land.lines.map((l) => [l.points, l.half * 2] as const), road);
    stroke(data.bridges.map((b) => [points(b.at), b.half / 5 + 1] as const), road);
    // What broke before the match.
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = 'rgb(0,0,255)';
    for (const m of this.world.mounds) {
      if (m.building >= 0) continue;
      c.save();
      c.transform(m.cos, -m.sin, m.sin, m.cos, m.x, m.z);
      c.fillRect(-m.hx, -m.hz, m.hx * 2, m.hz * 2);
      c.restore();
    }
    this.cover.set(c.getImageData(0, 0, n, n).data);
    return this.picture(this.cover);
  }

  /** Lane lines and crossings. */
  private paint(s: Surfaces): THREE.Mesh {
    const { land, world } = this;
    const pos: number[] = [];
    const tint: number[] = [];
    const y = (x: number, z: number): number => world.terrain(x, z) + 0.024;
    const quad = (a: P, b: P, wide: number, color: readonly number[]): void => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [nx, nz] = [((b[1] - a[1]) / len) * wide, (-(b[0] - a[0]) / len) * wide];
      const c = [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]] as const;
      for (const k of [0, 1, 2, 0, 2, 3]) {
        pos.push(c[k]![0], y(...c[k]!), c[k]![1]);
        tint.push(...color);
      }
    };
    // Where two streets meet there are no lines.
    const big = land.lines.filter((_, i) => land.data.streets[i]!.rank > 0);
    const cells = new Map<string, { l: (typeof big)[number]; p: P }[]>();
    for (const l of big) for (const p of l.points) {
      const key = `${Math.floor(p[0] / 16)},${Math.floor(p[1] / 16)}`;
      cells.set(key, [...(cells.get(key) ?? []), { l, p }]);
    }
    const busy = (l: (typeof big)[number], x: number, z: number): boolean => {
      const [i, j] = [Math.floor(x / 16), Math.floor(z / 16)];
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const o of cells.get(`${i + a},${j + b}`) ?? []) {
        if (o.l !== l && Math.hypot(o.p[0] - x, o.p[1] - z) < o.l.half + 3.5) return true;
      }
      return false;
    };
    const reach = world.half + 60;
    for (const l of big) {
      const { points: line, half } = l;
      const beside = (i: number, off: number): P => {
        const [dx, dz] = along(line, i);
        return [line[i]![0] + dz * off, line[i]![1] - dx * off];
      };
      for (let i = 1; i + 1 < line.length; i++) {
        const [x, z] = line[i]!;
        if (Math.max(Math.abs(x), Math.abs(z)) > reach || busy(l, x, z) || busy(l, ...line[i + 1]!)) continue;
        if (half > 5) for (const k of [-0.16, 0.16]) quad(beside(i, k), beside(i + 1, k), 0.055, YELLOW);
        else if (i % 3 === 0) quad(beside(i, 0), beside(i + 1, 0), 0.055, YELLOW);
        if (half > 6 && i % 3 === 0) for (const k of [-1, 1]) quad(beside(i, k * half * 0.52), beside(i + 1, k * half * 0.52), 0.06, WHITE);
      }
    }
    for (const c of land.data.crossings) {
      const line = points(c);
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1]!, line[i]!];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (Math.max(Math.abs(a[0]), Math.abs(a[1])) > reach) continue;
        const [dx, dz] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
        for (let t = 0.5; t < len; t += 1.2) {
          const [x, z] = [a[0] + dx * t, a[1] + dz * t];
          if (this.at(x, z, 0) < 0.6) continue;
          quad([x + dz * 1.4, z - dx * 1.4], [x - dz * 1.4, z + dx * 1.4], 0.29, WHITE);
        }
      }
    }
    const { strips = [] } = land.data.airfield ?? {};
    const runways = strips.filter((l) => l.runway).map((l) => ({ line: points(l.at), half: l.half / 10 }));
    const onRunway = ([x, z]: P): boolean => runways.some((r) => r.line.some((p, i) => {
      if (!i) return false;
      const [[ax, az], [bx, bz]] = [r.line[i - 1]!, p];
      const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2 || 1)));
      return Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z) < r.half + 1;
    }));
    for (const l of strips) {
      const line = points(l.at);
      const half = l.half / 10;
      const beside = (i: number, off: number): P => {
        const [dx, dz] = along(line, i);
        return [line[i]![0] + dz * off, line[i]![1] - dx * off];
      };
      for (let i = 1; i < line.length; i++) {
        if (Math.max(Math.abs(line[i]![0]), Math.abs(line[i]![1])) > reach) continue;
        if (!l.runway) {
          if (!onRunway(line[i]!) && !onRunway(line[i - 1]!)) quad(beside(i - 1, 0), beside(i, 0), 0.09, YELLOW);
          continue;
        }
        for (const k of [-1, 1]) quad(beside(i - 1, k * (half - 1.4)), beside(i, k * (half - 1.4)), 0.45, WHITE);
        if (i % 8 < 5) quad(beside(i - 1, 0), beside(i, 0), 0.45, WHITE);
      }
      // Bars at the ends that lie on the map.
      if (l.runway) for (const i of [1, line.length - 2]) {
        if (!line[i + 4 * (i === 1 ? 1 : -1)] || Math.max(Math.abs(line[i]![0]), Math.abs(line[i]![1])) > world.half) continue;
        for (let k = -5; k <= 5; k++) if (k) quad(beside(i, k * 3.4), beside(i + (i === 1 ? 4 : -4), k * 3.4), 0.9, WHITE);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('tint', new THREE.Float32BufferAttribute(tint, 3));
    const up = new Float32Array(pos.length);
    for (let i = 1; i < up.length; i += 3) up[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(up, 3));
    const mat = overlay(new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    const worn = texture(s.noise, positionWorld.xz.mul(0.31));
    const wide = texture(s.noise, positionWorld.xz.mul(0.05));
    mat.colorNode = varying(attribute<'vec3'>('tint', 'vec3')).mul(worn.a.mul(0.5).add(0.6));
    mat.roughnessNode = float(0.38);
    mat.opacityNode = smoothstep(0.25, 0.55, worn.g.mul(0.7).add(wide.r.mul(0.45))).mul(float(1).sub(worn.b.mul(0.8))).mul(0.85);
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = mat.polygonOffsetUnits = -2;
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    return mesh;
  }

  /** Kerb stones on both sides of every street. */
  private kerbs(s: Surfaces): THREE.InstancedMesh {
    const { land, world } = this;
    const spots: [number, number, number, number][] = [];
    for (const [n, l] of land.lines.entries()) {
      if (!land.data.streets[n]!.rank) continue;
      for (let i = 0; i + 1 < l.points.length; i++) {
        const [a, b] = [l.points[i]!, l.points[i + 1]!];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const [dx, dz] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
        for (const side of [-1, 1]) {
          const off = side * (l.half + 0.12);
          const [x, z] = [(a[0] + b[0]) / 2 + dz * off, (a[1] + b[1]) / 2 - dx * off];
          if (Math.max(Math.abs(x), Math.abs(z)) > world.half + 12 || land.onBridge(x, z) || land.afloat(x, z)) continue;
          if (this.at(x + dz * side * 0.9, z - dx * side * 0.9, 0) > 0.3) continue;
          // Rails go through between the stones.
          if (land.railGap(x, z) < 1.4 + len / 2) {
            for (let k = 0.25; k < len; k += 0.5) {
              const [px, pz] = [x + dx * (k - len / 2), z + dz * (k - len / 2)];
              if (land.railGap(px, pz) > 1.35) spots.push([px, pz, Math.atan2(dx, dz), 0.5]);
            }
            continue;
          }
          spots.push([x, z, Math.atan2(dx, dz), len]);
        }
      }
    }
    const mat = new THREE.MeshStandardNodeMaterial();
    const tone = texture(s.noise, positionWorld.xz.add(positionWorld.y).mul(0.6));
    mat.colorNode = vec3(0.15, 0.145, 0.135).mul(tone.g.mul(0.7).add(0.5));
    mat.roughnessNode = float(0.5).add(tone.a.mul(0.2));
    snowed(mat, normalWorldGeometry.y, tone.g, 0.8);
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.24, 0.32, 1), mat, spots.length);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    spots.forEach(([x, z, yaw, len], i) => {
      const [ux, uz] = [Math.sin(yaw) * 1.2, Math.cos(yaw) * 1.2];
      const rise = Math.atan2(world.terrain(x + ux, z + uz) - world.terrain(x - ux, z - uz), 2.4);
      m.compose(new THREE.Vector3(x, world.terrain(x, z) - 0.03, z), q.setFromEuler(e.set(-rise, yaw, 0, 'YXZ')), new THREE.Vector3(1, 1, len));
      mesh.setMatrixAt(i, m);
    });
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    this.small.push(mesh);
    return mesh;
  }

  /** Roadways of the bridges. */
  private decks(mat: THREE.Material): THREE.Mesh[] {
    const { land } = this;
    return land.data.bridges.map((b) => {
      const line = points(b.at);
      const pos: number[] = [];
      line.forEach((_, i) => {
        if (!i) return;
        const edge = (k: number, side: number): [number, number, number] => {
          const [dx, dz] = along(line, k);
          const p = line[k]!;
          const off = side * (b.half / 10 + 0.3);
          return [p[0] + dz * off, land.heightAt(...p) + 0.01, p[1] - dx * off];
        };
        const [p, q, r, s] = [edge(i - 1, 1), edge(i, 1), edge(i, -1), edge(i - 1, -1)];
        pos.push(...p, ...s, ...r, ...p, ...r, ...q);
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      const n = g.getAttribute('normal');
      for (let i = 0; i < n.count; i++) if (n.getY(i) < 0) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      return mesh;
    });
  }
}
