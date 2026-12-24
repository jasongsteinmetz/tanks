import * as THREE from 'three/webgpu';

/** Matrix that puts a template at a solid's place. */
export function matrixOf(s: { x: number; z: number; yaw: number }, y: number, out: THREE.Matrix4, scale = 1): THREE.Matrix4 {
  return out.makeRotationY(s.yaw).scale(new THREE.Vector3(scale, scale, scale)).setPosition(s.x, y, s.z);
}

