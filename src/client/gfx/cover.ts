// Snow that lies on whatever faces the sky.

import type * as THREE from 'three/webgpu';
import { mix, smoothstep, vec3 } from 'three/tsl';
import { env } from './env.ts';

type Float = THREE.Node<'float'>;
type Vec3 = THREE.Node<'vec3'>;

/**
 * Covers a finished material. `up` is how far the surface faces the sky, `grain` a noise that frays
 * the edges, and `share` how much of the snow stays there.
 */
export function snowed(mat: THREE.MeshStandardNodeMaterial, up: Float, grain: Float, share: Float | number = 1): void {
  const k = env.snow.mul(smoothstep(0.3, 0.62, up.add(grain.sub(0.5).mul(0.55)))).mul(share);
  const snow = vec3(0.74, 0.78, 0.84).mul(grain.mul(0.16).add(0.88));
  mat.colorNode = mix(mat.colorNode as Vec3, snow, k);
  mat.roughnessNode = mix(mat.roughnessNode as Float, 0.82, k);
  if (mat.metalnessNode) mat.metalnessNode = (mat.metalnessNode as Float).mul(k.oneMinus());
}
