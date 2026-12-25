// Start screen, lobbies, settings, pause and the end of a match. Plain page elements over the scene.

import { DRIVABLE, type Level, MapId, Mode, SPECS, Team } from '../shared/config.ts';
import type { GameEvent } from '../shared/events.ts';
import { mapOf, MAPS, planOf, setMaze } from '../shared/maps.ts';
import { Goal, HOLD, type Stage } from '../shared/goals.ts';
import { mazeId, MAZES, mazeNo, mazeSize, stars, starTimes } from '../shared/maze.ts';
import { gather, hasCode, idIn, mine } from './mymaps.ts';
import { type Sky, Time, TIMES, WEATHERS } from '../shared/sky.ts';
import type { Quality } from './gfx/stage.ts';
import { scoreTable, TEAM_CSS, TEAM_NAME } from './hud.ts';
import type { Online } from './online.ts';
import { reports } from './rescue.ts';
import { change, mapNow, mazeNext, mazeOpen, Play, settings, skyFor } from './settings.ts';
import { FACTS, marks } from './tanks.ts';

type Over = Extract<GameEvent, { k: 'over' }>;
type Screen = 'start' | 'name' | 'list' | 'room' | 'pause' | 'end' | 'none';

export interface Actions {
  solo: () => void;
  resume: () => void;
  restart: () => void;
  /** Back to the start screen, leaving whatever is running. */
  quit: () => void;
  quality: (q: Quality) => void;
  /** Another map was chosen for single player. */
  map: () => void;
  /** Another tank was chosen. */
  tank: () => void;
  click: (name: string) => void;
  /** The player is about to enter a match with others. */
  ready: () => void;
  /** Whether fingers play instead of a mouse. */
  touch: () => boolean;
}

export const MODE_NAME = ['Single player', 'Co-op', 'Versus'] as const;

type Child = Node | string | null | false | undefined;

/** Builds an element. Text is always set as text, so names from other players cannot carry markup. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Record<string, unknown>> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') e.className = String(v);
    else if (k in e && k !== 'list') (e as unknown as Record<string, unknown>)[k] = v;
    else e.setAttribute(k, String(v));
  }
  for (const c of kids) if (c) e.append(c);
  return e;
}

const CONTROLS: readonly (readonly [string, string])[] = [
  ['W S · ↑ ↓', 'Throttle up or down a quarter, hold to go on'], ['A D · ← →', 'Turn the hull'], ['Mouse', 'Aim the turret'], ['Left button', 'Main gun'], ['Right button', 'Hold for the sight'], ['Wheel', 'Into the sight, magnification'],
  ['V', 'Camera: chase, wide chase, driver. The driver looks straight ahead while the gun turns freely'], ['Space', 'Machine gun'], ['Shift', 'Engine surge'], ['1 · 2', 'AP or HE shells'], ['F', 'Smoke'], ['G', 'Airstrike, once in each match: press to aim, again to call'], ['L', 'Headlights'], ['E', 'Hold still and repair, less each time'], ['Q', 'Mark a place'], ['C', 'Quick messages'], ['Tab', 'Scores'], ['M', 'Map of the whole place, press again to close. The wheel zooms it, and the mouse then moves it'], ['P · Esc', 'Menu'],
];

const TOUCHES: readonly (readonly [string, string])[] = [
  ['Left stick', 'Drive and turn. The further you pull, the faster. Pull far past the rim for extra engine power'], ['Right stick', 'Aim. Let go and tap it to fire the main gun. The settings can change it to aiming by dragging'], ['MG', 'Machine gun'], ['SIGHT', 'Gun sight on and off, then ZOOM for a closer look'],
  ['AP · HE', 'Kind of shell'], ['SMOKE', 'Hide behind smoke'], ['REPAIR', 'Hold still and hold the button, less each time'], ['AIRSTRIKE', 'A plane fires at a place, once in each match: tap to aim, again to call'], ['LIGHTS', 'Headlights on and off. Tanks notice you from further away while they are on'], ['VIEW', 'Camera: chase, wide chase, driver. The driver looks straight ahead while the gun turns freely'], ['MARK · SAY', 'Mark a place, quick messages'], ['Small map', 'Opens the map of the whole place. Pinch to zoom, drag to move, tap to close'], ['Time', 'Tap it for the scores'],
];

/** Remembers a map together with its sky. */
const choose = (map: MapId, sky: Sky): void => change({ ...(map !== MapId.Maze && { map }), skies: { ...settings.skies, [planOf(map).key]: sky } });
/** Lines on the start screen for what is not told by the map. */
const STORY: Partial<Record<Play, string>> = {
  [Play.Waves]: 'Wave after wave of machines comes for you, each one larger. How long can you hold out?',
  [Play.Hill]: `Take the hill and keep the machines off it. Whoever holds it for ${HOLD} seconds first wins. A lost tank comes back.`,
};
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** Three stars, of which some are lit. */
const starRow = (lit: number): HTMLElement => h('span', { class: 'stars', role: 'img', 'aria-label': `${lit} of 3 stars` }, ...[1, 2, 3].map((k) => h('i', { class: k <= lit ? 'lit' : '' })));

/** What the next star of a maze takes, or nothing with all three. */
const nextStar = (no: number, time: number): string => {
  const [three, two] = starTimes(no);
  const got = stars(no, time);
  return got === 3 ? '' : got === 2 ? `Three stars take ${clock(three)} or less.` : `Two stars take ${clock(two)} or less, three ${clock(three)}.`;
};

export class Menu {
  private readonly box = h('div', { class: 'menu' });
  private readonly toastBox = h('div', { class: 'toasts' });
  private readonly online: Online;
  private readonly act: Actions;
  private screen: Screen = 'none';
  private sub: '' | 'settings' | 'controls' | 'mine' | 'mazes' = '';
  private code: string | null = null;
  /** Whether a new lobby goes on the public list. */
  private openLobby = false;
  private over: { e: Over; mode: Mode; team: Team; score: [number, number]; you: number; time: number; destroyed: number; stage: Stage } | null = null;
  private pausable = true;
  private mazeWait = 0;
  /** The match that ended was the fastest way out of its maze so far. */
  private record = false;
  /** Number of the maze in which the match ended, or 0. The choice below the scores may already be another. */
  private lab = 0;
  private drawnKey = '';
  backend = '';

  constructor(ui: HTMLElement, online: Online, act: Actions) {
    this.online = online;
    this.act = act;
    ui.append(this.box, this.toastBox);
    this.box.addEventListener('pointerover', (e) => {
      if ((e.target as HTMLElement).closest('button')) act.click('hover');
    });
    addEventListener('keydown', (e) => {
      if (this.sub && e.code === 'Escape') {
        e.preventDefault();
        this.open('');
      } else if (this.screen === 'end' && (e.code === 'Enter' || e.code === 'KeyR') && !e.repeat && this.over?.mode === Mode.Solo) act.restart();
    });
  }

  get showing(): Screen {
    return this.screen;
  }

  show(screen: Screen): void {
    this.screen = screen;
    this.sub = '';
    this.draw(true);
  }

  /** Follows a share link: only the name is missing. */
  invited(code: string): void {
    this.code = code;
    this.show('name');
  }

  pause(solo: boolean): void {
    this.pausable = solo;
    this.show('pause');
  }

  end(e: Over, mode: Mode, team: Team, score: [number, number], you: number, time: number, destroyed: number, stage: Stage): void {
    this.over = { e, mode, team, score, you, time, destroyed, stage };
    this.record = false;
    this.lab = mode === Mode.Solo && settings.play === Play.Maze ? settings.maze : 0;
    if (mode === Mode.Solo && settings.play === Play.Maze && e.winner === team) {
      const best = settings.times[mazeId(settings.maze)];
      this.record = best === undefined || time < best;
      if (this.record) change({ times: { ...settings.times, [mazeId(settings.maze)]: Math.round(time * 10) / 10 } });
    }
    if (stage.wave) {
      const { key } = planOf(settings.map);
      const beaten = stage.wave - (stage.left ? 1 : 0);
      this.record = beaten > (settings.waves[key] ?? 0);
      if (this.record) change({ waves: { ...settings.waves, [key]: beaten } });
    }
    this.show('end');
  }

  toast(text: string, ms = 4500): void {
    const t = h('div', {}, text);
    this.toastBox.append(t);
    setTimeout(() => t.remove(), ms);
  }

  /** Takes away the lines that are still on screen. */
  hush(): void {
    this.toastBox.replaceChildren();
  }

  /** Redraws when the lobby changed. Keeps the focus and the text that is being typed. */
  refresh(force = false): void {
    if (this.screen === 'list' && this.online.lobby) this.screen = 'room';
    else if (this.screen === 'room' && !this.online.lobby) this.screen = 'list';
    if (this.sub === '' || force) this.draw(force);
  }

  private open(sub: typeof this.sub): void {
    this.sub = sub;
    this.draw(true);
  }

  private button(text: string, run: () => void, cls = '', off = false): HTMLButtonElement {
    return h('button', { class: cls, disabled: off, type: 'button', onclick: () => {
      this.act.click('click');
      run();
    } }, text);
  }

  private draw(force: boolean): void {
    const { online } = this;
    const key = JSON.stringify([this.screen, this.sub, online.state, online.lost, online.lobby, this.screen === 'list' ? online.lobbies : 0]);
    if (!force && key === this.drawnKey) return;
    this.drawnKey = key;
    this.box.className = `menu ${this.screen}${this.sub ? ' sub' : ''}`;
    if (this.screen === 'none') return this.box.replaceChildren();
    const view = this.sub === 'settings' ? this.settings() : this.sub === 'controls' ? this.controls() : this.sub === 'mine' ? this.mine() : this.sub === 'mazes' ? this.allMazes()
      : { start: () => this.start(), name: () => this.name(), list: () => this.list(), room: () => this.room(), pause: () => this.paused(), end: () => this.ended(), none: () => h('div') }[this.screen]();
    this.box.replaceChildren(view);
    this.box.querySelector<HTMLElement>('[autofocus]')?.focus();
  }

  private extras(): HTMLElement {
    return h('div', { class: 'row small' },
      this.button('Settings', () => this.open('settings'), 'link'),
      this.button('Controls', () => this.open('controls'), 'link'),
      document.fullscreenEnabled && this.button('Full screen', () => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()), 'link'));
  }

  private start(): HTMLElement {
    return h('div', { class: 'title' },
      h('h1', {}, 'TANKS'),
      h('p', {}, STORY[settings.play] ?? planOf(mapNow()).story),
      h('div', { class: 'stack' },
        this.button('Single player', this.act.solo, 'big'), this.plays(), this.maps(), this.levels(), this.mates(),
        this.button('Join a lobby', () => this.show('name'), 'big')),
      this.tanks(),
      this.extras());
  }

  private name(): HTMLElement {
    const field = h('input', { value: settings.name, maxLength: 16, placeholder: 'Your name', autofocus: true, spellcheck: false, autocomplete: 'off', 'aria-label': 'Your name' });
    const go = (e: Event): void => {
      e.preventDefault();
      const name = field.value.trim();
      if (!name) return field.focus();
      change({ name });
      this.act.click('click');
      this.act.ready();
      this.online.open(name, this.code);
      this.code = null;
      this.show(this.online.lobby ? 'room' : 'list');
    };
    return h('form', { class: 'panel narrow', onsubmit: go },
      h('h2', {}, this.code ? `Join lobby ${this.code}` : 'Who is driving?'),
      field,
      h('div', { class: 'row' }, this.button('Back', () => {
        this.code = null;
        history.replaceState(null, '', location.pathname + location.search);
        this.show('start');
      }), h('button', { class: 'main', type: 'submit' }, 'Continue')));
  }

  private list(): HTMLElement {
    const { online } = this;
    const back = this.button('Back', () => {
      online.close();
      this.show('start');
    });
    if (online.state !== 'on') {
      const off = online.state === 'off';
      return h('div', { class: 'panel' }, h('h2', {}, off ? 'The match server is off' : 'Connecting'),
        h('p', {}, off ? 'It is switched on only when people play. This page keeps checking and continues by itself as soon as it answers. Single player works without it.' : 'Looking for the match server.'),
        h('div', { class: 'pulse' }), h('div', { class: 'row' }, back, this.button('Single player', this.act.solo)));
    }
    const code = h('input', { class: 'code', maxLength: 4, placeholder: 'CODE', autocomplete: 'off', spellcheck: false, 'aria-label': 'Lobby code' });
    const join = (e: Event): void => {
      e.preventDefault();
      if (code.value.trim()) online.send({ t: 'join', code: code.value, tank: settings.tank });
    };
    // Kept outside this screen, which is drawn again whenever the list of lobbies changes.
    const open = h('input', { type: 'checkbox', id: 'open', checked: this.openLobby, onchange: () => { this.openLobby = open.checked; } });
    const make = (mode: Mode, goal: Goal = Goal.Command): void => online.send({ t: 'create', mode, goal, map: settings.map, sky: skyFor(settings.map), private: !this.openLobby, tank: settings.tank });
    const rows = online.lobbies.map((l) => h('button', { type: 'button', class: 'lobby', disabled: l.players >= l.max, onclick: () => online.send({ t: 'join', code: l.code, tank: settings.tank }) },
      h('b', {}, l.code), h('span', {}, l.goal === Goal.Flag ? 'Capture the flag' : MODE_NAME[l.mode]), h('span', {}, MAPS[mapOf(l.map)]!.name), h('span', {}, `${l.players} of ${l.max} players`), h('i', {}, l.players >= l.max ? 'Full' : l.playing ? 'Playing · join now' : 'Waiting')));
    return h('div', { class: 'panel' }, h('h2', {}, 'Lobbies'),
      h('div', { class: 'lobbies' }, ...(rows.length ? rows : [h('p', { class: 'dim' }, 'No open lobbies. To play with friends, create one and share its link.')])),
      h('form', { class: 'row', onsubmit: join }, code, h('button', { type: 'submit' }, 'Join with code')),
      h('hr'),
      h('div', { class: 'row' }, this.button('New co-op lobby', () => make(Mode.Coop), 'main'), this.button('New versus lobby', () => make(Mode.Versus), 'main'), this.button('New flag lobby', () => make(Mode.Versus, Goal.Flag), 'main'),
        h('label', { class: 'check', htmlFor: 'open' }, open, 'Anyone can join')),
      h('div', { class: 'row' }, back));
  }

  private room(): HTMLElement {
    const { online } = this;
    const l = online.lobby!;
    const me = l.members.find((m) => m.id === l.you)!;
    const host = l.host === l.you;
    const versus = l.mode === Mode.Versus;
    const link = `${location.origin}${location.pathname}#${l.code}`;
    const person = (m: (typeof l.members)[number]): HTMLElement => h('li', { class: m.id === l.you ? 'you' : '' },
      h('span', {}, m.name), h('small', {}, FACTS[m.tank]?.short ?? ''), m.id === l.host && h('i', {}, 'host'), h('b', { class: !m.connected ? 'gone' : m.ready || m.id === l.host ? 'yes' : '' }, !m.connected ? 'reconnecting' : m.id === l.host ? '' : m.ready ? 'ready' : 'not ready'));
    const team = (t: Team): HTMLElement => {
      const list = l.members.filter((m) => m.team === t);
      const head = h('h3', {}, versus ? `${TEAM_NAME[t]} team` : 'Crew');
      head.style.color = TEAM_CSS[t]!;
      const places = versus ? 4 : 4;
      return h('div', { class: 'team' }, head, h('ul', {}, ...list.map(person), ...Array.from({ length: Math.max(0, places - list.length) }, () => h('li', { class: 'empty' }, versus ? 'computer driver' : 'open place'))),
        versus && me.team !== t && this.button('Switch to this team', () => online.send({ t: 'team', team: t }), 'link', list.length >= 4));
    };
    const waiting = l.members.some((m) => m.id !== l.host && m.connected && !m.ready);
    const copy = this.button('Copy link', () => {
      navigator.clipboard?.writeText(link).then(() => this.toast('Link copied'), () => this.toast(link));
      if (!navigator.clipboard) this.toast(link);
    });
    return h('div', { class: 'panel wide' },
      h('div', { class: 'row top' }, h('h2', {}, `Lobby ${l.code}`), h('span', { class: 'dim' }, l.private ? 'Private · only with the code or link' : 'Public'), copy),
      online.lost && h('p', { class: 'warn' }, 'The connection broke. Trying to come back.'),
      h('div', { class: 'modes' }, ...([[Mode.Coop, Goal.Command], [Mode.Versus, Goal.Command], [Mode.Versus, Goal.Flag]] as const).map(([m, goal]) => h('button', { type: 'button', class: l.mode === m && l.goal === goal ? 'on' : '', disabled: !host || l.playing, onclick: () => online.send({ t: 'mode', mode: m, goal }) },
        h('b', {}, goal === Goal.Flag ? 'Capture the flag' : MODE_NAME[m]), h('small', {}, goal === Goal.Flag ? 'Bring the flag of the other team to your own, three times' : m === Mode.Coop ? 'Destroy all five command tanks together in 15 minutes' : 'First team credited with three command tanks wins')))),
      this.pickMap(mapOf(l.map), l.sky, (map, sky) => {
        choose(map, sky);
        online.send({ t: 'map', map, sky });
      }, !host || l.playing),
      this.tanks(l.playing),
      h('div', { class: 'teams' }, team(Team.A), versus && team(Team.B)),
      h('div', { class: 'row' },
        this.button('Leave', () => {
          online.send({ t: 'leave' });
          history.replaceState(null, '', location.pathname + location.search);
        }),
        l.playing ? h('span', { class: 'dim' }, 'The match is starting')
          : host ? this.button(waiting ? 'Waiting for everyone' : 'Start the match', () => {
            this.act.ready();
            online.send({ t: 'start' });
          }, 'main', waiting)
          : this.button(me.ready ? 'Not ready after all' : 'Ready', () => {
            this.act.ready();
            online.send({ t: 'ready', on: !me.ready });
          }, me.ready ? '' : 'main')),
      this.extras());
  }

  private paused(): HTMLElement {
    return h('div', { class: 'panel narrow' }, h('h2', {}, this.pausable ? 'Paused' : 'Menu'),
      !this.pausable && h('p', { class: 'dim' }, 'The match goes on while this menu is open.'),
      h('div', { class: 'stack' },
        this.button('Continue', this.act.resume, 'main'),
        this.pausable && this.button('Start again', this.act.restart),
        this.button('Settings', () => this.open('settings')),
        this.button('Controls', () => this.open('controls')),
        this.button(this.pausable ? 'Leave' : 'Leave the match', this.act.quit)));
  }

  private ended(): HTMLElement {
    const { e, mode, team, score, you, time, destroyed, stage } = this.over!;
    const beaten = stage.wave - (stage.left ? 1 : 0);
    const won = e.winner === team;
    const solo = mode === Mode.Solo;
    const maze = solo ? this.lab : 0;
    const after = mazeOpen(maze + 1) ? maze + 1 : mazeNext();
    return h('div', { class: 'panel wide end' },
      h('h1', { class: won ? 'won' : 'lost' }, stage.wave ? `WAVE ${stage.wave}` : won ? 'VICTORY' : e.winner === -1 ? 'DRAW' : 'DEFEAT'),
      maze ? h('p', {}, won ? `${e.reason} of maze ${maze} in ${clock(time)}. ${this.record ? 'That is your best time' : `Your best time is ${clock(settings.times[mazeId(maze)]!)}`}.` : `${e.reason} in maze ${maze} after ${clock(time)}.`)
        : h('p', {}, `${e.reason}. ${mode === Mode.Versus ? `${score[0]} to ${score[1]}` : stage.hill ? `${stage.held[0]} seconds to ${stage.held[1]}` : stage.wave ? `You beat ${beaten} ${beaten === 1 ? 'wave' : 'waves'}${this.record ? ', your best on this map,' : ''}` : `${destroyed} of 5 command tanks`} in ${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')}.`),
      maze > 0 && won && h('div', { class: 'earned' }, starRow(stars(maze, Math.round(time * 10) / 10)), h('small', {}, nextStar(maze, Math.round(time * 10) / 10))),
      scoreTable(e.seats, mode, score, you),
      solo && this.tanks(),
      solo && this.plays(),
      solo && this.maps(),
      solo && this.levels(), solo && this.mates(),
      h('div', { class: 'row' },
        maze > 0 && won && after !== maze && this.button('Next maze', () => {
          this.pickMaze(after, false);
          this.act.restart();
        }, 'main big'),
        solo ? this.button('Play again', this.act.restart, 'main big') : this.button('Back to the lobby', () => {
          this.act.quit();
        }, 'main big'),
        solo && this.button('Leave', this.act.quit)));
  }

  /** Map, time of day and weather. Only weather that fits the place is offered. */
  private pickMap(now: MapId, sky: Sky, pick: (id: MapId, sky: Sky) => void, off = false, own = false): HTMLElement {
    const { source, weathers } = planOf(now);
    const row = <T extends number>(label: string, kind: string, list: readonly T[], names: readonly string[], is: T, set: (v: T) => Sky): HTMLElement =>
      h('div', { class: `choice ${kind}`, role: 'group', 'aria-label': label }, ...list.map((v) => this.button(names[v]!, () => {
        if (v !== is) pick(now, set(v));
      }, v === is ? 'on' : '', off)));
    const skies = [
      row('Time of day', 'times', Object.values(Time), TIMES, sky.time, (time) => ({ ...sky, time })),
      row('Weather', 'weathers', weathers, WEATHERS, sky.weather, (weather) => ({ ...sky, weather }))];
    if (now === MapId.Maze) return h('div', { class: 'pick' }, this.mazes(), ...skies);
    return h('div', { class: 'pick' }, h('div', { class: 'choice maps', role: 'group', 'aria-label': 'Map' }, ...MAPS.map((m) => this.button(m.name, () => {
      if (m.id !== now) pick(m.id, skyFor(m.id));
    }, m.id === now ? 'on' : '', off)), own && this.button('My maps…', () => {
      this.open('mine');
      // New maps may have been made meanwhile.
      if (hasCode()) void this.collect();
    })),
      ...skies,
      source && h('a', { class: 'source', href: source.url, target: '_blank', rel: 'noopener' }, source.text));
  }

  /** The tank for the next match, with what sets it apart. */
  private tanks(off = false): HTMLElement {
    const now = settings.tank;
    const { real, tip } = FACTS[now]!;
    return h('div', { class: 'tanks' },
      h('div', { class: 'choice', role: 'group', 'aria-label': 'Your tank' }, ...DRIVABLE.map((cls) => this.button(FACTS[cls]!.short, () => {
        if (cls === now) return;
        change({ tank: cls });
        this.act.tank();
        this.draw(true);
      }, cls === now ? 'on' : '', off))),
      h('div', { class: 'facts' }, h('p', {}, h('b', {}, SPECS[now]!.name), h('small', {}, real), h('span', {}, tip)),
        h('dl', {}, ...marks(now).flatMap(([name, v]) => {
          const bar = h('i');
          bar.style.width = `${Math.round(Math.min(1, v) * 100)}%`;
          return [h('dt', {}, name), h('dd', {}, bar)];
        }))));
  }

  /** What the next single-player match is about. */
  private plays(): HTMLElement {
    return h('div', { class: 'choice levels', role: 'group', 'aria-label': 'Kind of match' }, ...([['Battle', Play.Battle], ['Maze', Play.Maze], ['Survival', Play.Waves], ['Hill', Play.Hill]] as const).map(([name, play]) => this.button(name, () => {
      if (settings.play === play) return;
      change({ play });
      this.act.map();
      this.draw(true);
    }, settings.play === play ? 'on' : '')));
  }

  private pickMaze(no: number, show = true): void {
    change({ maze: mazeNo(no) });
    setMaze(settings.maze);
    if (!show) return;
    this.draw(true);
    // Somebody who leafs through them does not wait for each one to be built.
    clearTimeout(this.mazeWait);
    this.mazeWait = window.setTimeout(() => this.act.map(), 450);
  }

  /** Number of the next maze. */
  private mazes(): HTMLElement {
    const { maze: no, times } = settings;
    const best = times[mazeId(no)];
    const all = Array.from({ length: MAZES }, (_, i) => i + 1);
    const back = all.findLast((k) => k < no && mazeOpen(k));
    const on = all.find((k) => k > no && mazeOpen(k));
    return h('div', { class: 'choice mazes', role: 'group', 'aria-label': 'Maze' },
      h('button', { type: 'button', 'aria-label': 'Maze before', disabled: !back, onclick: () => this.pickMaze(back!) }, '‹'),
      h('span', {}, h('b', {}, `Maze ${no} of ${MAZES}`, best !== undefined && starRow(stars(no, best))), h('small', {}, `${mazeSize(no).toLocaleString('en-US')} m${best !== undefined ? ` · best ${clock(best)}` : no < MAZES ? ' · finish it to open the next' : ''}`)),
      h('button', { type: 'button', 'aria-label': 'Next maze', disabled: !on, onclick: () => this.pickMaze(on!) }, '›'),
      this.button('All', () => this.open('mazes')));
  }

  /** Every maze with its stars and best time. */
  private allMazes(): HTMLElement {
    const { maze: now, times } = settings;
    const all = Array.from({ length: MAZES }, (_, i) => i + 1);
    const got = all.map((no) => stars(no, times[mazeId(no)]));
    const done = got.filter((n) => n > 0).length;
    return h('div', { class: 'panel wide' },
      h('div', { class: 'row top' }, h('h2', {}, 'Mazes'), h('span', { class: 'dim' }, `${done} of ${MAZES} finished · ${got.reduce((a, b) => a + b, 0)} of ${MAZES * 3} stars`), this.button('Back', () => this.open(''))),
      h('div', { class: 'choice grid', role: 'group', 'aria-label': 'All mazes' }, ...all.map((no, i) => {
        const best = times[mazeId(no)];
        const open = mazeOpen(no);
        const b = h('button', { type: 'button', class: no === now ? 'on' : '', disabled: !open, onclick: () => {
          this.act.click('click');
          this.sub = '';
          this.pickMaze(no);
        } }, h('b', {}, String(no)), starRow(got[i]!), h('small', {}, best !== undefined ? clock(best) : open ? 'Next' : 'Locked'));
        if (open) b.title = `Three stars: ${clock(starTimes(no)[0])}. Two stars: ${clock(starTimes(no)[1])}`;
        return b;
      })));
  }

  /** Map of the next single-player match. */
  private maps(): HTMLElement {
    return this.pickMap(mapNow(), skyFor(mapNow()), (map, sky) => {
      choose(map, sky);
      this.act.map();
      this.draw(true);
    }, false, true);
  }

  /** Fills the list with the maps of the map maker. */
  private async collect(code?: string): Promise<void> {
    const before = JSON.stringify(mine());
    const wrong = await gather(code);
    if (this.sub !== 'mine') return;
    if (wrong && code) this.toast(wrong);
    else if (code || JSON.stringify(mine()) !== before) this.draw(true);
  }

  /** Made maps that were opened in this browser, and a way in to all others. */
  private mine(): HTMLElement {
    const now = new URLSearchParams(location.search).get('made');
    const play = (id: string): void => {
      if (id === now && settings.map === MapId.Made) return this.open('');
      const q = new URLSearchParams(location.search);
      q.delete('map');
      q.set('made', id);
      location.search = q.toString();
    };
    const field = h('input', { placeholder: 'Link or number of a map', autocomplete: 'off', spellcheck: false, 'aria-label': 'Link or number of a map' });
    const go = (e: Event): void => {
      e.preventDefault();
      const id = idIn(field.value);
      if (id) return play(id);
      if (field.value.trim()) this.toast('That is not a link to a map. It looks like go.playyourmap.com/?made=…');
      field.focus();
    };
    const secret = h('input', { type: 'password', placeholder: 'Code of the map maker', autocomplete: 'off', 'aria-label': 'Code of the map maker' });
    const list = mine();
    return h('div', { class: 'panel mine' },
      h('div', { class: 'row top' }, h('h2', {}, 'My maps'), this.button('Back', () => this.open(''))),
      list.length ? h('div', { class: 'choice own', role: 'group', 'aria-label': 'My maps' }, ...list.map((m) => this.button(m.place, () => play(m.id), m.id === now && settings.map === MapId.Made ? 'on' : '')))
        : h('p', { class: 'dim' }, hasCode() ? 'No maps yet.' : 'Maps that you open on this device are listed here. To see all maps that you made, enter the code of your map maker once.'),
      h('form', { class: 'row', onsubmit: go }, field, h('button', { type: 'submit' }, 'Open')),
      !hasCode() && h('form', { class: 'row', onsubmit: (e: Event) => {
        e.preventDefault();
        if (secret.value.trim()) void this.collect(secret.value.trim());
        else secret.focus();
      } }, secret, h('button', { type: 'submit' }, 'Show all')),
      hasCode() && h('div', { class: 'row' }, h('a', { class: 'source', href: './maker' }, 'Make a new map')));
  }

  /** Difficulty of the next single-player match. */
  private levels(): HTMLElement {
    return h('div', { class: 'choice levels', role: 'group', 'aria-label': 'Difficulty of single player' }, ...['Easy', 'Normal', 'Hard'].map((name, i) => this.button(name, () => {
      change({ level: i as Level });
      this.draw(true);
    }, settings.level === i ? 'on' : '')));
  }

  /** Team mates in the next single-player match. */
  private mates(): HTMLElement {
    return h('div', { class: 'choice levels', role: 'group', 'aria-label': 'AI team mates in single player' }, ...['Alone', '1 ally', '2 allies', '3 allies'].map((name, i) => this.button(name, () => {
      change({ mates: i });
      this.draw(true);
    }, settings.mates === i ? 'on' : '')));
  }

  private controls(): HTMLElement {
    return h('div', { class: 'panel' }, h('h2', {}, 'Controls'),
      h('dl', { class: 'keys' }, ...(this.act.touch() ? TOUCHES : CONTROLS).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      h('p', { class: 'dim' }, 'Shells land somewhere inside the aiming ring. It grows when you drive, turn or fire, and shrinks while you hold steady. Aim for the side and the rear. Angled plates bounce shells. Turrets turn slowly, so turn the hull as well.'),
      h('div', { class: 'row' }, this.button('Back', () => this.open(''), 'main')));
  }

  private settings(): HTMLElement {
    const slide = (label: string, key: 'volume' | 'music' | 'sensitivity' | 'shake', max: number, step = 0.05): HTMLElement => {
      const out = h('output', {}, `${Math.round(settings[key] * 100)}%`);
      return h('label', {}, h('span', {}, label), h('input', { type: 'range', min: key === 'sensitivity' ? 0.1 : 0, max, step, value: String(settings[key]), oninput: (e: Event) => {
        change({ [key]: Number((e.target as HTMLInputElement).value) });
        out.textContent = `${Math.round(settings[key] * 100)}%`;
      } }), out);
    };
    const tick = (label: string, key: 'invert' | 'calmFlashes' | 'auto' | 'fps' | 'aimStick'): HTMLElement => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings[key], onchange: (e: Event) => change({ [key]: (e.target as HTMLInputElement).checked }) }), label);
    const quality = h('div', { class: 'choice' }, ...['Lowest', 'Low', 'Medium', 'High', 'Ultra'].map((name, at) => [name, at - 1] as const).filter(([, i]) => i >= 0 || this.act.touch() || settings.quality < 0).map(([name, i]) => this.button(name, () => {
      change({ quality: i as Quality });
      this.act.quality(i as Quality);
      this.draw(true);
    }, settings.quality === i ? 'on' : '')));
    const debris = h('div', { class: 'choice' }, ...['Off', 'Some', 'Full'].map((name, i) => this.button(name, () => {
      change({ debris: i });
      this.act.quality(settings.quality);
      this.draw(true);
    }, settings.debris === i ? 'on' : '')));
    return h('div', { class: 'panel settings' }, h('h2', {}, 'Settings'),
      h('label', { class: 'group' }, h('span', {}, 'Graphics'), quality),
      h('p', { class: 'dim' }, this.act.touch() ? `Lowest is for tablets that struggle, and Medium for fast phones. Now drawing with ${this.backend}.` : `Low suits computers without a graphics card, and less debris helps slow ones. Now drawing with ${this.backend}.`),
      h('label', { class: 'group' }, h('span', { title: 'Bricks, stones and vehicle parts that tumble and pile up' }, 'Debris'), debris),
      tick('Lower the resolution when the picture gets slow', 'auto'), tick('Show the frame rate', 'fps'),
      slide('Volume', 'volume', 1), slide('Music', 'music', 1), slide(this.act.touch() ? 'Aiming speed' : 'Mouse speed', 'sensitivity', 3), slide('Camera shake', 'shake', 1.5),
      ...(this.act.touch() ? [tick('Aim with a second stick instead of dragging', 'aimStick')] : []),
      tick(this.act.touch() ? 'Dragging up looks down' : 'Mouse up looks down', 'invert'), tick('Reduce flashing lights', 'calmFlashes'),
      h('div', { class: 'row' }, this.button('Back', () => this.open(''), 'main'), reports() ? this.button('Copy graphics report', () => {
        const text = reports();
        const show = (): void => void window.prompt('Graphics report', text);
        if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => this.toast('Report copied. It only holds details about the graphics and this device.'), show);
        else show();
      }) : ''));
  }
}
