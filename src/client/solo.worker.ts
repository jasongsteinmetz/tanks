// Runs a single-player match away from the page's main thread.

import { DT, Mode, Team } from '../shared/config.ts';
import { addMade } from '../shared/maps.ts';
import type { Seat } from '../shared/match.ts';
import { type ClientMessage, decodeInput } from '../shared/protocol.ts';
import { applyScene } from '../shared/scenes.ts';
import { addMates, Session } from '../shared/session.ts';
import type { WorkerCommand } from './workerlink.ts';

const post = (data: string | ArrayBuffer): void => (self as unknown as { postMessage: (d: unknown) => void }).postMessage(data);

let session: Session | null = null;
let seat: Seat | null = null;
let paused = false;
let due = 0;

self.onmessage = (e: MessageEvent<ArrayBuffer | ClientMessage | WorkerCommand>) => {
  const msg = e.data;
  if (msg instanceof ArrayBuffer) {
    const f = decodeInput(msg);
    if (f && session && seat && !paused) session.input(seat, f);
    return;
  }
  switch (msg.t) {
    case 'begin':
      if (msg.made) addMade(msg.made);
      session = new Session({ seed: msg.seed, map: msg.map, sky: msg.sky, mode: Mode.Solo, level: msg.level });
      seat = session.match.addSeat(1, msg.name, Team.A, true, msg.tank);
      addMates(session.match, msg.mates);
      session.watch(seat, post);
      due = performance.now();
      loop();
      break;
    case 'pause':
      paused = msg.on;
      due = performance.now();
      break;
    case 'scene':
      if (session && seat) applyScene(session.match, seat, msg.name);
      break;
    case 'lag':
      post(JSON.stringify({ t: 'lag', n: msg.n }));
      break;
    case 'mark':
      if (session && seat) session.mark(seat, msg.x, msg.z);
      break;
    case 'air':
      if (session && seat && !paused) session.air(seat, msg.x, msg.z);
      break;
  }
};

function loop(): void {
  const now = performance.now();
  if (now - due > 300) due = now;
  while (!paused && session && now >= due) {
    session.step();
    due += DT * 1000;
    if (session.match.over) return;
  }
  setTimeout(loop, Math.max(1, due - performance.now()));
}
