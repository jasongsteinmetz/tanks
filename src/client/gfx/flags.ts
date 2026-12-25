// The two flags of a match about flags: a pole with a waving cloth, at home, on the ground or on a tank.

import * as THREE from 'three/webgpu';
import { float, positionLocal, sin, vec3 } from 'three/tsl';
import type { Flag } from '../../shared/goals.ts';
import type { World } from '../../shared/world.ts';
import { env } from './env.ts';
import { beacon } from './extras.ts';

const COLORS = [0x2f8fe8, 0xf0781e] as const;

export class Flags {
  readonly group = new THREE.Group();
  private readonly list: { pole: THREE.Group; ring: THREE.Mesh; x: number; z: number }[];

  constructor(world: World, flags: readonly Flag[]) {
    const rod = new THREE.CylinderGeometry(0.07, 0.09, 6.4, 8).translate(0, 3.2, 0);
    const steel = new THREE.MeshStandardNodeMaterial({ color: 0xb9bcc0, roughness: 0.45, metalness: 0.7 });
    const sheet = new THREE.PlaneGeometry(2.9, 1.8, 14, 4).translate(1.5, 5.4, 0);
    this.list = flags.map((f, team) => {
      const cloth = new THREE.MeshStandardNodeMaterial({ color: COLORS[team]!, roughness: 0.85, side: THREE.DoubleSide });
      // Bright enough to be found at night.
      cloth.emissive.set(COLORS[team]!).multiplyScalar(0.35);
      const p = positionLocal;
      cloth.positionNode = p.add(vec3(0, 0, sin(p.x.mul(2.6).sub(env.time.mul(6))).mul(p.x).mul(float(0.09))));
      const pole = new THREE.Group();
      pole.add(new THREE.Mesh(rod, steel), new THREE.Mesh(sheet, cloth));
      pole.traverse((o) => { o.castShadow = true; });
      const ring = beacon(COLORS[team]!, 6.5, 2.6);
      ring.position.set(f.home.x, world.ground(f.home.x, f.home.z, 2) - 0.6, f.home.z);
      this.group.add(pole, ring);
      return { pole, ring, x: f.x, z: f.z };
    });
  }

  /** Puts each flag where it is. `tank` finds the tank that carries one, as it is drawn. */
  update(world: World, flags: readonly Flag[], tank: (id: number) => THREE.Object3D | undefined): void {
    flags.forEach((f, i) => {
      const { pole } = this.list[i]!;
      const on = f.by >= 0 ? tank(f.by) : undefined;
      // A tank out of sight takes the flag along.
      pole.visible = f.by < 0 || on !== undefined;
      if (on) pole.position.set(on.position.x, on.position.y + 1.6, on.position.z);
      else pole.position.set(f.x, world.ground(f.x, f.z, 2), f.z);
      pole.rotation.z = f.lost ? 0.35 : 0;
    });
  }
}
