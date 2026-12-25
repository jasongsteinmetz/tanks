// The connection to a single-player match, which runs in a worker inside the page.

import type { Level, MapId, TankClass } from '../shared/config.ts';
import type { Goal } from '../shared/goals.ts';
import type { PlaceData } from '../shared/place.ts';
import type { ClientMessage } from '../shared/protocol.ts';
import type { Scene } from '../shared/scenes.ts';
import type { Sky } from '../shared/sky.ts';
import { type Link, Pipe } from './link.ts';
// Packed into the page, so that single player starts even when the server went off meanwhile.
import SoloWorker from './solo.worker.ts?worker&inline';

export type WorkerCommand = { t: 'begin'; seed: number; map: MapId; sky: Sky; name: string; level: Level; mates: number; tank: TankClass; made?: PlaceData | undefined; maze: number; goal: Goal } | { t: 'pause'; on: boolean } | { t: 'scene'; name: Scene };

export class WorkerLink implements Link {
  onMessage: Link['onMessage'] = () => {};
  onClose: Link['onClose'] = () => {};
  private readonly worker: Worker;
  private readonly up = new Pipe();
  private readonly down = new Pipe();
  private done = false;

  constructor(seed: number, map: MapId, sky: Sky, name: string, level: Level, mates: number, tank: TankClass, maze: number, goal: Goal, made?: PlaceData) {
    this.worker = new SoloWorker();
    this.worker.onmessage = (e: MessageEvent<string | ArrayBuffer>) => this.down.pass(() => !this.done && this.onMessage(e.data));
    this.worker.onerror = (e) => {
      console.error('single-player match failed', e.message);
      if (!this.done) this.onClose('The match stopped because of an error.');
    };
    this.command({ t: 'begin', seed, map, sky, name, level, mates, tank, maze, goal, made });
  }

  command(c: WorkerCommand): void {
    this.worker.postMessage(c);
  }

  send(data: ArrayBuffer | ClientMessage): void {
    this.up.pass(() => !this.done && this.worker.postMessage(data));
  }

  close(): void {
    this.done = true;
    this.worker.terminate();
  }
}
