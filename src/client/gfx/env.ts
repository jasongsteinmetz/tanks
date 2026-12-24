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
  /** 1 by day, whatever the weather. */
  day: uniform(0),
  /** How hard it rains. */
  rain: uniform(1),
  /** 1 in the evening. */
  dusk: uniform(0),
  /** How wet everything is. */
  wet: uniform(1),
  /** 1 when a film of water lies on cobbles and tiles. */
  film: uniform(0),
  /** 1 when snow lies on everything. */
  snow: uniform(0),
  /** How much of the sky is behind clouds, and how much of it behind fog, falling snow or dust. */
  cloud: uniform(1),
  thick: uniform(0),
  /** 1 where sand and pale dust lie on everything. */
  sand: uniform(0),
  /** Light that smoke and dust catch from the sky. */
  ambient: uniform(new THREE.Color(0.035, 0.042, 0.055)),
  sunDir: uniform(new THREE.Vector3(-0.45, 0.8, 0.35).normalize()),
  /** The player's tank, which presses grass down. */
  tank: uniform(new THREE.Vector3(0, -100, 0)),
};
