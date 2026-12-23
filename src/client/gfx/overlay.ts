// See-through things such as smoke, rain and light cones must not disturb what the
// reflection and shading passes know about the surfaces behind them.

import type * as THREE from 'three/webgpu';
import { mrt, vec4 } from 'three/tsl';

const overlays = new Set<THREE.NodeMaterial>();
let extra = false;

const apply = (m: THREE.NodeMaterial): void => {
  m.mrtNode = extra ? mrt({ normal: vec4(0), info: vec4(0), velocity: vec4(0) }) : null;
  m.needsUpdate = true;
};

export function overlay<M extends THREE.NodeMaterial>(m: M): M {
  overlays.add(m);
  apply(m);
  m.addEventListener('dispose', () => overlays.delete(m));
  return m;
}

/** Tells every such material whether the scene is drawn with extra targets. */
export function setExtraTargets(on: boolean): void {
  if (on === extra) return;
  extra = on;
  for (const m of overlays) apply(m);
}
