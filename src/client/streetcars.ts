// Shows the streetcars of a map where the match says they are, with their sounds.

import * as THREE from 'three/webgpu';
import type { Run } from '../shared/tram.ts';
import type { Sound } from './audio.ts';
import { material } from './fleeing.ts';
import { POLE, streetcar, streetcarWreck, trolley, WIRE } from './gfx/streetcar.ts';
import type { NetGame } from './netgame.ts';
import type { View } from './view.ts';

let shapes: { body: THREE.BufferGeometry; wreck: THREE.BufferGeometry; pole: THREE.BufferGeometry } | null = null;

interface Car {
  group: THREE.Group;
  body: THREE.Mesh;
  wreck: THREE.Mesh;
  /** Trolley poles at the front and at the rear. The one that trails is up. */
  poles: [THREE.Group, THREE.Group];
  up: number;
  /** Seconds until it may ring again. */
  quiet: number;
}

export class Streetcars {
  private readonly net: NetGame;
  private readonly sound: Sound;
  private readonly cars: Car[];

  constructor(view: View, sound: Sound, net: NetGame) {
    this.net = net;
    this.sound = sound;
    shapes ??= { body: streetcar(), wreck: streetcarWreck(), pole: trolley() };
    const { body, wreck, pole } = shapes;
    this.cars = net.world.trams.map(() => {
      const mesh = (g: THREE.BufferGeometry): THREE.Mesh => {
        const o = new THREE.Mesh(g, material());
        o.castShadow = o.receiveShadow = true;
        return o;
      };
      const car: Car = { group: new THREE.Group(), body: mesh(body), wreck: mesh(wreck), poles: [new THREE.Group(), new THREE.Group()], up: 1, quiet: 0 };
      car.poles.forEach((p, i) => {
        p.position.set(0, POLE.y + 0.1, i ? -POLE.z : POLE.z);
        // Each one points to its own end.
        p.rotation.order = 'YXZ';
        p.rotation.y = i ? Math.PI : 0;
        p.add(mesh(pole));
        car.body.add(p);
      });
      car.group.add(car.body, car.wreck);
      view.stage.scene.add(car.group);
      return car;
    });
  }

  update(dt: number): void {
    const { net, sound } = this;
    const { world } = net;
    const line = world.line!;
    this.cars.forEach((car, i) => {
      car.quiet -= dt;
      const { u, v } = net.tram(i, dt);
      const p = line.at(u);
      const broken = world.state[world.trams[i]!.id] !== 0;
      car.group.visible = !p.away;
      car.body.visible = !broken;
      car.wreck.visible = broken;
      const [f, r] = [world.plan.height(...p.front), world.plan.height(...p.rear)];
      car.group.position.set(p.x, (f + r) / 2 + 0.04, p.z);
      car.group.rotation.set(-Math.atan2(f - r, Math.hypot(p.front[0] - p.rear[0], p.front[1] - p.rear[1])), p.yaw, 0, 'YXZ');
      const lift = Math.asin((WIRE - POLE.y - 0.1) / POLE.length);
      car.up += ((p.back ? 0 : 1) - car.up) * Math.min(1, dt * 2);
      car.poles[0].rotation.x = -lift * (1 - car.up);
      car.poles[1].rotation.x = -lift * car.up;
      sound.tram(i, p.x, car.group.position.y + 0.5, p.z, broken || p.away ? 0 : v);
    });
  }

  /** Rings when it sets off and when something stands on the tracks. */
  ring(n: number, run: Run): void {
    const car = this.cars[n];
    if (!run.bell || !car || car.quiet > 0) return;
    car.quiet = 2.5;
    const p = this.net.world.line!.at(run.u);
    if (!p.away) this.sound.gong(p.x, this.net.world.plan.height(p.x, p.z) + 1, p.z, run.goal ? 2 : 4);
  }

  end(): void {
    for (const c of this.cars.splice(0)) c.group.removeFromParent();
    for (let i = 0; i < 4; i++) this.sound.tram(i, 0, 0, 0, 0);
  }
}
