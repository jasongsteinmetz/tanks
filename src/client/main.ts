// Starts the page and moves between the start screen, lobbies and matches.

import * as THREE from 'three/webgpu';
import { MapId, Mode, Team } from '../shared/config.ts';
import { addMade, mapOf, planOf, setMaze } from '../shared/maps.ts';
import { clamp } from '../shared/math.ts';
import { mazeNo } from '../shared/maze.ts';
import type { PlaceData } from '../shared/place.ts';
import type { MatchStart, ServerMessage } from '../shared/protocol.ts';
import { sameSky, type Sky, skyOf } from '../shared/sky.ts';
import { World } from '../shared/world.ts';
import { Actor } from './actors.ts';
import { Sound } from './audio.ts';
import { debugPanel } from './debug.ts';
import { Director } from './director.ts';
import { Game } from './game.ts';
import { env } from './gfx/env.ts';
import type { Quality } from './gfx/stage.ts';
import { Input } from './input.ts';
import { fingers, weak } from './touch.ts';
import { badLine, type Link } from './link.ts';
import { Menu } from './menu.ts';
import { forget, remember } from './mymaps.ts';
import { Online } from './online.ts';
import { keep, type Loss, Losses, nextTry, note, story, WAITS } from './rescue.ts';
import { change, firstVisit, goalNow, mapNow, mazeNext, mazeOpen, Play, settings, skyFor, skyIn } from './settings.ts';
import { View } from './view.ts';
import { WorkerLink } from './workerlink.ts';

const query = new URLSearchParams(location.search);
let canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const ui = document.querySelector<HTMLElement>('#ui')!;
const testing = query.has('debug');

if (query.has('shot')) await import('./shots.ts');
else await start();

async function start(): Promise<void> {
  // A map that somebody had made, by its number: ?made=k3v9x2mq
  const id = query.get('made') ?? '';
  let gone = false;
  const made = /^[a-z0-9]{4,20}$/.test(id) ? await fetch(`./made/${id}.json`).then((r) => {
    gone = r.status === 404;
    return r.ok ? (r.json() as Promise<PlaceData>) : undefined;
  }).catch(() => undefined) : undefined;
  if (made) {
    addMade(made);
    remember({ id, place: made.place });
  } else if (gone) forget(id);
  settings.map = made ? MapId.Made : mapOf(query.get('map') ?? settings.map);
  if (query.has('maze')) {
    const no = mazeNo(query.get('maze'));
    // The address does not open a maze before its turn, except for tests.
    Object.assign(settings, { play: Play.Maze, maze: mazeOpen(no) || query.has('debug') ? no : mazeNext() });
  }
  else if (query.has('play')) settings.play = query.get('play') === 'waves' ? Play.Waves : query.get('play') === 'hill' ? Play.Hill : Play.Battle;
  else if (made || query.has('map')) settings.play = Play.Battle;
  setMaze(settings.maze);
  if (query.has('time') || query.has('weather')) settings.skies[planOf(mapNow()).key] = skyOf(planOf(mapNow()), skyIn(query));
  const loading = document.createElement('div');
  loading.className = 'loading';
  loading.innerHTML = '<span></span><div class="pulse"></div>';
  loading.querySelector('span')!.textContent = `Entering ${planOf(mapNow()).place}`;
  ui.append(loading);
  /** Lets the browser draw before long work begins. */
  const breathe = (): Promise<void> => new Promise((done) => setTimeout(done, 30));

  // Phones and tablets begin low, and small ones lowest. The player can choose more.
  if (firstVisit && fingers()) settings.quality = weak() ? -1 : 0;
  if (query.has('q')) settings.quality = Number(query.get('q')) as Quality;
  badLine.delay = Number(query.get('delay') ?? 0);
  badLine.jitter = Number(query.get('jitter') ?? 0);
  badLine.loss = Number(query.get('loss') ?? 0) / 100;
  await breathe();
  // Automated players neither draw nor make sounds, so that many of them fit on one computer.
  const still = query.has('norender');
  const sound = new Sound(still);
  const view = new View(canvas, settings.quality, query.has('gl') || settings.gl);
  view.blind = still;
  try {
    await Promise.all([view.init(), view.prepare()]);
  } catch (err) {
    console.error(err);
    loading.innerHTML = '<span>This browser cannot draw the game. It needs WebGPU or WebGL 2.</span>';
    return;
  }
  const input = new Input(canvas);
  input.useTouch(fingers());
  // The lines of the menus and hints name keys or fingers.
  input.onTouch = () => menu.refresh(true);
  const online = new Online();
  let game: Game | null = null;
  let link: Link | null = null;
  let director: Director | null = null;
  let parked: Actor | null = null;
  let endTimer = 0;
  let building = 0;
  let quitting = false;
  /** Longest frame of the last seconds, in milliseconds. */
  let longest = 0;
  const pickSeed = (): number => Number(query.get('seed')) || 1 + Math.floor(Math.random() * 2 ** 30);
  let world = new World(pickSeed(), mapNow(), skyFor(mapNow()));

  const menu = new Menu(ui, online, {
    solo: () => {
      fill();
      online.close();
      void solo(world.seed);
    },
    resume: () => {
      fill();
      resume();
    },
    restart: () => {
      fill();
      void solo(world.seed);
    },
    quit: () => {
      const back = game?.net.mode !== Mode.Solo && game?.over && online.lobby;
      leave();
      if (back) menu.show('room');
      else {
        if (online.lobby) online.send({ t: 'leave' });
        menu.show(online.state === 'closed' ? 'start' : 'list');
      }
    },
    map: () => prepare(),
    tank: () => {
      if (parked) park();
      if (online.lobby) online.send({ t: 'tank', tank: settings.tank });
    },
    quality: (q) => {
      view.setQuality(q);
      resize();
    },
    click: (name) => sound.ui(name, 0.25),
    ready: () => fill(),
    touch: () => input.touch,
  });
  if (id && !made) menu.toast(gone ? 'That map does not exist any more.' : 'Your map could not be loaded. Check the connection and try again.', 8000);

  const losses = new Losses();
  /** Losses in the background say nothing about how much this device can draw. */
  const asleep = new Losses();
  let lostAgain: Loss | null = null;
  let shownAt = performance.now();
  document.addEventListener('visibilitychange', () => { shownAt = performance.now(); });

  /** What somebody needs to know to find out why the picture went away. */
  function describe(loss: Loss, next: string): string {
    const { stage, effects } = view;
    const { memory } = stage.renderer.info as unknown as { memory: { total?: number } };
    const { width, height } = stage.renderer.domElement;
    const blast = (performance.now() - effects.lastBlast) / 1000;
    return [`Lost picture, ${new Date().toISOString()}`, `${loss.api}: ${loss.message}${loss.reason ? ` (${loss.reason})` : ''}`,
      `Chip: ${stage.chip || 'unknown'}. Memory of the device: ${(navigator as { deviceMemory?: number }).deviceMemory ?? '?'} GB`,
      `Map ${world.plan.key}, ${game ? `${Math.round(game.net.time)} s into the match` : 'behind the menu'}, page open for ${Math.round(performance.now() / 1000)} s${document.hidden ? ', in the background' : ''}`,
      `Quality ${settings.quality}, ${width} x ${height}, resolution ${Math.round(stage.auto * 100)}%, ${Math.round(stage.frameMs)} ms per frame, longest lately ${Math.round(longest)} ms`,
      `${stage.last[0]} draws, ${stage.last[1]} triangles, ${Math.round((memory.total ?? 0) / 1e6)} MB for graphics, ${effects.debris?.pieces.length ?? 0} loose pieces, last explosion ${Number.isFinite(blast) ? `${blast.toFixed(1)} s before` : 'none'}`,
      `Before: ${story(performance.now()) || 'nothing special'}`, `Then: ${next}`, navigator.userAgent].join('\n');
  }

  /** The graphics chip dropped the picture. The match goes on, so it has to come back quickly. */
  async function rescue(loss: Loss): Promise<void> {
    if (view.away) {
      lostAgain = loss;
      return;
    }
    view.away = true;
    const background = document.hidden || performance.now() - shownAt < 3000 && shownAt > 3000;
    const before = settings.quality;
    const plan = nextTry((background ? asleep : losses).add(performance.now()), { gl: view.stage.backend !== 'WebGPU', quality: settings.quality }, input.touch, background);
    keep(describe(loss, plan ? `${plan.gl ? 'WebGL 2' : 'WebGPU'}, quality ${plan.quality}` : 'gave up'));
    if (game?.net.mode === Mode.Solo && !game.over) pause();
    if (!plan) {
      menu.toast('This device keeps dropping the picture. Close other apps, then load the page again.', 60_000);
      return;
    }
    menu.toast('The device dropped the picture. Bringing it back');
    note('picture lost');
    // A page in the background would only lose the new one too.
    if (document.hidden) await new Promise<void>((done) => document.addEventListener('visibilitychange', () => done(), { once: true }));
    if (input.touch && (plan.gl !== settings.gl || plan.quality !== settings.quality)) change({ gl: plan.gl, quality: plan.quality });
    else settings.quality = plan.quality;
    for (let n = 0; ; n++) {
      lostAgain = null;
      const fresh = canvas.cloneNode() as HTMLCanvasElement;
      canvas.replaceWith(fresh);
      canvas = fresh;
      input.listen(canvas);
      try {
        await view.restart(canvas, plan.quality, plan.gl);
        break;
      } catch (err) {
        console.error(err);
        note(`restart refused: ${String(err).slice(0, 90)}`);
        const wait = WAITS[n];
        if (!wait) {
          menu.toast('The picture could not be brought back. Load the page again.', 60_000);
          return;
        }
        if (n === 1) menu.hush();
        if (n === 1) menu.toast('The browser holds the picture back for up to two minutes. Loading the page again is quicker.', 30_000);
        await new Promise((done) => setTimeout(done, wait * 1000));
      }
    }
    menu.backend = view.stage.backend;
    menu.hush();
    resize();
    view.away = false;
    const again = lostAgain as Loss | null;
    lostAgain = null;
    if (again) void rescue(again);
    else menu.toast(plan.quality < before && input.touch ? 'The picture is back, with the graphics on Lowest' : 'The picture is back');
  }

  /** A phone or tablet has no room to spare for the browser's own bars. Works only right after a tap. */
  function fill(): void {
    if (!input.touch || document.fullscreenElement || !document.fullscreenEnabled) return;
    const { orientation } = screen as { orientation?: { lock?: (o: string) => Promise<void> } };
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => orientation?.lock?.('landscape')).catch(() => {});
  }

  const resize = (): void => view.stage.resize(innerWidth, innerHeight);
  addEventListener('resize', resize);

  /** The map of the next match: the one of the lobby, or the one chosen for single player. */
  const wanted = (): { seed: number; map: MapId; sky: Sky } => online.lobby ?? { seed: world.seed, map: mapNow(), sky: skyFor(mapNow()) };
  const outdated = (): boolean => wanted().seed !== world.seed || planOf(wanted().map) !== world.plan || !sameSky(wanted().sky, world.sky);

  /** Builds the next map behind the menus, for example while people get ready. */
  function prepare(): void {
    if (game || !outdated()) return;
    clearTimeout(building);
    // Let the page show the click first.
    building = window.setTimeout(() => {
      if (game || !outdated()) return;
      world = new World(wanted().seed, wanted().map, wanted().sky);
      showScene();
    }, 60);
  }

  /** Shows the map behind the menus. */
  function showScene(): void {
    view.load(world);
    director?.close();
    director = new Director(view, sound, null, world);
    env.dark.value = 0;
    park();
  }

  /** Shows the chosen tank on the start screen. */
  function park(): void {
    parked?.remove();
    parked = new Actor(view, settings.tank, Team.A, false);
    parked.lights = true;
  }

  function hideScene(): void {
    director?.close();
    director = null;
    parked?.remove();
    parked = null;
  }

  function begin(msg: MatchStart, to: Link): void {
    clearTimeout(endTimer);
    game?.close();
    hideScene();
    link = to;
    game = new Game(view, sound, input, to, msg, ui);
    world = game.net.world;
    game.onMenu = () => pause();
    game.onOver = (e) => {
      const g = game!;
      input.enabled = false;
      g.hud.showMap(false);
      endTimer = window.setTimeout(() => {
        if (game !== g) return;
        input.release();
        g.menu = true;
        g.hud.hide(true);
        menu.end(e, g.net.mode, g.net.team, g.net.score, g.net.start.you, g.net.time, g.net.destroyed, g.net.stage);
      }, g.net.mode === Mode.Solo && e.winner !== Team.A ? 1500 : 3200);
    };
    menu.show('none');
    if (game.preview > 0) {
      // The match waits while the player looks at the map.
      const g = game;
      g.paused = true;
      (link as WorkerLink).command({ t: 'pause', on: true });
      g.onReady = () => {
        g.paused = false;
        g.net.resumed();
        (link as WorkerLink).command({ t: 'pause', on: false });
        input.enabled = true;
        input.clear();
      };
    }
    input.enabled = !game.paused;
    input.clear();
    canvas.focus();
    input.grab();
  }

  function pause(): void {
    if (!game || game.over || menu.showing === 'pause') return;
    const alone = game.net.mode === Mode.Solo;
    game.menu = true;
    game.hud.showMap(false);
    input.enabled = false;
    input.release();
    if (alone) {
      game.paused = true;
      (link as WorkerLink).command({ t: 'pause', on: true });
      sound.pause(true);
    }
    menu.pause(alone);
  }

  function resume(): void {
    if (!game) return;
    game.menu = false;
    const looking = game.preview > 0;
    if (looking) sound.pause(false);
    else if (game.paused) {
      game.paused = false;
      game.net.resumed();
      (link as WorkerLink).command({ t: 'pause', on: false });
      sound.pause(false);
    }
    menu.show('none');
    input.enabled = !looking;
    input.clear();
    input.grab();
  }

  function leave(): void {
    clearTimeout(endTimer);
    if (!game) return;
    quitting = true;
    sound.pause(false);
    input.enabled = false;
    input.release();
    game.close();
    if (game.net.mode === Mode.Solo) link?.close();
    game = null;
    link = null;
    quitting = false;
    world = new World(wanted().seed, wanted().map, wanted().sky);
    showScene();
  }

  function solo(seed: number): Promise<void> {
    clearTimeout(endTimer);
    if (game) {
      sound.pause(false);
      if (game.net.mode === Mode.Solo) link?.close();
    }
    return new Promise((done) => {
      const l = new WorkerLink(seed, mapNow(), skyFor(mapNow()), settings.name || 'You', settings.level, settings.mates, settings.tank, settings.maze, goalNow(), mapNow() === MapId.Made ? made : undefined);
      l.onMessage = (data) => {
        if (typeof data !== 'string') {
          if (link === l) game?.receiveState(data);
          return;
        }
        const msg = JSON.parse(data) as ServerMessage;
        if (msg.t === 'start') {
          begin(msg, l);
          done();
        } else if (link === l) game?.receive(msg);
      };
      l.onClose = (reason) => {
        if (link !== l) return;
        leave();
        menu.show('start');
        menu.toast(reason);
      };
    });
  }

  input.onRelease = () => {
    if (!quitting) pause();
  };
  // In full screen the browser would keep Escape for itself. Chrome and Edge can hand it over.
  document.addEventListener('fullscreenchange', () => {
    const { keyboard } = navigator as { keyboard?: { lock?: (keys: string[]) => Promise<void>; unlock?: () => void } };
    if (document.fullscreenElement) keyboard?.lock?.(['Escape']).catch(() => {});
    else keyboard?.unlock?.();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game?.net.mode === Mode.Solo && !testing) pause();
  });
  addEventListener('keydown', (e) => {
    if ((e.code !== 'Escape' && e.code !== 'KeyP') || menu.showing !== 'pause' || input.enabled || e.repeat || e.defaultPrevented) return;
    resume();
  });
  addEventListener('beforeunload', (e) => {
    // Closing the page by accident would cost the team a tank.
    if (game && !game.over && game.net.mode !== Mode.Solo && !testing) e.preventDefault();
  });

  online.onChange = () => {
    menu.refresh();
    const { lobby } = online;
    if (lobby) history.replaceState(null, '', `${location.pathname}${location.search}#${lobby.code}`);
    prepare();
  };
  online.onStart = (msg, to) => begin(msg, to);
  online.onEvents = (msg) => game?.receive(msg);
  online.onState = (data) => game?.receiveState(data);
  online.onError = (text) => menu.toast(text);
  online.onGone = () => {
    if (game && game.net.mode !== Mode.Solo) leave();
    menu.show('list');
    menu.toast('The connection was gone for too long. Your place went to a computer driver.');
  };

  view.stage.onLost = (loss) => void rescue(loss);

  // Prepare everything once behind the loading screen, so that nothing stutters later.
  await breathe();
  resize();
  showScene();
  menu.backend = view.stage.backend;
  const { camera } = view.stage;
  let drift = 0;

  /** Slow flight around a parked tank. */
  function idle(dt: number, draw = true): void {
    drift += dt;
    const { x, z, yaw } = world.plan.views.menu;
    const y = world.ground(x, z, 2);
    const a = yaw + 0.25 + Math.sin(drift * 0.045) * 0.55;
    const d = 9.5 + Math.sin(drift * 0.031) * 1.5;
    camera.position.set(x + Math.sin(a) * d, y + 1.7 + Math.sin(drift * 0.05) * 0.5, z + Math.cos(a) * d);
    camera.lookAt(x - 3.4 * Math.cos(a), y + 2.1, z + 3.4 * Math.sin(a) - 1);
    if (camera.fov !== 50) {
      camera.fov = 50;
      camera.updateProjectionMatrix();
    }
    const turret = Math.sin(drift * 0.11) * 0.7;
    parked?.update(dt, { x, y, z, yaw, pitch: 0, roll: 0, turret, gun: 0.04, v: 0, parts: 0 }, world, d);
    view.rain.open.value = 1;
    view.lights.aimLead(0, -50, 0, 0, -1, 0, 0);
    view.stage.sight.value = view.stage.hurt.value = 0;
    env.tank.value.set(x, y, z);
    director?.update(drift, dt, camera, 0);
    view.effects.update(dt, camera, () => false);
    sound.menu(camera, world);
    view.update(dt);
    if (draw) view.render();
  }

  // Only sets the scene. Drawing now would build every shader while the page stands still.
  idle(0.016, false);
  await view.warm();
  const code = location.hash.slice(1).toUpperCase();
  if (/^[A-Z]{4}$/.test(code)) menu.invited(code);
  else menu.show('start');
  loading.classList.add('done');
  setTimeout(() => loading.remove(), 700);

  // Every frame.
  let last = performance.now();
  let slow = 0;
  let seen = 0;
  /** Slow motion for the test page. */
  let speed = 1;
  const frame = (dt: number): void => {
    if (game) game.frame(dt * speed);
    else idle(dt * speed);
    seen++;
    longest = Math.max(longest * 0.995, dt * 1000);
    // Only a frame that stands out, so that a slow device keeps room for other notes.
    if (dt * 1000 > Math.max(120, view.stage.frameMs * 4)) note(`frame of ${Math.round(dt * 1000)} ms`);
    if (settings.auto && !still && !view.away) view.stage.adapt(dt * 1000);
  };
  const tick = (now: number): void => {
    requestAnimationFrame(tick);
    const dt = clamp((now - last) / 1000, 0.0005, 1);
    last = now;
    frame(dt);
    // A tablet that cannot keep up even with the smallest picture gets the lightest graphics.
    if (input.touch && settings.auto && settings.quality === 0 && !query.has('q') && view.stage.struggling) {
      change({ quality: -1 });
      view.setQuality(-1);
      resize();
      menu.toast('Graphics set to Lowest, so that the game runs faster');
    }
    // On the first visit, step the quality down until the picture is smooth.
    if (firstVisit && !query.has('q') && seen > 40 && seen < 600) {
      slow = dt > 0.03 ? slow + 1 : Math.max(0, slow - 0.5);
      if (slow > 40 && settings.quality > 0) {
        slow = 0;
        settings.quality = (settings.quality - 1) as Quality;
        view.setQuality(settings.quality);
        resize();
      }
      if (seen === 599) change({ quality: settings.quality });
    }
  };
  requestAnimationFrame(tick);
  // Hidden pages draw nothing, but an online tank must keep answering.
  setInterval(() => {
    if (!document.hidden || !game || game.net.mode === Mode.Solo) return;
    const now = performance.now();
    if (now - last < 200) return;
    const dt = clamp((now - last) / 1000, 0.0005, 1);
    last = now;
    frame(dt);
  }, 250);

  if (query.has('auto')) {
    const { Autopilot } = await import('./autopilot.ts');
    let pilot: InstanceType<typeof Autopilot> | null = null;
    let drives: Game | null = null;
    setInterval(() => {
      if (!game) return;
      if (drives !== game) {
        drives = game;
        pilot = new Autopilot(game, input);
      }
      pilot!.step(performance.now());
    }, 100);
  }
  if (testing) {
    if (!query.has('nopanel')) debugPanel(ui, () => (game ? { game, link } : null));
    Object.assign(window, { tanks: { get game() { return game; }, get link() { return link; }, input, menu, online, view, sound, settings, THREE, get frames() { return seen; }, get speed() { return speed; }, set speed(v: number) { speed = v; }, env } });
  }
}
