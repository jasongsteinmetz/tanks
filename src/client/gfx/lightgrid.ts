// Lights for a whole city at a small, fixed price. The ground around the camera is divided
// into squares, and each square lists the few lights that matter most there. A pixel only
// works through the list of its own square. Lamps with shadows keep three.js's own path.

import * as THREE from 'three/webgpu';
import { Break, cameraViewMatrix, directPointLight, dot, floor, Fn, If, int, ivec2, Loop, positionWorld, smoothstep, textureLoad, uniform, vec4 } from 'three/tsl';

/** Size of a square in metres, and squares along one side. */
const CELL = 8;
const N = 50;
/** Longest list a square can hold. Four numbers fit in one texel. */
export const MAX_PER_CELL = 12;
const TEXELS = MAX_PER_CELL / 4;
export const MAX_LIGHTS = 160;

export interface GridLight {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  range: number;
  decay: number;
  /** Cone of a headlight, or null. */
  cone: { dx: number; dy: number; dz: number; angle: number; soft: number } | null;
}

export class LightGrid {
  private readonly lightData = new Float32Array(MAX_LIGHTS * 3 * 4);
  private readonly cellData = new Float32Array(N * TEXELS * N * 4);
  private readonly rank = new Float32Array(N * N * MAX_PER_CELL);
  private readonly used = new Uint8Array(N * N);
  readonly lights = new THREE.DataTexture(this.lightData, MAX_LIGHTS, 3, THREE.RGBAFormat, THREE.FloatType);
  readonly cells = new THREE.DataTexture(this.cellData, N * TEXELS, N, THREE.RGBAFormat, THREE.FloatType);
  readonly corner = uniform(new THREE.Vector2());
  private count = 0;
  private ox = 0;
  private oz = 0;
  /** How many lights one pixel may use. */
  perCell = 8;

  begin(x: number, z: number): void {
    this.count = 0;
    this.cellData.fill(0);
    this.used.fill(0);
    this.ox = (Math.floor(x / CELL) - N / 2) * CELL;
    this.oz = (Math.floor(z / CELL) - N / 2) * CELL;
    this.corner.value.set(this.ox, this.oz);
  }

  add(l: GridLight): void {
    if (this.count >= MAX_LIGHTS) return;
    const id = this.count++;
    const d = this.lightData;
    const row = MAX_LIGHTS * 4;
    let o = id * 4;
    d[o] = l.x;
    d[o + 1] = l.y;
    d[o + 2] = l.z;
    d[o + 3] = l.range;
    o += row;
    d[o] = l.r;
    d[o + 1] = l.g;
    d[o + 2] = l.b;
    d[o + 3] = l.decay;
    o += row;
    const c = l.cone;
    if (c) {
      const edge = Math.cos(c.angle);
      const scale = 1 / Math.max(Math.cos(c.angle * (1 - c.soft)) - edge, 1e-4);
      const len = Math.hypot(c.dx, c.dy, c.dz) || 1;
      d[o] = (-c.dx / len) * scale;
      d[o + 1] = (-c.dy / len) * scale;
      d[o + 2] = (-c.dz / len) * scale;
      d[o + 3] = edge * scale;
    } else {
      d[o] = d[o + 1] = d[o + 2] = 0;
      d[o + 3] = -1;
    }
    const power = Math.max(l.r, l.g, l.b);
    const half = CELL * 0.71;
    const i0 = Math.max(0, Math.floor((l.x - l.range - this.ox) / CELL));
    const i1 = Math.min(N - 1, Math.floor((l.x + l.range - this.ox) / CELL));
    const j0 = Math.max(0, Math.floor((l.z - l.range - this.oz) / CELL));
    const j1 = Math.min(N - 1, Math.floor((l.z + l.range - this.oz) / CELL));
    const flat = c ? Math.hypot(c.dx, c.dz) || 1 : 1;
    for (let j = j0; j <= j1; j++) {
      const dz = this.oz + (j + 0.5) * CELL - l.z;
      for (let i = i0; i <= i1; i++) {
        const dx = this.ox + (i + 0.5) * CELL - l.x;
        const far = Math.hypot(dx, dz);
        const near = Math.max(0, far - half);
        if (near > l.range) continue;
        if (c && far > half * 1.5) {
          // Squares beside the cone get nothing.
          const off = Math.acos(Math.min(1, (dx * c.dx + dz * c.dz) / (far * flat)));
          if (off > c.angle + Math.asin(Math.min(1, half / far))) continue;
        }
        const fall = 1 - (near / l.range) ** 4;
        this.insert(j * N + i, id + 1, (power * fall * fall) / (near * near + 6));
      }
    }
  }

  /** Keeps each list sorted by importance and drops what no longer fits. */
  private insert(cell: number, id: number, score: number): void {
    const { rank, cellData, used, perCell } = this;
    const base = cell * MAX_PER_CELL;
    let n = used[cell]!;
    if (n >= perCell && rank[base + perCell - 1]! >= score) return;
    if (n < perCell) used[cell] = ++n;
    let k = n - 1;
    const at = Math.floor(cell / N) * N * TEXELS * 4 + (cell % N) * MAX_PER_CELL;
    for (; k > 0 && rank[base + k - 1]! < score; k--) {
      rank[base + k] = rank[base + k - 1]!;
      cellData[at + k] = cellData[at + k - 1]!;
    }
    rank[base + k] = score;
    cellData[at + k] = id;
  }

  end(): void {
    this.lights.needsUpdate = true;
    this.cells.needsUpdate = true;
  }
}

class GridLightsNode extends THREE.LightsNode {
  static get type(): string {
    return 'GridLightsNode';
  }

  private readonly grid: LightGrid;

  constructor(grid: LightGrid) {
    super();
    this.grid = grid;
  }

  setupLights(builder: THREE.NodeBuilder, lightNodes: THREE.LightingNode[]): void {
    const { grid } = this;
    const { reflectedLight } = builder.context as unknown as { reflectedLight: { directDiffuse: THREE.Node; directSpecular: THREE.Node } };
    // Both sums are changed inside a loop, so they have to exist before it.
    (reflectedLight.directDiffuse as unknown as { toStack(): void }).toStack();
    (reflectedLight.directSpecular as unknown as { toStack(): void }).toStack();
    super.setupLights(builder, lightNodes);
    Fn(() => {
      const place = positionWorld.xz.sub(grid.corner).div(CELL).toVar();
      const cx = int(floor(place.x)).toVar();
      const cy = int(floor(place.y)).toVar();
      If(cx.greaterThanEqual(0).and(cy.greaterThanEqual(0)).and(cx.lessThan(N)).and(cy.lessThan(N)), () => {
        Loop(MAX_PER_CELL, ({ i }) => {
          const k = int(i);
          const four = textureLoad(grid.cells, ivec2(cx.mul(TEXELS).add(k.div(4)), cy));
          const id = int((four as unknown as { element(n: THREE.Node): THREE.Node<'float'> }).element(k.mod(4)).add(0.5)).toVar();
          If(id.equal(0), () => {
            Break();
          });
          const a = textureLoad(grid.lights, ivec2(id.sub(1), 0)).toVar();
          const to = a.xyz.sub(positionWorld).toVar();
          const cone = textureLoad(grid.lights, ivec2(id.sub(1), 2));
          const spread = smoothstep(0, 1, dot(to.normalize(), cone.xyz).sub(cone.w)).toVar();
          If(dot(to, to).lessThan(a.w.mul(a.w)).and(spread.greaterThan(0)), () => {
            const b = textureLoad(grid.lights, ivec2(id.sub(1), 1)).toVar();
            const lightVector = cameraViewMatrix.mul(vec4(to, 0)).xyz;
            this.setupDirectLight(builder, this as unknown as THREE.Node, directPointLight({ color: b.rgb.mul(spread), lightVector, cutoffDistance: a.w, decayExponent: b.w } as never) as never);
          });
        });
      });
    }, 'void')();
  }

  get hasLights(): boolean {
    return true;
  }
}

export class GridLighting extends THREE.Lighting {
  private readonly grid: LightGrid;

  constructor(grid: LightGrid) {
    super();
    this.grid = grid;
  }

  createNode(lights: THREE.Light[] = []): THREE.LightsNode {
    return new GridLightsNode(this.grid).setLights(lights);
  }
}

