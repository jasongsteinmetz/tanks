// Everything drawn over the match: tank state, map, compass, messages and the gunner's sight.

import * as THREE from 'three/webgpu';
import { Outcome } from '../shared/ballistics.ts';
import { COMMAND_TANKS, MapId, MATCH_SECONDS, Mode, overtimeOf, Part, Shell, SPECS, START_SMOKE, Team, VERSUS_TARGET } from '../shared/config.ts';
import { type GameEvent, SAY_LINES, type SeatInfo } from '../shared/events.ts';
import { clamp, saturate, wrapAngle } from '../shared/math.ts';
import { RIVER } from '../shared/city.ts';
import { STREAM_LINE } from '../shared/village.ts';
import type { Patch, World, Zone } from '../shared/world.ts';
import type { Game } from './game.ts';
import { env } from './gfx/env.ts';
import { ZOOMS } from './rig.ts';
import { Hints } from './hints.ts';
import { settings } from './settings.ts';
import { badLine } from './link.ts';

export const TEAM_CSS = ['#4fb0ff', '#ff9a3c', '#ff4a30'] as const;
export const TEAM_NAME = ['Blue', 'Orange', 'Machines'] as const;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Sets text and styles only when they change, because writing to the page is slow. */
class Cell {
  readonly e: HTMLElement;
  private text = '';
  private readonly css = new Map<string, string>();
  constructor(e: HTMLElement) {
    this.e = e;
  }
  set(text: string): void {
    if (text !== this.text) this.e.textContent = this.text = text;
  }
  style(k: string, v: string): void {
    if (this.css.get(k) === v) return;
    this.css.set(k, v);
    this.e.style.setProperty(k, v);
  }
  flag(name: string, on: boolean): void {
    this.style(`--${name}`, on ? '1' : '0');
    if (this.e.classList.contains(name) !== on) this.e.classList.toggle(name, on);
  }
}

const TANK_SVG = `<svg viewBox="-60 -60 120 120">
  <g class="hull"><rect class="p-tl" x="-22" y="-34" width="9" height="68" rx="2"/><rect class="p-tr" x="13" y="-34" width="9" height="68" rx="2"/>
  <path class="p-hull" d="M-12 -32 L-8 -36 H8 L12 -32 V32 H-12 Z"/><rect class="p-eng" x="-9" y="19" width="18" height="11" rx="1.5"/></g>
  <g class="tur"><path class="p-tur" d="M-9 -9 L-6 -13 H6 L9 -9 V11 L6 14 H-6 L-9 11 Z"/><rect class="p-gun" x="-1.6" y="-44" width="3.2" height="32"/></g></svg>`;

const SIGHT_SVG = `<svg viewBox="-500 -500 1000 1000" preserveAspectRatio="xMidYMid meet">
  <g class="ret"><path d="M0 0 L-14 17 M0 0 L14 17" stroke-width="2.4"/><path d="M-240 0 H-60 M60 0 H240 M0 60 V230" stroke-width="1.6"/>
  <path d="M-200 -7 V7 M-160 -7 V7 M-120 -7 V7 M-80 -7 V7 M80 -7 V7 M120 -7 V7 M160 -7 V7 M200 -7 V7" stroke-width="1.6"/>
  <path d="M-452 0 H-420 M420 0 H452 M0 -452 V-420 M0 420 V452" stroke-width="3"/><circle r="452" stroke-width="1.2" opacity=".5"/><g class="stadia"></g></g></svg>`;

interface Label {
  root: HTMLElement;
  name: Cell;
  bar: Cell;
  at: Cell;
  used: boolean;
}

export class Hud {
  private readonly g: Game;
  private readonly root = el('div', 'hud');
  private readonly cells: Record<string, Cell> = {};
  private readonly map = el('canvas', 'map');
  private readonly compass = el('canvas', 'compass');
  private readonly plan: HTMLCanvasElement;
  private readonly labels = new Map<string, Label>();
  private gear = 0;
  private gearAt = -1e9;
  private readonly labelBox = el('div', 'labels');
  private readonly feedBox = el('div', 'feed');
  private readonly sayBox = el('div', 'says');
  private readonly noticeBox = el('div', 'notices');
  private readonly hurtBox = el('div', 'hurts');
  private readonly bannerBox = el('div', 'banner');
  private readonly linesBox = el('div', 'lines');
  private readonly scores = el('div', 'scores');
  private readonly debug = el('pre', 'debug');
  private readonly hull: SVGGElement;
  private readonly turret: SVGGElement;
  private readonly reload: SVGCircleElement;
  private readonly stadia: SVGGElement;
  private readonly hurts: { e: HTMLElement; fx: number; fz: number; until: number }[] = [];
  private readonly v = new THREE.Vector3();
  private mapAt = 0;
  private flickerUntil = 0;
  private stadiaKey = '';
  private lastCount = -1;
  private showDebug = false;
  private hitUntil = 0;
  private lowAt = 0;
  private readonly hints = new Hints();

  constructor(ui: HTMLElement, g: Game) {
    this.g = g;
    const make = (name: string, cls: string, parent: HTMLElement = this.root): HTMLElement => {
      const e = el('div', cls);
      this.cells[name] = new Cell(e);
      parent.append(e);
      return e;
    };
    make('vignette', 'low');
    const sight = make('sight', 'sight');
    sight.innerHTML = SIGHT_SVG;
    this.stadia = sight.querySelector('.stadia')!;
    make('range', 'range', sight);
    make('mag', 'mag', sight);
    make('sightShell', 'sshell', sight);
    make('look', 'look');
    const gun = make('gun', 'gun');
    gun.innerHTML = '<svg viewBox="-24 -24 48 48"><circle class="back" r="15"/><circle class="load" r="15" pathLength="100" transform="rotate(-90)"/><circle class="dot" r="1.6"/></svg>';
    this.reload = gun.querySelector('.load')!;
    make('wait', 'wait', gun);
    make('mark', 'mark').innerHTML = '<svg viewBox="-20 -20 40 40"><path d="M-14 -14 L-6 -6 M14 -14 L6 -6 M-14 14 L-6 6 M14 14 L6 6"/></svg>';
    this.root.append(this.labelBox, this.hurtBox, this.noticeBox, this.bannerBox);

    const top = el('div', 'top');
    this.compass.width = 440;
    this.compass.height = 34;
    top.append(this.compass);
    const line = el('div', 'line');
    make('scoreA', 'score a', line);
    make('time', 'time', line);
    make('scoreB', 'score b', line);
    top.append(line);
    make('goal', 'goal', top);
    this.root.append(top);

    const left = el('div', 'left');
    const tank = make('tank', 'tank', left);
    tank.innerHTML = TANK_SVG;
    this.hull = tank.querySelector('.hull')!;
    this.turret = tank.querySelector('.tur')!;
    const state = el('div', 'state');
    left.append(state);
    make('parts', 'parts', state);
    const hp = el('div', 'hp');
    state.append(hp);
    make('hpBar', 'bar', hp);
    make('hpText', 'num', state);
    const surge = el('div', 'surge');
    state.append(surge);
    make('surge', 'bar', surge);
    // Speed in large figures, and the throttle as four steps that light up.
    const drive = el('div', 'drive');
    const pace = el('div', 'pace');
    make('speed', 'num', pace);
    pace.append(el('span', 'unit', 'km/h'));
    drive.append(pace);
    const gauge = make('gauge', 'gauge', drive);
    for (let i = 0; i < 4; i++) gauge.append(el('i'));
    make('gear', 'gear', drive);
    state.prepend(drive);
    this.root.append(left);
    make('shift', 'shift');

    const mid = el('div', 'mid');
    make('ap', 'shell', mid);
    make('he', 'shell', mid);
    make('smoke', 'shell small', mid);
    make('mends', 'shell small', mid);
    const mg = make('mgBox', 'shell small', mid);
    mg.append('MG');
    const heat = el('div', 'heat');
    mg.append(heat);
    make('mg', 'bar', heat);
    this.root.append(mid);
    make('hint', 'hint');

    this.map.width = this.map.height = 460;
    const right = el('div', 'right');
    right.append(this.map);
    this.root.append(right, this.feedBox, this.sayBox, this.linesBox, this.scores);
    make('link', 'poor');
    make('watch', 'watch');
    this.debug.hidden = true;
    this.root.append(this.debug);
    this.linesBox.hidden = this.scores.hidden = true;
    SAY_LINES.forEach((t, i) => {
      const row = el('div');
      row.append(el('b', '', String(i + 1)), t);
      this.linesBox.append(row);
    });
    ui.append(this.root);
    this.plan = drawPlan(g.net.world);
  }

  close(): void {
    this.root.remove();
  }

  hide(on: boolean): void {
    this.root.classList.toggle('off', on);
  }

  // ---- messages ----

  notice(text: string, kind: 'bad' | 'good' | 'hit', sub = ''): void {
    const e = el('div', kind, text);
    if (sub) e.append(el('small', '', sub));
    this.noticeBox.prepend(e);
    while (this.noticeBox.children.length > 4) this.noticeBox.lastChild!.remove();
    setTimeout(() => e.remove(), 1900);
  }

  hit(outcome: Outcome, damage: number, parts: number): void {
    const broke = this.partNames(parts);
    if (outcome === Outcome.Rack) this.notice('AMMO RACK', 'bad', 'turret blown off');
    else if (outcome === Outcome.Ricochet) this.notice('RICOCHET', 'bad', broke);
    else if (outcome === Outcome.NoPen) this.notice('NO PENETRATION', 'bad', [damage > 0 ? `${damage} damage` : '', broke].filter(Boolean).join(' · '));
    else if (outcome === Outcome.Pen) this.notice('PENETRATION', 'hit', [`${damage} damage`, broke].filter(Boolean).join(' · '));
    else if (damage > 0) this.notice('SPLASH', 'hit', `${damage} damage`);
    this.hitUntil = performance.now() + 420;
    this.cells.mark!.flag('kill', outcome === Outcome.Rack);
    this.cells.mark!.flag('weak', outcome === Outcome.Ricochet || outcome === Outcome.NoPen);
    this.g.sound.ui(outcome === Outcome.Pen || outcome === Outcome.Rack ? 'hit' : 'weak');
  }

  private partNames(parts: number): string {
    const out: string[] = [];
    if (parts & (Part.TrackL | Part.TrackR)) out.push('track broken');
    if (parts & Part.Engine) out.push('engine hit');
    if (parts & Part.Turret) out.push('turret ring hit');
    if (parts & Part.Gun) out.push('gun hit');
    if (parts & Part.Fire) out.push('on fire');
    return out.join(' · ');
  }

  /** Shows where a hit on the player came from. */
  hurt(fx: number, fz: number, outcome: Outcome, damage: number, parts: number): void {
    const e = el('div', damage > 0 ? 'hurt' : 'hurt light');
    e.append(el('i'));
    this.hurtBox.append(e);
    this.hurts.push({ e, fx, fz, until: performance.now() + 2200 });
    const broke = this.partNames(parts);
    if (broke) this.notice(broke.toUpperCase(), 'bad', 'hold E to repair');
    else if (outcome === Outcome.Ricochet) this.notice('SHELL BOUNCED OFF', 'good');
    else if (outcome === Outcome.NoPen) this.notice('ARMOUR HELD', 'good');
  }

  kill(e: Extract<GameEvent, { k: 'kill' }>): void {
    const row = el('div');
    const name = (text: string, team: Team): HTMLElement => {
      const n = el('b', '', text);
      n.style.color = TEAM_CSS[team]!;
      return n;
    };
    if (e.by) row.append(name(e.by, e.byTeam));
    row.append(el('i', e.rack ? 'rack' : 'boom', e.rack ? ' ✹ ' : ' ▸ '), name(e.victim, e.victimTeam));
    this.feedBox.prepend(row);
    while (this.feedBox.children.length > 5) this.feedBox.lastChild!.remove();
    setTimeout(() => row.remove(), 7000);
    if (e.by === this.g.net.seat?.name && e.byTeam === this.g.net.team) this.notice(e.rack ? 'AMMO RACK' : 'DESTROYED', e.rack ? 'bad' : 'hit', e.victim);
  }

  say(seat: number, text: string): void {
    const s = this.g.net.seats.find((o) => o.id === seat);
    const row = el('div');
    const n = el('b', '', s?.name ?? '');
    n.style.color = TEAM_CSS[s?.team ?? 0]!;
    row.append(n, ` ${text}`);
    this.sayBox.append(row);
    while (this.sayBox.children.length > 5) this.sayBox.firstChild!.remove();
    setTimeout(() => row.remove(), 6000);
  }

  banner(title: string, sub: string, bad = false): void {
    this.bannerBox.replaceChildren(el('div', bad ? 'bad' : '', title), el('small', '', sub));
    this.bannerBox.classList.remove('show');
    void this.bannerBox.offsetWidth;
    this.bannerBox.classList.add('show');
  }

  command(e: Extract<GameEvent, { k: 'command' }>): void {
    const { net } = this.g;
    if (net.mode === Mode.Versus) this.banner(e.team === net.team ? 'COMMAND TANK CREDITED' : 'COMMAND TANK LOST', `${TEAM_NAME[e.team]} team did the most damage · ${e.score[0]} to ${e.score[1]}`, e.team !== net.team);
    else this.banner('COMMAND TANK DESTROYED', e.left ? `${e.left} of ${COMMAND_TANKS} left · the machines are angry` : 'That was the last one');
  }

  /** A distant nuclear blast disturbs the electronics. */
  flicker(): void {
    this.flickerUntil = performance.now() + 1500;
  }

  showLines(on: boolean): void {
    this.linesBox.hidden = !on;
  }

  showScores(on: boolean): void {
    this.scores.hidden = !on;
    if (on) this.scores.replaceChildren(scoreTable(this.g.net.seats, this.g.net.mode, this.g.net.score, this.g.net.start.you));
  }

  toggleDebug(): void {
    this.showDebug = !this.showDebug;
    this.debug.hidden = !this.showDebug;
  }

  // ---- every frame ----

  update(dt: number): void {
    const { g, cells } = this;
    const { net, rig } = g;
    const now = performance.now();
    const own = net.own;
    const seat = net.seat;
    this.root.classList.toggle('dead', !own);
    this.root.classList.toggle('insight', rig.inSight);
    const flicker = now < this.flickerUntil && !settings.calmFlashes;
    this.root.style.opacity = flicker ? String(0.25 + 0.75 * Math.round(Math.random())) : '1';

    // Score and time.
    const versus = net.mode === Mode.Versus;
    if (versus) {
      cells.scoreA!.set(String(net.score[0]));
      cells.scoreB!.set(String(net.score[1]));
      cells.goal!.set(net.sudden ? 'NEXT KILL WINS' : `First to ${VERSUS_TARGET} command tanks`);
    } else {
      cells.scoreA!.set(`${net.destroyed}/${COMMAND_TANKS}`);
      cells.scoreB!.style('display', 'none');
      cells.goal!.set('Command tanks');
    }
    const left = Math.max(0, (net.start.limit || MATCH_SECONDS) - (net.mode === Mode.Versus && !net.sudden ? overtimeOf(net.start.limit || MATCH_SECONDS) : 0) - net.time);
    cells.time!.set(net.mode === Mode.Solo ? clock(net.time) : net.sudden ? 'SUDDEN DEATH' : clock(left));
    cells.time!.flag('hurry', net.mode !== Mode.Solo && left < 60);

    // The tank.
    if (own) {
      const spec = SPECS[own.body.cls]!;
      const hp = saturate(own.hp / spec.hp);
      cells.hpBar!.style('transform', `scaleX(${hp.toFixed(3)})`);
      cells.hpBar!.style('background', hp > 0.6 ? '#9fd07a' : hp > 0.3 ? '#ffb23e' : '#ff4a30');
      cells.hpText!.set(String(Math.max(0, Math.ceil(own.hp))));
      cells.vignette!.style('opacity', hp < 0.3 ? (0.35 + 0.25 * Math.sin(now / 260)).toFixed(2) : '0');
      const { gear } = g.input;
      const step = Math.abs(gear);
      const name = gear ? `${gear < 0 ? 'REVERSE' : 'THROTTLE'} ${['', '¼', '½', '¾', 'FULL'][step]}` : 'STOP';
      cells.speed!.set(String(Math.round(Math.abs(own.body.v) * 3.6)));
      cells.gear!.set(name);
      for (const c of [cells.gauge!, cells.gear!, cells.shift!]) c.flag('back', gear < 0);
      for (let i = 0; i < 4; i++) cells.gauge!.flag(`g${i + 1}`, i < step);
      // Every change also shows for a moment below the point of aim, where the player is looking.
      if (gear !== this.gear) {
        this.gear = gear;
        this.gearAt = now;
        cells.shift!.set(name);
      }
      cells.shift!.flag('on', now - this.gearAt < 1100);
      cells.surge!.style('transform', `scaleX(${own.body.heat.toFixed(2)})`);
      cells.surge!.style('background', own.body.hot ? '#ff4a30' : '#ffb23e');
      const p = own.body.parts;
      const bad = (sel: string, on: boolean): void => void cells.tank!.e.querySelector(sel)!.classList.toggle('bad', on);
      bad('.p-tl', (p & Part.TrackL) !== 0);
      bad('.p-tr', (p & Part.TrackR) !== 0);
      bad('.p-eng', (p & (Part.Engine | Part.Fire)) !== 0);
      bad('.p-tur', (p & Part.Turret) !== 0);
      bad('.p-gun', (p & Part.Gun) !== 0);
      cells.parts!.set(own.arms.repair > 0 ? `REPAIRING ${Math.round(own.arms.repair * 100)}%` : p & Part.Fire ? 'ENGINE ON FIRE' : p ? 'DAMAGED · HOLD E' : own.protect > 0 ? 'PROTECTED' : own.hp < SPECS[own.body.cls]!.hp * 0.5 && own.arms.mends > 0 && own.arms.repairWait === 0 ? 'LOW · HOLD E' : '');
      cells.parts!.flag('good', own.arms.repair > 0 || (!p && own.protect > 0));
      const turn = -(g.drawn.yaw - rig.yaw);
      this.hull.setAttribute('transform', `rotate(${((turn * 180) / Math.PI).toFixed(1)})`);
      this.turret.setAttribute('transform', `rotate(${(((turn - g.drawn.turret) * 180) / Math.PI).toFixed(1)})`);

      const a = own.arms;
      const shell = (c: Cell, name: string, n: number, on: boolean, key: string): void => {
        c.set(`${key}  ${name}  ${n}`);
        c.flag('on', on);
        c.flag('none', n === 0);
      };
      shell(cells.ap!, 'AP', a.ap, a.type === Shell.Ap, '1');
      shell(cells.he!, 'HE', a.he, a.type === Shell.He, '2');
      cells.smoke!.set(`F  SMOKE  ${a.smoke}/${START_SMOKE}`);
      cells.smoke!.flag('none', a.smoke === 0 || a.smokeWait > 0);
      cells.mends!.set(`E  REPAIR  ${a.mends}`);
      cells.mends!.flag('none', a.mends === 0 || a.repairWait > 0);
      cells.mg!.style('transform', `scaleX(${a.mgHeat.toFixed(2)})`);
      cells.mgBox!.flag('none', a.mgHot);
      const full = spec.reload * (p & Part.Gun ? 1 / 0.6 : 1);
      const share = 1 - saturate(a.reload / full);
      this.reload.style.strokeDasharray = `${(share * 100).toFixed(1)} 100`;
      cells.gun!.flag('ready', a.reload <= 0 && (a.type === Shell.He ? a.he : a.ap) > 0);
      cells.wait!.set(a.reload > 0 ? (a.reload / (p & Part.Gun ? 0.6 : 1)).toFixed(1) : (a.type === Shell.He ? a.he : a.ap) ? '' : 'EMPTY');
      cells.gun!.flag('yes', g.gunGuess === 2);
      cells.gun!.flag('maybe', g.gunGuess === 1);
      cells.gun!.flag('no', g.gunGuess === 0);
      if (hp < 0.3 && now > this.lowAt) {
        this.lowAt = now + 20000;
        this.notice('HULL CRITICAL', 'bad');
      }
    }
    this.place(cells.gun!, g.gunPoint, !own || g.menu);
    this.place(cells.look!, rig.look, rig.inSight || !own || g.menu);
    cells.mark!.style('opacity', String(clamp((this.hitUntil - now) / 260, 0, 1).toFixed(2)));

    // The sight.
    cells.sight!.style('opacity', rig.blend.toFixed(2));
    cells.sight!.style('visibility', rig.blend > 0 ? 'visible' : 'hidden');
    if (rig.blend > 0) this.sight();

    const hint = this.hints.update(g, dt);
    if (hint) cells.hint!.set(hint);
    cells.hint!.flag('on', hint !== '');

    // Watching a teammate after a loss.
    const watching = net.remotes.get(net.focus);
    const watched = watching ? net.seats.find((s) => s.tank === net.focus) : undefined;
    cells.watch!.style('display', own || g.over ? 'none' : '');
    if (!own) cells.watch!.set(net.respawn > 0 ? `Back in ${Math.ceil(net.respawn)}${watched ? ` · watching ${watched.name}` : ''}` : watched ? `Watching ${watched.name}` : 'Waiting for the match');

    // Connection.
    const silent = now - net.lastMessageAt;
    const poor = silent > 700 ? 'CONNECTION LOST' : silent > 350 || net.ping > 260 || net.jitter > 0.05 ? `POOR CONNECTION · ${Math.round(net.ping)} ms` : '';
    cells.link!.set(g.paused || net.mode === Mode.Solo ? '' : poor);

    this.floating();
    this.directions(now);
    this.drawCompass();
    if (now > this.mapAt) {
      this.mapAt = now + 66;
      this.drawMap();
    }
    const count = Math.ceil(net.respawn);
    if (count !== this.lastCount) {
      this.lastCount = count;
      if (count > 0 && count <= 3) g.sound.ui('tick');
    }
    if (!this.scores.hidden && Math.random() < dt * 3) this.showScores(true);
    if (this.showDebug) this.writeDebug();
    void seat;
  }

  /** Moves an element to where a point of the world appears. */
  private place(c: Cell, at: THREE.Vector3, hide: boolean): boolean {
    const { camera } = this.g.view.stage;
    const v = this.v.copy(at).project(camera);
    const off = hide || v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2;
    c.style('visibility', off ? 'hidden' : 'visible');
    if (off) return false;
    const x = v.x * 0.5 * innerWidth;
    const y = -v.y * 0.5 * innerHeight;
    c.style('transform', `translate(${(x + innerWidth / 2).toFixed(1)}px, ${(y + innerHeight / 2).toFixed(1)}px)`);
    // Names step back where the player is aiming.
    c.style('opacity', clamp((Math.hypot(x * 0.6, y - 12) - 20) / 60, 0.22, 1).toFixed(2));
    return true;
  }

  private sight(): void {
    const { g, cells } = this;
    const { rig, net } = g;
    const mag = ZOOMS[rig.zoom]!;
    cells.range!.set(`${String(Math.round(rig.range)).padStart(4, '0')} m`);
    cells.mag!.set(`${mag}×`);
    const type = net.own?.arms.type ?? Shell.Ap;
    cells.sightShell!.set(type === Shell.He ? 'HE' : 'AP');
    // Lines below the centre show the height of a tank at set distances.
    const key = `${mag}/${innerHeight}`;
    if (key === this.stadiaKey) return;
    this.stadiaKey = key;
    const px = 500 / Math.tan((g.view.stage.camera.fov * Math.PI) / 360);
    let out = '';
    for (const d of [100, 200, 300, 400]) {
      const y = (2.4 / d) * px;
      if (y < 12 || y > 400) continue;
      out += `<path d="M-${(1.8 / d) * px} ${y} H${(1.8 / d) * px}" stroke-width="1.4"/><text x="${(1.8 / d) * px + 8}" y="${y + 4}">${d / 100}</text>`;
    }
    this.stadia.innerHTML = out;
  }

  private label(key: string, cls: string): Label {
    let l = this.labels.get(key);
    if (!l) {
      const root = el('div', `label ${cls}`);
      const name = el('span');
      const bar = el('div', 'lbar');
      const fill = el('div', 'bar');
      bar.append(fill);
      root.append(name, bar);
      this.labelBox.append(root);
      l = { root, name: new Cell(name), bar: new Cell(fill), at: new Cell(root), used: false };
      this.labels.set(key, l);
    }
    l.used = true;
    return l;
  }

  /** Names over tanks, pings and supplies. */
  private floating(): void {
    const { g } = this;
    const { net } = g;
    const p = new THREE.Vector3();
    const here = g.drawn;
    for (const l of this.labels.values()) l.used = false;
    for (const r of net.remotes.values()) {
      const t = r.now;
      const friend = t.team === net.team;
      if (!friend && g.target !== r.id) continue;
      const l = this.label(`t${r.id}`, friend ? 'friend' : 'foe');
      const s = net.seats.find((o) => o.tank === r.id);
      const d = Math.hypot(t.x - here.x, t.z - here.z);
      l.name.set(`${s?.name ?? SPECS[t.cls]!.name}  ${Math.round(d)} m`);
      l.root.style.color = TEAM_CSS[t.team]!;
      l.bar.style('transform', `scaleX(${saturate(t.hp).toFixed(2)})`);
      this.place(l.at, p.set(t.x, t.y + SPECS[t.cls]!.turretTop + 1, t.z), d > 260);
    }
    for (const q of g.pings) {
      const l = this.label(`p${q.seat}`, 'ping');
      const s = net.seats.find((o) => o.id === q.seat);
      l.name.set(`${s?.name ?? ''}  ${Math.round(Math.hypot(q.x - here.x, q.z - here.z))} m`);
      this.place(l.at, p.set(q.x, q.y + 1.5, q.z), false);
    }
    net.world.supplies.forEach((s, i) => {
      const d = Math.hypot(s.x - here.x, s.z - here.z);
      if (!net.supplies[i] || d > 70 || g.rig.inSight) return;
      const l = this.label(`s${i}`, s.type ? 'fix' : 'ammo');
      l.name.set(`${s.type ? 'REPAIR' : 'AMMO'}  ${Math.round(d)} m`);
      this.place(l.at, p.set(s.x, net.world.ground(s.x, s.z, 2) + 3.4, s.z), false);
    });
    for (const [k, l] of this.labels) {
      if (l.used) continue;
      l.root.remove();
      this.labels.delete(k);
    }
  }

  private directions(now: number): void {
    for (let i = this.hurts.length - 1; i >= 0; i--) {
      const h = this.hurts[i]!;
      const left = h.until - now;
      if (left <= 0) {
        h.e.remove();
        this.hurts.splice(i, 1);
        continue;
      }
      const a = wrapAngle(Math.atan2(h.fx, h.fz) - this.g.rig.yaw);
      h.e.style.transform = `rotate(${((-a * 180) / Math.PI).toFixed(1)}deg)`;
      h.e.style.opacity = String(Math.min(1, left / 700));
    }
  }

  private drawCompass(): void {
    const { g } = this;
    const c = this.compass.getContext('2d')!;
    const w = this.compass.width;
    c.clearRect(0, 0, w, 34);
    c.textAlign = 'center';
    c.font = '600 13px "Bahnschrift", "Roboto Condensed", "Arial Narrow", sans-serif';
    const x = (a: number): number => w / 2 - (wrapAngle(a - g.rig.yaw) / 1.15) * (w / 2);
    // North is towards -z.
    const names: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    for (let d = 0; d < 360; d += 15) {
      const a = Math.PI - (d * Math.PI) / 180;
      const px = x(a);
      if (px < 4 || px > w - 4) continue;
      const fade = 1 - Math.abs(px - w / 2) / (w / 2);
      c.globalAlpha = Math.min(1, fade * 2);
      c.fillStyle = '#d8d2c4';
      if (names[d]) c.fillText(names[d]!, px, 13);
      else c.fillRect(px - 0.5, 5, 1, 7);
    }
    const mark = (tx: number, tz: number, color: string, shape: 'diamond' | 'dot' | 'cross'): void => {
      const px = clamp(x(Math.atan2(tx - g.drawn.x, tz - g.drawn.z)), 6, w - 6);
      c.fillStyle = c.strokeStyle = color;
      c.globalAlpha = 0.95;
      c.beginPath();
      if (shape === 'dot') c.arc(px, 25, 3.5, 0, 7);
      else {
        c.moveTo(px, 19);
        c.lineTo(px + 5, 25);
        c.lineTo(px, 31);
        c.lineTo(px - 5, 25);
        c.closePath();
      }
      if (shape === 'cross') c.stroke();
      else c.fill();
    };
    g.net.world.commandSites.forEach((s, i) => {
      if (!g.net.sitesDown.includes(i)) mark(s.x, s.z, TEAM_CSS[2], 'diamond');
    });
    for (const p of g.pings) mark(p.x, p.z, '#ffe14a', 'dot');
    for (const r of g.net.remotes.values()) if (r.now.team === g.net.team) mark(r.now.x, r.now.z, TEAM_CSS[g.net.team], 'dot');
    c.globalAlpha = 1;
    c.fillStyle = '#ffb23e';
    c.fillRect(w / 2 - 1, 15, 2, 4);
  }

  private drawMap(): void {
    const { g } = this;
    const { net } = g;
    const c = this.map.getContext('2d')!;
    const n = this.map.width;
    const view = 125;
    const k = n / 2 / view;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, n, n);
    c.save();
    c.beginPath();
    c.arc(n / 2, n / 2, n / 2 - 2, 0, 7);
    c.clip();
    c.fillStyle = 'rgba(8,11,14,.72)';
    c.fillRect(0, 0, n, n);
    c.translate(n / 2, n / 2);
    // Up on the map is where the player looks. World +x lies to the left when looking along +z.
    c.rotate(g.rig.yaw);
    c.scale(-k, -k);
    c.translate(-g.drawn.x, -g.drawn.z);
    c.imageSmoothingEnabled = true;
    c.drawImage(this.plan, -300, -300, 600, 600);
    const at = (x: number, z: number, draw: () => void): void => {
      c.save();
      c.translate(x, z);
      c.rotate(-g.rig.yaw);
      c.scale(-1 / k, -1 / k);
      draw();
      c.restore();
    };
    /** Keeps far marks on the rim. */
    const rim = (x: number, z: number): [number, number, boolean] => {
      const dx = x - g.drawn.x;
      const dz = z - g.drawn.z;
      const d = Math.hypot(dx, dz);
      const m = view - 7;
      return d < m ? [x, z, false] : [g.drawn.x + (dx / d) * m, g.drawn.z + (dz / d) * m, true];
    };
    net.world.supplies.forEach((s, i) => {
      if (!net.supplies[i]) return;
      at(s.x, s.z, () => {
        c.fillStyle = s.type ? '#30e090' : '#ffa030';
        c.fillRect(-6, -6, 12, 12);
        c.fillStyle = '#0a0d10';
        c.font = '700 11px sans-serif';
        c.textAlign = 'center';
        c.fillText(s.type ? '+' : 'A', 0, 4);
      });
    });
    net.world.commandSites.forEach((s, i) => {
      if (net.sitesDown.includes(i)) return;
      const [x, z] = rim(s.x, s.z);
      at(x, z, () => {
        c.strokeStyle = TEAM_CSS[2];
        c.lineWidth = 3;
        c.strokeRect(-7, -7, 14, 14);
        c.fillStyle = 'rgba(255,74,48,.35)';
        c.fillRect(-7, -7, 14, 14);
      });
    });
    for (const o of net.contacts) {
      at(o.x, o.z, () => {
        c.globalAlpha = o.seen ? 1 : 0.55;
        c.fillStyle = TEAM_CSS[o.team]!;
        c.beginPath();
        c.arc(0, 0, o.seen ? 7 : 12, 0, 7);
        if (o.seen) c.fill();
        else {
          c.strokeStyle = TEAM_CSS[o.team]!;
          c.lineWidth = 3;
          c.stroke();
        }
      });
    }
    for (const p of g.pings) {
      const [x, z] = rim(p.x, p.z);
      at(x, z, () => {
        c.strokeStyle = '#ffe14a';
        c.lineWidth = 3;
        c.beginPath();
        c.arc(0, 0, 6 + ((env.time.value * 16) % 16), 0, 7);
        c.stroke();
      });
    }
    const tank = (x: number, z: number, yaw: number, color: string, big: boolean): void => {
      c.save();
      c.translate(x, z);
      c.rotate(-yaw);
      c.scale(1 / k, 1 / k);
      c.fillStyle = color;
      c.beginPath();
      const s = big ? 11 : 9;
      c.moveTo(0, s);
      c.lineTo(s * 0.72, -s * 0.8);
      c.lineTo(0, -s * 0.4);
      c.lineTo(-s * 0.72, -s * 0.8);
      c.closePath();
      c.fill();
      c.restore();
    };
    for (const r of net.remotes.values()) {
      if (r.now.team !== net.team) continue;
      const [x, z] = rim(r.now.x, r.now.z);
      tank(x, z, r.now.yaw, TEAM_CSS[net.team], false);
    }
    if (net.own) tank(g.drawn.x, g.drawn.z, g.drawn.yaw, '#f4efe2', true);
    c.restore();
    c.strokeStyle = 'rgba(216,210,196,.28)';
    c.lineWidth = 3;
    c.beginPath();
    c.arc(n / 2, n / 2, n / 2 - 2, 0, 7);
    c.stroke();
  }

  private writeDebug(): void {
    const { g } = this;
    const info = g.view.stage.renderer.info.render;
    const own = g.net.own?.body;
    this.debug.textContent = [
      `${(1000 / g.frameMs).toFixed(0)} fps  ${g.frameMs.toFixed(1)} ms  ${g.view.stage.backend}  quality ${g.view.stage.quality}`,
      `${info.drawCalls} draws  ${(info.triangles / 1e6).toFixed(2)} M triangles`,
      `ping ${g.net.ping.toFixed(0)} ms  jitter ${(g.net.jitter * 1000).toFixed(0)} ms  correction ${g.net.correction.toFixed(3)} m`,
      `simulated delay ${badLine.delay} ms, jitter ${badLine.jitter} ms, late ${(badLine.loss * 100).toFixed(0)}%`,
      own ? `x ${own.x.toFixed(1)} z ${own.z.toFixed(1)}  v ${own.v.toFixed(1)}  seed ${g.net.world.seed}` : '',
    ].join('\n');
  }
}

/** Who did what, for the held scoreboard and the end of the match. */
export function scoreTable(seats: SeatInfo[], mode: Mode, score: [number, number], you: number): HTMLElement {
  const box = el('div', 'table');
  const teams = mode === Mode.Versus ? [Team.A, Team.B] : [Team.A];
  for (const team of teams) {
    const t = el('table');
    const head = el('tr');
    head.append(el('th', '', mode === Mode.Versus ? `${TEAM_NAME[team]} · ${score[team]}` : 'Crew'));
    for (const h of ['Kills', 'Losses', 'Accuracy', 'Command damage']) head.append(el('th', '', h));
    head.style.color = TEAM_CSS[team]!;
    t.append(head);
    for (const s of seats.filter((o) => o.team === team).sort((a, b) => b.kills - a.kills || b.command - a.command)) {
      const r = el('tr', s.id === you ? 'you' : s.connected || !s.human ? '' : 'gone');
      for (const v of [s.name, s.kills, s.deaths, s.shots ? `${Math.round((s.hits / s.shots) * 100)}%` : '–', s.command]) r.append(el('td', '', String(v)));
      t.append(r);
    }
    box.append(t);
  }
  return box;
}

const PLAN_COVER: Record<Patch['cover'], string> = {
  square: 'rgba(128,124,114,.9)', yard: 'rgba(92,80,62,.85)', plough: 'rgba(66,52,38,.9)', stubble: 'rgba(96,84,48,.85)', orchard: 'rgba(48,66,40,.9)', wood: 'rgba(24,40,26,.95)', grave: 'rgba(62,66,62,.9)',
};

/** Draws in the frame of something that stands at an angle. */
function turned(c: CanvasRenderingContext2D, at: { x: number; z: number; sin: number; cos: number }, draw: () => void): void {
  c.save();
  c.transform(at.cos, -at.sin, at.sin, at.cos, at.x, at.z);
  draw();
  c.restore();
}

/** Draws the streets and buildings once, one pixel for each half metre. */
function drawPlan(w: World): HTMLCanvasElement {
  const cv = el('canvas');
  cv.width = cv.height = 1200;
  const c = cv.getContext('2d')!;
  c.scale(2, 2);
  c.translate(300, 300);
  c.fillStyle = 'rgba(40,46,48,.75)';
  c.fillRect(-300, -300, 600, 600);
  const green: Zone[] = ['H', 'P', 'p'];
  for (const b of w.blocks) {
    c.fillStyle = green.includes(b.zone) ? 'rgba(48,58,44,.9)' : 'rgba(52,56,58,.9)';
    c.fillRect(b.x0, b.z0, b.x1 - b.x0, b.z1 - b.z0);
  }
  for (const p of w.patches) {
    c.fillStyle = PLAN_COVER[p.cover];
    turned(c, p, () => c.fillRect(-p.hx, -p.hz, p.hx * 2, p.hz * 2));
  }
  c.fillStyle = 'rgba(28,52,72,.95)';
  if (w.map === MapId.City) c.fillRect(-300, RIVER.z0, 600, RIVER.z1 - RIVER.z0);
  c.lineCap = c.lineJoin = 'round';
  const line = (points: readonly (readonly [number, number])[], color: string, width: number): void => {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.beginPath();
    points.forEach(([x, z], i) => (i ? c.lineTo(x, z) : c.moveTo(x, z)));
    c.stroke();
  };
  if (w.map === MapId.Village) line(STREAM_LINE, 'rgba(36,70,98,.95)', 11);
  for (const p of w.paths) {
    if (p.surface === 'rail') {
      line(p.points, 'rgba(70,66,62,.9)', 5);
      c.setLineDash([1, 3]);
      c.lineCap = 'butt';
      line(p.points, 'rgba(170,164,150,.9)', 3.4);
      c.setLineDash([]);
      c.lineCap = 'round';
    } else line(p.points, p.surface === 'cobble' ? 'rgba(128,124,114,.9)' : 'rgba(104,90,70,.85)', p.half * 2);
  }
  c.fillStyle = 'rgba(122,120,112,.8)';
  for (const r of w.roads) {
    if (r.vertical) c.fillRect(r.at - r.half, r.from, r.half * 2, r.to - r.from);
    else c.fillRect(r.from, r.at - r.half, r.to - r.from, r.half * 2);
  }
  c.fillStyle = 'rgba(150,146,134,.85)';
  for (const d of w.decks) c.fillRect(d.x0, d.z0, d.x1 - d.x0, d.z1 - d.z0);
  for (const b of w.buildings) {
    c.fillStyle = b.hollow ? 'rgba(112,96,76,.95)' : 'rgba(18,20,23,.95)';
    turned(c, b, () => c.fillRect(-b.hx, -b.hz, b.hx * 2, b.hz * 2));
  }
  return cv;
}
