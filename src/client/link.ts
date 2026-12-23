// Ways to reach a match: a WebSocket to the server, or a worker in this browser.
// The game only knows the Link interface, so the transport can be replaced.

import type { ClientMessage } from '../shared/protocol.ts';

export interface Link {
  send(data: ArrayBuffer | ClientMessage): void;
  close(): void;
  onMessage: (data: string | ArrayBuffer) => void;
  onClose: (reason: string) => void;
}

/** Makes a connection worse on purpose, for testing. Times are in milliseconds. */
export interface BadLine {
  /** Added round-trip delay. */
  delay: number;
  jitter: number;
  /** Share of messages that arrive late, as after a lost packet. */
  loss: number;
}

export const badLine: BadLine = { delay: 0, jitter: 0, loss: 0 };

/** Delivers messages in order after the simulated delay. */
class Pipe {
  private last = 0;

  pass(run: () => void): void {
    if (!badLine.delay && !badLine.jitter && !badLine.loss) return run();
    const now = performance.now();
    const lost = Math.random() < badLine.loss ? 120 + badLine.delay : 0;
    this.last = Math.max(this.last, now + badLine.delay / 2 + Math.random() * badLine.jitter + lost);
    setTimeout(run, this.last - now);
  }
}

export class SocketLink implements Link {
  onMessage: Link['onMessage'] = () => {};
  onClose: Link['onClose'] = () => {};
  private readonly sock: WebSocket;
  private readonly up = new Pipe();
  private readonly down = new Pipe();
  private done = false;

  constructor(url: string, onOpen: () => void) {
    this.sock = new WebSocket(url);
    this.sock.binaryType = 'arraybuffer';
    this.sock.onopen = onOpen;
    this.sock.onmessage = (e) => this.down.pass(() => !this.done && this.onMessage(e.data as string | ArrayBuffer));
    this.sock.onclose = (e) => {
      if (this.done) return;
      this.done = true;
      this.onClose(e.reason);
    };
  }

  send(data: ArrayBuffer | ClientMessage): void {
    this.up.pass(() => {
      if (this.sock.readyState === WebSocket.OPEN) this.sock.send(data instanceof ArrayBuffer ? data : JSON.stringify(data));
    });
  }

  close(): void {
    this.done = true;
    this.sock.close();
  }
}

export type WorkerCommand = { t: 'begin'; seed: number; name: string } | { t: 'pause'; on: boolean };

export class WorkerLink implements Link {
  onMessage: Link['onMessage'] = () => {};
  onClose: Link['onClose'] = () => {};
  private readonly worker: Worker;
  private readonly up = new Pipe();
  private readonly down = new Pipe();
  private done = false;

  constructor(seed: number, name: string) {
    this.worker = new Worker(new URL('./solo.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<string | ArrayBuffer>) => this.down.pass(() => !this.done && this.onMessage(e.data));
    this.worker.onerror = (e) => {
      console.error('single-player match failed', e.message);
      if (!this.done) this.onClose('The match stopped because of an error.');
    };
    this.command({ t: 'begin', seed, name });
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
