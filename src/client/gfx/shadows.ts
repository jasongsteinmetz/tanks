// Shadows of the sun over a whole map. A fine picture around the camera is drawn for every frame, as before.
// Beyond it a second picture holds everything that stands still, and is only drawn again when something falls.

import * as THREE from 'three/webgpu';
import { float, Fn, If, lightShadowMatrix, max, mix, positionWorld, shadow, smoothstep, vec4 } from 'three/tsl';

/** Things that stand still and throw shadows are on this layer too. */
export const STILL = 3;

/** Stands in for the sun, so that three.js does not count it as another light. */
class Stand extends THREE.Object3D {
  readonly target = new THREE.Object3D();
  castShadow = true;
  shadow!: THREE.DirectionalLightShadow;
}

export class WideShadow extends THREE.ShadowBaseNode {
  private readonly sun: THREE.DirectionalLight;
  private readonly stand = new Stand();
  private readonly fine;
  private readonly wide;
  /** Times at which the wide picture has to be drawn again, in seconds. */
  private readonly due: number[] = [];

  constructor(sun: THREE.DirectionalLight, scene: THREE.Scene, size: number) {
    super(sun);
    this.sun = sun;
    const far = (this.stand.shadow = sun.shadow.clone() as THREE.DirectionalLightShadow);
    far.camera = sun.shadow.camera.clone();
    far.map = null;
    far.mapSize.set(size, size);
    far.autoUpdate = false;
    far.camera.layers.set(STILL);
    scene.add(this.stand, this.stand.target);
    this.fine = shadow(sun, sun.shadow);
    this.wide = shadow(this.stand as unknown as THREE.Light, far);
  }

  /** Covers a square of ground of this half width, for light from this direction. */
  cover(half: number, dir: THREE.Vector3): void {
    const { stand } = this;
    const { camera } = stand.shadow;
    // Whichever way up the picture wastes the least room.
    let best = Infinity;
    for (const up of [new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(1, 0, 1).normalize(), new THREE.Vector3(1, 0, -1).normalize()]) {
      const m = new THREE.Matrix4().lookAt(dir, new THREE.Vector3(), up).invert();
      const box = new THREE.Box3();
      for (const x of [-half, half]) for (const z of [-half, half]) for (const y of [-12, 45]) box.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(m));
      const area = Math.max(box.max.x - box.min.x, box.max.y - box.min.y);
      if (area >= best) continue;
      best = area;
      camera.up.copy(up);
      Object.assign(camera, { left: box.min.x, right: box.max.x, bottom: box.min.y, top: box.max.y });
    }
    const away = half * 1.5 + 250;
    camera.near = 1;
    camera.far = away * 2;
    camera.updateProjectionMatrix();
    stand.position.copy(dir).multiplyScalar(away);
    stand.target.position.set(0, 0, 0);
    stand.updateMatrixWorld();
    stand.target.updateMatrixWorld();
    // As wide as one point of the picture, or surfaces would shade themselves.
    const texel = best / stand.shadow.mapSize.x;
    stand.shadow.normalBias = texel * 1.6;
    stand.shadow.bias = (-texel * 1.2) / (camera.far - camera.near);
    this.due.length = 0;
    this.again(0, 0.5);
  }

  /** Draws the wide picture again after so many seconds. */
  again(...after: number[]): void {
    const now = performance.now() / 1000;
    for (const s of after) {
      const at = now + s;
      // Many things may fall within a moment. One picture is enough for all of them.
      if (!this.due.some((d) => d >= at && d < at + 0.7)) this.due.push(at);
    }
  }

  /** Whether the next frame has to show everything that stands still, however far away. */
  ready(): boolean {
    const now = performance.now() / 1000;
    let hit = false;
    for (let i = this.due.length - 1; i >= 0; i--) {
      if (this.due[i]! > now) continue;
      this.due.splice(i, 1);
      hit = true;
    }
    if (hit) this.stand.shadow.needsUpdate = true;
    return this.stand.shadow.needsUpdate;
  }

  override setup(): THREE.Node {
    const { fine, wide, sun } = this;
    return Fn((_: unknown, builder: THREE.NodeBuilder) => {
      this.setupShadowPosition(builder);
      const at = lightShadowMatrix(sun).mul(vec4(positionWorld, 1)).xy.sub(0.5).abs();
      const out = smoothstep(0.42, 0.49, max(at.x, at.y)).toVar();
      const lit = float(1).toVar();
      If(out.lessThan(1), () => {
        lit.assign(fine as unknown as THREE.Node<'float'>);
      });
      If(out.greaterThan(0), () => {
        lit.assign(mix(lit, wide as unknown as THREE.Node<'float'>, out));
      });
      return lit;
    })() as unknown as THREE.Node;
  }

  override dispose(): void {
    this.fine.dispose();
    this.wide.dispose();
    this.stand.shadow.map?.dispose();
    this.stand.target.removeFromParent();
    this.stand.removeFromParent();
    super.dispose();
  }
}
