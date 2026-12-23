// Values that many shaders share, such as time, weather and light from the sky.

import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';

export const env = {
  time: uniform(0),
  /** Brightness of lightning and distant blasts, and the direction they come from. */
  flash: uniform(0),
  flashColor: uniform(new THREE.Color(0.75, 0.85, 1)),
  flashDir: uniform(new THREE.Vector3(0, 0.4, 1).normalize()),
  /** Wind along x and z in metres per second. */
  wind: uniform(new THREE.Vector2(3.2, 1.4)),
  gust: uniform(0.5),
  camera: uniform(new THREE.Vector3()),
  fogColor: uniform(new THREE.Color(0.012, 0.016, 0.022)),
  fogDensity: uniform(0.0085),
  /** 0 with the city lit, 1 once most of it has gone dark. */
  dark: uniform(0),
  /** The player's tank, which presses grass down. */
  tank: uniform(new THREE.Vector3(0, -100, 0)),
};
