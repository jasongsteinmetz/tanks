// Everything drawn over the match: tank state, map, compass, messages and the gunner's sight.

import * as THREE from 'three/webgpu';
import { isMaze, starTimes } from '../shared/maze.ts';
import { Outcome } from '../shared/ballistics.ts';
import { COMMAND_TANKS, MATCH_SECONDS, Mode, overtimeOf, Part, Shell, SPECS, START_SMOKE, Team, VERSUS_TARGET } from '../shared/config.ts';
import { type GameEvent, SAY_LINES, type SeatInfo } from '../shared/events.ts';
import { spreadOf } from '../shared/aim.ts';
import { clamp, lerp, saturate, wrapAngle } from '../shared/math.ts';
import { BigMap } from './bigmap.ts';
import { CAPTURES, Goal, HOLD, newStage, type Stage } from '../shared/goals.ts';
import { Chart } from './chart.ts';
import type { Game } from './game.ts';
import { env } from './gfx/env.ts';
import { ZOOMS } from './rig.ts';
import { settings } from './settings.ts';
import { Hints } from './hints.ts';
import { drawMarks, HILL_CSS, MINIMAP } from './marks.ts';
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

/** Smallest radius of the aiming circle on the screen, in pixels. */
const SMALLEST = 7;

interface Label {
  root: HTMLElement;
  name: Cell;
  bar: Cell;
  at: Cell;
  used: boolean;
}

export class Hud {
  private rings: SVGCircleElement[] = [];
  private bloom = 0;
  private shown = '';
  private readonly g: Game;
  private readonly root = el('div', 'hud');
  private readonly cells: Record<string, Cell> = {};
  private readonly map = el('canvas', 'map');
  private readonly compass = el('canvas', 'compass');
  private readonly chart: Chart;
  private readonly big: BigMap;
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
  private stadiaKey = '';
  private lastCount = -1;
  private showDebug = false;
  private hitUntil = 0;
  private lowAt = 0;
  private readonly hints = new Hints();
  private readonly line = el('div', 'line');
  private frames = 0;
  private framesAt = 0;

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
    make('aside', 'aside');
    const gun = make('gun', 'gun');
    gun.innerHTML = '<svg viewBox="-24 -24 48 48"><circle class="back" r="15"/><circle class="load" r="15" pathLength="100" transform="rotate(-90)"/><circle class="dot" r="1.6"/></svg>';
    this.reload = gun.querySelector('.load')!;
    this.rings = [...gun.querySelectorAll<SVGCircleElement>('.back, .load')];
    make('wait', 'wait', gun);
    make('mark', 'mark').innerHTML = '<svg viewBox="-20 -20 40 40"><path d="M-14 -14 L-6 -6 M14 -14 L6 -6 M-14 14 L-6 6 M14 14 L6 6"/></svg>';
    this.root.append(this.labelBox, this.hurtBox, this.noticeBox, this.bannerBox);

    const top = el('div', 'top');
    this.compass.width = 440;
    this.compass.height = 34;
    top.append(this.compass);
    const { line } = this;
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
    make('ap', 'shell ap', mid);
    make('he', 'shell he', mid);
    make('smoke', 'shell small smoke', mid);
    make('mends', 'shell small mends', mid);
    make('air', 'shell small air', mid);
    const mg = make('mgBox', 'shell small', mid);
    mg.append('MG');
    const heat = el('div', 'heat');
    mg.append(heat);
    make('mg', 'bar', heat);
    this.root.append(mid);
    make('hint', 'hint');
    make('count', 'count');

    this.map.width = this.map.height = 460;
    const right = el('div', 'right');
    right.append(this.map);
    this.root.append(right, this.feedBox, this.sayBox, this.linesBox, this.scores);
    make('link', 'poor');
    make('fps', 'fps');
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
    this.chart = new Chart(g.net.world);
    this.big = new BigMap(g, this.chart);
    this.root.append(this.big.root);
  }

  /** Whether the player may know what is at a place on the map. */
  known(x: number, z: number): boolean {
    return this.chart.known(x, z);
  }

  /** The whole map of a maze, for as long as the player may look at it. Then it is covered. */
  preview(left: number): void {
    const on = left > 0;
    this.root.classList.toggle('preview', on);
    this.cells.count!.set(on ? String(Math.ceil(left)) : '');
    if (on) return this.showMap(true);
    this.showMap(false);
    this.chart.veil();
    this.chart.explore(this.g.drawn.x, this.g.drawn.z);
    this.hints.hold(5.5);
    this.banner('FIND THE EXIT', this.g.input.touch ? 'The small map shows where you have been' : 'M  shows where you have been');
  }

  /** Puts a layer below everything else but the sight, which blackens the screen. */
  under(e: HTMLElement): void {
    this.cells.sight!.e.after(e);
  }

  /** An element that a finger can press. */
  part(name: 'ap' | 'he' | 'air' | 'smoke' | 'mends' | 'map' | 'big' | 'line'): HTMLElement {
    return name === 'map' ? this.map : name === 'big' ? this.big.root : name === 'line' ? this.line : this.cells[name]!.e;
  }

  /** Runs for each short message, counted from 1. */
  lines(fn: (row: HTMLElement, i: number) => void): void {
    [...this.linesBox.children].forEach((e, i) => fn(e as HTMLElement, i + 1));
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
    if (broke) this.notice(broke.toUpperCase(), 'bad', this.g.input.touch ? 'hold REPAIR' : 'hold E to repair');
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

  /** News about the flags. */
  flag(e: Extract<GameEvent, { k: 'flag' }>): void {
    const { net } = this.g;
    const mine = e.team === net.team;
    const who = e.seat === net.start.you ? 'You' : net.seats.find((s) => s.id === e.seat)?.name ?? '';
    this.hints.hold(4.5);
    if (e.does === 'taken') this.banner(mine ? 'YOUR FLAG WAS TAKEN' : who === 'You' ? 'YOU HAVE THE FLAG' : 'WE HAVE THEIR FLAG', mine ? `${who} has it. Stop them` : who === 'You' ? 'Bring it to your own flag' : `Protect ${who}`, mine);
    else if (e.does === 'lost') this.banner(mine ? 'YOUR FLAG LIES ON THE GROUND' : 'THEIR FLAG LIES ON THE GROUND', mine ? 'Touch it to send it home' : 'Pick it up before they do', mine);
    else if (e.does === 'back') this.banner(mine ? 'YOUR FLAG IS HOME AGAIN' : 'THEIR FLAG IS HOME AGAIN', who ? `${who} brought it back` : 'Nobody touched it for 30 seconds', !mine);
    else this.banner(mine ? 'THEY CAPTURED YOUR FLAG' : 'FLAG CAPTURED', `${who} · ${e.score[0]} to ${e.score[1]}`, mine);
  }

  /** News about waves or the hill. True when it is good news worth a sound. */
  stage(now: Stage): boolean {
    const was = this.before;
    this.before = now;
    if (now.wave !== was.wave || now.on !== was.on) this.hints.hold(4.5);
    if (now.flags) return false;
    if (now.hill) {
      if (now.on === was.on) return false;
      if (now.on === 2) this.banner('THE MACHINES HOLD THE HILL', 'Drive them off', true);
      else if (now.on === 1) this.banner('YOU HOLD THE HILL', `Stay on it until you have ${HOLD} seconds`);
      return now.on === 1;
    }
    if (now.wave > was.wave) this.banner(`WAVE ${now.wave}`, now.wave % 5 ? `${now.left} machines are coming` : `${now.left} machines are coming, with a command tank`, true);
    else if (!now.left && was.left) this.banner(`WAVE ${now.wave} BEATEN`, 'Shells refilled, some damage repaired');
    return !now.left && was.left > 0;
  }

  command(e: Extract<GameEvent, { k: 'command' }>): void {
    const { net } = this.g;
    if (net.mode === Mode.Versus) this.banner(e.team === net.team ? 'COMMAND TANK CREDITED' : 'COMMAND TANK LOST', `${TEAM_NAME[e.team]} team did the most damage · ${e.score[0]} to ${e.score[1]}`, e.team !== net.team);
    else this.banner('COMMAND TANK DESTROYED', e.left ? `${e.left} of ${COMMAND_TANKS} left · the machines are angry` : 'That was the last one');
  }

  showLines(on: boolean): void {
    this.linesBox.hidden = !on;
  }

  showScores(on: boolean): void {
    this.scores.hidden = !on;
    if (on) this.scores.replaceChildren(scoreTable(this.g.net.seats, this.g.net.mode, this.g.net.score, this.g.net.start.you));
  }

  /** The map of the whole place. The match goes on under it, and the tank still obeys. */
  showMap(on = !this.big.open): void {
    if (on === this.big.open) return;
    this.big.show(on);
    this.root.classList.toggle('mapped', on);
  }

  zoomMap(by: number): void {
    this.big.zoom(by);
  }

  panMap(dx: number, dy: number): boolean {
    return this.big.pan(dx, dy);
  }

  get mapped(): boolean {
    return this.big.open;
  }

  toggleDebug(): void {
    this.showDebug = !this.showDebug;
    this.debug.hidden = !this.showDebug;
  }

  private before: Stage = newStage();

  // ---- every frame ----

  update(dt: number): void {
    const { g, cells } = this;
    const { net, rig } = g;
    const now = performance.now();
    this.frames++;
    if (now - this.framesAt >= 1000) {
      const share = Math.round(g.view.stage.auto * 100);
      cells.fps!.set(settings.fps ? `${Math.round((this.frames * 1000) / (now - this.framesAt))} fps${share < 100 ? ` · ${share}% size` : ''}` : '');
      this.frames = 0;
      this.framesAt = now;
    }
    const own = net.own;
    const seat = net.seat;
    this.root.classList.toggle('dead', !own);
    this.root.classList.toggle('insight', rig.inSight);

    // Score and time.
    const versus = net.mode === Mode.Versus;
    if (versus) {
      cells.scoreA!.set(String(net.score[0]));
      cells.scoreB!.set(String(net.score[1]));
      const { flags } = net.stage;
      const got = flags?.[net.team === Team.A ? 1 : 0]!.seat;
      if (flags) cells.goal!.set(net.sudden ? 'NEXT FLAG WINS' : own && got === net.start.you ? flags[net.team as 0 | 1]!.by >= 0 ? 'Your flag has to be home first' : 'Bring the flag home' : `First to ${CAPTURES} flags`);
      else cells.goal!.set(net.sudden ? 'NEXT KILL WINS' : `First to ${VERSUS_TARGET} command tanks`);
    } else if (net.world.exit) {
      cells.scoreA!.style('display', 'none');
      cells.scoreB!.style('display', 'none');
      const { plan } = net.world;
      const [three, two] = isMaze(plan) ? starTimes(plan.maze.no) : [0, 0];
      cells.goal!.set(`Find the exit${net.time <= three ? ` · 3 stars until ${clock(three)}` : net.time <= two ? ` · 2 stars until ${clock(two)}` : ''}`);
    } else if (net.stage.hill) {
      cells.scoreA!.set(String(net.stage.held[0]));
      cells.scoreB!.set(String(net.stage.held[1]));
      cells.goal!.set(['Take the hill', 'You hold the hill', 'The machines hold the hill', 'Fight for the hill'][net.stage.on]!);
    } else if (net.start.goal === Goal.Waves) {
      cells.scoreA!.set(net.stage.wave ? `Wave ${net.stage.wave}` : 'Get ready');
      cells.scoreB!.style('display', 'none');
      cells.goal!.set(net.stage.left ? `${net.stage.left} machines left` : 'The next wave is coming');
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
      this.chart.explore(g.drawn.x, g.drawn.z);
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
      cells.parts!.set(own.arms.repair > 0 ? `REPAIRING ${Math.round(own.arms.repair * 100)}%` : p & Part.Fire ? 'ENGINE ON FIRE' : p ? (g.input.touch ? 'HOLD REPAIR' : 'DAMAGED · HOLD E') : own.protect > 0 ? 'PROTECTED' : own.hp < SPECS[own.body.cls]!.hp * 0.5 && own.arms.mends > 0 && own.arms.repairWait === 0 ? (g.input.touch ? 'HOLD REPAIR' : 'LOW · HOLD E') : '');
      cells.parts!.flag('good', own.arms.repair > 0 || (!p && own.protect > 0));
      const turn = -(g.drawn.yaw - rig.heading);
      this.hull.setAttribute('transform', `rotate(${((turn * 180) / Math.PI).toFixed(1)})`);
      this.turret.setAttribute('transform', `rotate(${(((turn - g.drawn.turret) * 180) / Math.PI).toFixed(1)})`);

      const a = own.arms;
      // Fingers press these themselves, so no key is named.
      const finger = g.input.touch;
      const shell = (c: Cell, name: string, n: number, on: boolean, key: string): void => {
        c.set(finger ? `${name} ${n}` : `${key}  ${name}  ${n}`);
        c.flag('on', on);
        c.flag('none', n === 0);
      };
      shell(cells.ap!, 'AP', a.ap, a.type === Shell.Ap, '1');
      shell(cells.he!, 'HE', a.he, a.type === Shell.He, '2');
      cells.smoke!.set(finger ? `SMOKE ${a.smoke}` : `F  SMOKE  ${a.smoke}/${START_SMOKE}`);
      cells.smoke!.flag('none', a.smoke === 0 || a.smokeWait > 0);
      cells.mends!.set(finger ? `REPAIR ${a.mends}` : `E  REPAIR  ${a.mends}`);
      cells.mends!.flag('none', a.mends === 0 || a.repairWait > 0);
      cells.mends!.flag('need', a.mends > 0 && a.repairWait === 0 && (own.body.parts !== 0 || own.hp < SPECS[own.body.cls]!.hp * 0.5));
      const flying = g.planes.some((o) => o.seat === net.seat?.id && o.t < 2);
      const asking = g.airUntil > env.time.value;
      // Once in each match, so there is no number: the button goes dim instead.
      cells.air!.set(flying ? (finger ? 'INBOUND' : 'AIRSTRIKE INBOUND') : finger ? (asking ? 'AGAIN' : 'AIRSTRIKE') : 'G  AIRSTRIKE');
      cells.air!.flag('none', !net.seat?.air && !flying);
      cells.air!.flag('on', asking || flying);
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
    const seen = this.place(cells.gun!, g.gunPoint, !own || g.menu);
    if (seen) this.circle(dt);
    // The driver looks ahead, so the gun may point somewhere out of the picture.
    const aside = own && !g.menu && !g.over && rig.driving && (!seen || Math.abs(this.v.x) > 0.96);
    cells.aside!.flag('on', !!aside);
    if (aside) {
      const left = g.drawn.turret > 0;
      const angle = `${Math.round(Math.abs((g.drawn.turret * 180) / Math.PI))}°`;
      cells.aside!.set(left ? `◀ GUN ${angle}` : `GUN ${angle} ▶`);
      cells.aside!.flag('port', left);
    }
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
    if (now > this.mapAt || this.big.busy) {
      this.mapAt = now + 66;
      if (this.big.open) this.big.draw();
      else this.drawMap();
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

  /** Draws the aiming circle as large as the area in which the next shell can land. */
  private circle(dt: number): void {
    const { camera } = this.g.view.stage;
    const { body } = this.g.net.own!;
    const { gunPoint, drawn } = this.g;
    this.bloom = lerp(this.bloom, spreadOf(body), Math.min(1, dt * 22));
    const reach = Math.hypot(gunPoint.x - drawn.x, gunPoint.y - drawn.y - 1.9, gunPoint.z - drawn.z);
    const r = ((this.bloom * reach) / Math.max(1, gunPoint.distanceTo(camera.position))) * (innerHeight / 2 / Math.tan((camera.fov * Math.PI) / 360));
    const size = Math.hypot(SMALLEST, r);
    const shown = size.toFixed(1);
    if (shown !== this.shown) {
      this.shown = shown;
      for (const c of this.rings) c.setAttribute('r', shown);
      this.cells.wait!.style('left', `${Math.round(size) + 9}px`);
    }
    this.cells.gun!.style('opacity', '1');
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
    if (g.airUntil > env.time.value) {
      const l = this.label('air', 'ammo');
      l.name.set(g.airClear ? `AIRSTRIKE HERE?  ${Math.round(Math.hypot(g.rig.look.x - here.x, g.rig.look.z - here.z))} m  ·  ${g.input.touch ? 'TAP AGAIN' : 'G TO CALL'}` : 'TOO FAR FOR AN AIRSTRIKE');
      this.place(l.at, p.copy(g.rig.look).setY(g.rig.look.y + 1.6), false);
    }
    for (const o of g.planes) {
      if (o.t > 1.8 || (o.team !== net.team && Math.hypot(o.x - here.x, o.z - here.z) > 60)) continue;
      const l = this.label(`a${o.seat}`, 'ping');
      l.root.style.color = TEAM_CSS[2];
      l.name.set(o.t < 0 ? `AIRSTRIKE  ${Math.ceil(-o.t)} s` : 'AIRSTRIKE');
      this.place(l.at, p.set(o.x, o.y + 5, o.z), false);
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
      const a = wrapAngle(Math.atan2(h.fx, h.fz) - this.g.rig.heading);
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
    const x = (a: number): number => w / 2 - (wrapAngle(a - g.rig.heading) / 1.15) * (w / 2);
    // North is towards -z, unless the map is turned.
    const north = Math.PI + (g.net.world.plan.turn ?? 0);
    const names: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
    for (let d = 0; d < 360; d += 15) {
      const a = north - (d * Math.PI) / 180;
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
    const { hill, last, flags } = g.net.stage;
    flags?.forEach((f, i) => mark(f.x, f.z, TEAM_CSS[i]!, 'diamond'));
    for (const p of last) mark(p.x, p.z, TEAM_CSS[2], 'diamond');
    if (hill) mark(hill.x, hill.z, HILL_CSS, 'diamond');
    for (const p of g.pings) mark(p.x, p.z, '#ffe14a', 'dot');
    for (const r of g.net.remotes.values()) if (r.now.team === g.net.team) mark(r.now.x, r.now.z, TEAM_CSS[g.net.team], 'dot');
    c.globalAlpha = 1;
    c.fillStyle = '#ffb23e';
    c.fillRect(w / 2 - 1, 15, 2, 4);
  }

  private drawMap(): void {
    const { g } = this;
    const c = this.map.getContext('2d')!;
    const n = this.map.width;
    const view = MINIMAP;
    const k = n / 2 / view;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, n, n);
    c.save();
    c.beginPath();
    c.arc(n / 2, n / 2, n / 2 - 2, 0, 7);
    c.clip();
    c.fillStyle = '#4a4638';
    c.fillRect(0, 0, n, n);
    this.chart.update();
    c.translate(n / 2, n / 2);
    // Up on the map is where the player looks. World +x lies to the left when looking along +z.
    c.rotate(g.rig.heading);
    c.scale(-k, -k);
    c.translate(-g.drawn.x, -g.drawn.z);
    c.imageSmoothingEnabled = true;
    c.drawImage(this.chart.canvas, -this.chart.half, -this.chart.half, this.chart.half * 2, this.chart.half * 2);
    // What the player can see from here.
    const sight = c.createRadialGradient(g.drawn.x, g.drawn.z, 6, g.drawn.x, g.drawn.z, 95);
    sight.addColorStop(0, 'rgba(255,246,214,.4)');
    sight.addColorStop(1, 'rgba(255,246,214,0)');
    c.fillStyle = sight;
    c.beginPath();
    c.moveTo(g.drawn.x, g.drawn.z);
    c.arc(g.drawn.x, g.drawn.z, 95, Math.PI / 2 - g.rig.heading - 0.55, Math.PI / 2 - g.rig.heading + 0.55);
    c.closePath();
    c.fill();
    // It lies in a dark tank, so it must not outshine the street.
    c.fillStyle = 'rgba(12,14,22,.3)';
    c.fillRect(g.drawn.x - view * 1.5, g.drawn.z - view * 1.5, view * 3, view * 3);
    /** Keeps far marks on the rim. */
    const rim = (x: number, z: number): readonly [number, number] => {
      const dx = x - g.drawn.x;
      const dz = z - g.drawn.z;
      const d = Math.hypot(dx, dz);
      const m = view - 7;
      return d < m ? [x, z] : [g.drawn.x + (dx / d) * m, g.drawn.z + (dz / d) * m];
    };
    drawMarks(c, g, {
      k,
      rim,
      upright: () => {
        c.rotate(-g.rig.heading);
        c.scale(-1 / k, -1 / k);
      },
    });
    c.restore();
    c.strokeStyle = 'rgba(8,10,12,.9)';
    c.lineWidth = 9;
    c.beginPath();
    c.arc(n / 2, n / 2, n / 2 - 5, 0, 7);
    c.stroke();
    c.strokeStyle = 'rgba(216,210,196,.4)';
    c.lineWidth = 2;
    c.stroke();
    // North, as on the compass.
    const q = n / 2 - 17;
    const off = g.rig.heading - (g.net.world.plan.turn ?? 0);
    const nx = n / 2 - Math.sin(off) * q;
    const ny = n / 2 + Math.cos(off) * q;
    c.fillStyle = 'rgba(8,10,12,.9)';
    c.beginPath();
    c.arc(nx, ny, 15, 0, 7);
    c.fill();
    c.fillStyle = '#ffb23e';
    c.font = '700 20px sans-serif';
    c.textAlign = 'center';
    c.fillText('N', nx, ny + 7);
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
