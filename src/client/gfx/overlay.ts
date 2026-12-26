// See-through things such as smoke, rain and light cones must not disturb what the
// reflection and shading passes know about the surfaces behind them.

import type * as THREE from 'three/webgpu';
import { AdditiveBlending } from 'three/webgpu';
import { mrt, vec4 } from 'three/tsl';

/** Held weakly: a map that is thrown away takes its materials along. */
const overlays = new Set<WeakRef<THREE.NodeMaterial>>();
let extra = false;

const apply = (m: THREE.NodeMaterial): void => {
  m.mrtNode = extra ? mrt({ normal: vec4(0), info: vec4(0), velocity: vec4(0) }) : null;
  m.needsUpdate = true;
};

export function overlay<M extends THREE.NodeMaterial>(m: M): M {
  // Light that only adds up looks the same in any order, so both sides fit into one draw.
  if (m.blending === AdditiveBlending) m.forceSinglePass = true;
  overlays.add(new WeakRef(m));
  apply(m);
  return m;
}

/** Tells every such material whether the scene is drawn with extra targets. */
export function setExtraTargets(on: boolean): void {
  if (on === extra) return;
  extra = on;
  for (const ref of overlays) {
    const m = ref.deref();
    if (m) apply(m);
    else overlays.delete(ref);
  }
}
