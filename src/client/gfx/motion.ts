// How far everything moves on the screen from one picture to the next, for the motion blur.

import type * as THREE from 'three/webgpu';
import { modelViewMatrix, positionLocal, sub, vec4, velocity } from 'three/tsl';

type Mat4 = THREE.Node<'mat4'>;
interface Moved extends THREE.Node {
  currentProjectionMatrix: Mat4;
  previousProjectionMatrix: Mat4;
  previousCameraViewMatrix: Mat4;
  previousModelWorldMatrix: Mat4;
}

/**
 * The way three.js works this out, it takes the corners of a shape as they are stored for their
 * place in the last picture. Grass, forests, tracks and everything that has fallen get their
 * places from the shader, so they would seem to rush across the screen and be smeared. This takes
 * the place that the shader found, and only follows the camera and the object itself.
 */
export class Motion extends (velocity.constructor as new () => Moved) {
  override setup(): THREE.Node {
    const on = (m: Mat4): THREE.Node<'vec2'> => {
      const p = m.mul(vec4(positionLocal, 1)) as unknown as THREE.Node<'vec4'>;
      return p.xy.div(p.w) as THREE.Node<'vec2'>;
    };
    return sub(on(this.currentProjectionMatrix.mul(modelViewMatrix) as Mat4), on(this.previousProjectionMatrix.mul(this.previousCameraViewMatrix).mul(this.previousModelWorldMatrix) as Mat4));
  }
}
