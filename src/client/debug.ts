// A small panel for testing: jumps to prepared scenes, starts far-off events and makes the
// connection worse. It appears only when the address contains ?debug.

import { SCENES, type Scene } from '../shared/scenes.ts';
import type { Show } from './director.ts';
import type { Game } from './game.ts';
import { badLine } from './link.ts';
import { WorkerLink } from './workerlink.ts';

const SHOWS: readonly Show[] = ['lightning', 'giant', 'nuke', 'rockets', 'blast', 'flee', 'birds'];

export function debugPanel(ui: HTMLElement, game: () => { game: Game; link: unknown } | null): void {
  const box = document.createElement('details');
  box.className = 'dev';
  const head = document.createElement('summary');
  head.textContent = 'Test panel';
  box.append(head);
  const row = (names: readonly string[], run: (n: string) => void): void => {
    const r = document.createElement('div');
    for (const n of names) {
      const b = document.createElement('button');
      b.textContent = n;
      b.onclick = () => run(n);
      r.append(b);
    }
    box.append(r);
  };
  row(SCENES, (n) => {
    const link = game()?.link;
    if (link instanceof WorkerLink) link.command({ t: 'scene', name: n as Scene });
  });
  row(SHOWS, (n) => {
    const g = game()?.game;
    g?.director.show(n as Show, g.view.stage.camera);
  });
  const slider = (label: string, max: number, set: (v: number) => void): void => {
    const l = document.createElement('label');
    const i = document.createElement('input');
    const o = document.createElement('output');
    i.type = 'range';
    i.max = String(max);
    i.value = '0';
    o.textContent = '0';
    i.oninput = () => {
      set(Number(i.value));
      o.textContent = i.value;
    };
    l.append(label, i, o);
    box.append(l);
  };
  slider('Delay, ms', 400, (v) => (badLine.delay = v));
  slider('Jitter, ms', 100, (v) => (badLine.jitter = v));
  slider('Late messages, %', 10, (v) => (badLine.loss = v / 100));
  ui.append(box);
}
